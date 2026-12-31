import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RECONCILE_OPTIONS,
  expectedRateKgPerWeek,
  linearTrend,
  reconcileWeeklyEnergy,
  rollingMean,
  toDailySeries,
} from './reconcile';
import { BodyStats, Goal, WeightMeasurement } from './types';

const client: BodyStats = { sex: 'male', ageYears: 35, heightCm: 180, weightKg: 90 };
const fatLoss: Goal = { kind: 'fat_loss', targetRateKgPerWeek: -0.5 };

/** Deterministic pseudo-random noise so failures reproduce exactly. */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function dayString(offset: number): string {
  const d = new Date(Date.UTC(2026, 0, 1) + offset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Build a series with a known underlying trend plus daily water-weight noise. */
function series(
  days: number,
  startKg: number,
  kgPerWeek: number,
  noiseKg: number,
  seed = 42,
): WeightMeasurement[] {
  const rand = lcg(seed);
  const out: WeightMeasurement[] = [];
  for (let i = 0; i < days; i++) {
    const trend = startKg + (kgPerWeek / 7) * i;
    out.push({ date: dayString(i), weightKg: trend + (rand() - 0.5) * 2 * noiseKg });
  }
  return out;
}

describe('series handling', () => {
  it('averages multiple weigh-ins on the same day', () => {
    const daily = toDailySeries([
      { date: '2026-01-01', weightKg: 80 },
      { date: '2026-01-01', weightKg: 82 },
      { date: '2026-01-02', weightKg: 81 },
    ]);
    expect(daily).toHaveLength(2);
    expect(daily[0].weightKg).toBe(81);
  });

  it('emits rolling means only once a full window is available', () => {
    const daily = toDailySeries(series(14, 90, -0.5, 0));
    const smoothed = rollingMean(daily, 7);
    expect(smoothed[0].dayOffset).toBe(6);
    expect(smoothed).toHaveLength(8);
  });

  it('fits a slope with a standard error', () => {
    const trend = linearTrend([
      { x: 0, y: 10 },
      { x: 1, y: 9 },
      { x: 2, y: 8 },
      { x: 3, y: 7 },
    ]);
    expect(trend!.slope).toBeCloseTo(-1, 6);
    expect(trend!.r2).toBeCloseTo(1, 6);
    expect(trend!.slopeStdErr).toBeCloseTo(0, 6);
  });
});

describe('guards', () => {
  it('refuses to adjust on less than two weeks of data', () => {
    const r = reconcileWeeklyEnergy(series(10, 90, -0.5, 0.5), 2400, fatLoss, client);
    expect(r.status).toBe('insufficient_data');
    expect(r.adjustedEnergyTargetKcal).toBe(2400);
    expect(r.deltaKcalPerDay).toBe(0);
  });

  it('refuses to adjust on sparse weigh-ins', () => {
    const sparse: WeightMeasurement[] = [
      { date: '2026-01-01', weightKg: 90 },
      { date: '2026-01-08', weightKg: 89.6 },
      { date: '2026-01-15', weightKg: 89.4 },
      { date: '2026-01-22', weightKg: 89.1 },
    ];
    expect(reconcileWeeklyEnergy(sparse, 2400, fatLoss, client).status).toBe('insufficient_data');
  });
});

describe('rolling average, not point-to-point', () => {
  it('reads a real downward trend even when the first and last weigh-ins say the opposite', () => {
    // Genuine -0.5 kg/week, but the first reading is a dehydrated low and the
    // last is a high-sodium, high-glycogen day. Point-to-point would report a
    // GAIN of 0.4 kg over three weeks and cut the client's calories for it.
    const s = series(28, 90, -0.5, 0);
    s[0].weightKg -= 1.2;
    s[s.length - 1].weightKg += 1.6;
    const pointToPoint =
      ((s[s.length - 1].weightKg - s[0].weightKg) / (s.length - 1)) * 7;
    expect(pointToPoint).toBeGreaterThan(0); // the naive method is wrong

    const r = reconcileWeeklyEnergy(s, 2400, fatLoss, client);
    expect(r.observedTrendKgPerWeek).toBeLessThan(0); // the engine is not fooled
    expect(r.observedTrendKgPerWeek).toBeCloseTo(-0.5, 1);
  });

  it('is robust to daily noise several times larger than the weekly signal', () => {
    const r = reconcileWeeklyEnergy(series(28, 90, -0.5, 1.5, 7), 2400, fatLoss, client);
    expect(r.observedTrendKgPerWeek).toBeCloseTo(-0.5, 0);
  });
});

describe('adjustment behaviour', () => {
  it('leaves the target alone when the trend matches the goal', () => {
    const r = reconcileWeeklyEnergy(series(28, 90, -0.5, 0.3), 2400, fatLoss, client);
    expect(r.status).toBe('on_track');
    expect(r.adjustedEnergyTargetKcal).toBe(2400);
  });

  it('cuts energy when loss is slower than intended', () => {
    const r = reconcileWeeklyEnergy(series(28, 90, -0.1, 0.2), 2400, fatLoss, client);
    expect(r.deltaKcalPerDay).toBeLessThan(0);
    expect(r.adjustedEnergyTargetKcal).toBeLessThan(2400);
    expect(r.derivations.some((d) => d.what.includes('adjustment'))).toBe(true);
  });

  it('raises energy when loss is faster than intended', () => {
    const r = reconcileWeeklyEnergy(series(28, 90, -1.1, 0.2), 2400, fatLoss, client);
    expect(r.deltaKcalPerDay).toBeGreaterThan(0);
    expect(r.adjustedEnergyTargetKcal).toBeGreaterThan(2400);
    // -1.1 kg/week on a 90 kg client is 1.2%/week: corrected, but not yet at
    // the 1.5%/week alarm threshold.
    expect(r.safetyFlags).toHaveLength(0);
  });

  it('bounds the weekly adjustment', () => {
    // Gaining 1 kg/week against a -0.5 kg/week goal is a 1,650 kcal/day error;
    // applying that in one step would be absurd.
    const r = reconcileWeeklyEnergy(series(28, 90, 1.0, 0.2), 2400, fatLoss, client);
    const cap = Math.min(
      DEFAULT_RECONCILE_OPTIONS.maxAdjustmentKcalPerDay,
      DEFAULT_RECONCILE_OPTIONS.maxAdjustmentFraction * 2400,
    );
    expect(Math.abs(r.deltaKcalPerDay)).toBeLessThanOrEqual(cap);
    expect(r.status).toBe('adjusted_and_bounded');
  });

  it('holds at the energy floor rather than cutting indefinitely', () => {
    const small: BodyStats = { sex: 'female', ageYears: 55, heightCm: 158, weightKg: 62 };
    const r = reconcileWeeklyEnergy(series(28, 62, 0.3, 0.2), 1250, fatLoss, small);
    expect(r.adjustedEnergyTargetKcal).toBe(1200);
    expect(r.status).toBe('adjusted_and_floored');
    expect(r.safetyFlags.join(' ')).toContain('clinical review');
  });

  it('damps the correction when the trend is statistically indistinguishable', () => {
    const noisy = reconcileWeeklyEnergy(series(21, 90, -0.35, 2.5, 99), 2400, fatLoss, client);
    if (noisy.status === 'adjusted_within_noise') {
      const derivation = noisy.derivations.find((d) => d.what.includes('adjustment'))!;
      expect(derivation.inputs.dampedForNoise).toBe(true);
      expect(Math.abs(noisy.deltaKcalPerDay)).toBeLessThan(
        Math.abs(Number(derivation.inputs.rawDelta_kcal_per_day)),
      );
    }
    expect(noisy.trendStdErrKgPerWeek).toBeGreaterThan(0);
  });

  it('expects no change for maintenance goals', () => {
    expect(expectedRateKgPerWeek({ kind: 'maintenance' }, 90)).toBe(0);
    expect(expectedRateKgPerWeek({ kind: 'general_health' }, 90)).toBe(0);
    expect(expectedRateKgPerWeek({ kind: 'fat_loss' }, 90)).toBe(-0.5);
    expect(expectedRateKgPerWeek({ kind: 'fat_loss', targetRateKgPerWeek: -2 }, 90)).toBe(-0.9);
    expect(expectedRateKgPerWeek({ kind: 'muscle_gain' }, 60)).toBe(0.25);
  });

  it('flags a dangerously fast loss', () => {
    const r = reconcileWeeklyEnergy(
      series(28, 90, -1.5, 0.2),
      2400,
      { kind: 'fat_loss', targetRateKgPerWeek: -0.9 },
      client,
    );
    expect(r.safetyFlags.join(' ')).toContain('1.5% of body weight');
  });
});

describe('convergence — the estimate becomes a measurement', () => {
  it('walks a badly wrong starting target toward the client\'s true requirement', () => {
    // The NASEM prediction overestimates this client by 400 kcal/day: their
    // true maintenance is 2,500 but the engine started at 2,900. The correct
    // fat-loss target is therefore 2,500 - 550 = 1,950 kcal/day.
    const trueMaintenance = 2500;
    const goalRate = -0.5;
    const correctTarget = trueMaintenance + (goalRate * 7700) / 7;

    const rand = lcg(2026);
    let target = 2900;
    let trueWeight = 90;
    const measurements: WeightMeasurement[] = [];
    let day = 0;

    for (let week = 0; week < 12; week++) {
      for (let d = 0; d < 7; d++) {
        // Physiology: weight moves with the energy balance, plus water noise.
        trueWeight += (target - trueMaintenance) / 7700;
        measurements.push({
          date: dayString(day),
          weightKg: trueWeight + (rand() - 0.5) * 1.6,
        });
        day++;
      }
      const recent = measurements.slice(-28);
      const r = reconcileWeeklyEnergy(recent, target, { kind: 'fat_loss' }, {
        ...client,
        weightKg: trueWeight,
      });
      target = r.adjustedEnergyTargetKcal;
    }

    expect(Math.abs(target - correctTarget)).toBeLessThan(200);
    // And it got there without oscillating wildly.
    expect(target).toBeGreaterThan(1700);
    expect(target).toBeLessThan(2200);
  });

  it('does not drift when the client is already on target', () => {
    const rand = lcg(11);
    let target = 2200;
    let trueWeight = 80;
    const measurements: WeightMeasurement[] = [];
    let day = 0;
    for (let week = 0; week < 10; week++) {
      for (let d = 0; d < 7; d++) {
        trueWeight += (target - 2750) / 7700; // true maintenance 2,750
        measurements.push({ date: dayString(day), weightKg: trueWeight + (rand() - 0.5) * 1.2 });
        day++;
      }
      const r = reconcileWeeklyEnergy(measurements.slice(-28), target, { kind: 'fat_loss' }, {
        ...client,
        weightKg: trueWeight,
      });
      target = r.adjustedEnergyTargetKcal;
    }
    // Starting target was already correct (2,750 - 550 = 2,200).
    expect(Math.abs(target - 2200)).toBeLessThan(150);
  });
});

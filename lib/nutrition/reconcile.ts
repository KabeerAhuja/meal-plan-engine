/**
 * Weekly reconciliation — the function that converts an estimate into a
 * measurement.
 *
 * The energy target that comes out of energy.ts is a population prediction with
 * a 241-342 kcal/day standard error. No equation can do better, because the
 * between-person variation in total energy expenditure at a given size and
 * activity level is real. What CAN do better is the client's own weight trend:
 * the difference between predicted and actual weight change is a direct
 * measurement of how wrong the prediction was, and correcting on it converges
 * regardless of where the estimate started.
 *
 * Three things this implementation refuses to do, each for a specific reason:
 *
 *  1. NO POINT-TO-POINT COMPARISON. Day-to-day body weight moves by 0.5-2 kg on
 *     glycogen, sodium, gut fill and menstrual-cycle water — noise several
 *     times larger than a week of real fat change (0.5 kg ~ 3,850 kcal). Two
 *     weigh-ins can easily show "gain" during a genuine deficit. The trend is
 *     taken from a rolling average, and the slope is fitted across the smoothed
 *     series rather than read off its endpoints.
 *
 *  2. NO UNBOUNDED CORRECTION. A large correction computed from a noisy trend
 *     oscillates: overshoot one week, overcorrect the next. The adjustment is
 *     capped in absolute kcal and as a fraction of the current target, so the
 *     controller converges instead of ringing.
 *
 *  3. NO CORRECTION FROM TOO LITTLE DATA. Below the minimum span the function
 *     returns `insufficient_data` and changes nothing.
 */

import { ENERGY_FLOOR_KCAL, round } from './energy';
import {
  BodyStats,
  Citation,
  Derivation,
  Goal,
  ReconcileOptions,
  ReconcileResult,
  ReconcileStatus,
  WeightMeasurement,
} from './types';

export const DEFAULT_RECONCILE_OPTIONS: ReconcileOptions = {
  windowDays: 7,
  minSpanDays: 14,
  maxAdjustmentKcalPerDay: 250,
  maxAdjustmentFraction: 0.1,
  toleranceKgPerWeek: 0.1,
  energyPerKgKcal: 7700,
  noiseDampingFactor: 0.5,
};

const HALL_DYNAMICS: Citation = {
  source: 'Lancet / NIH',
  reference:
    'Hall KD, et al. Quantification of the effect of energy imbalance on bodyweight. Lancet. 2011;378(9793):826-837 — the fixed 3,500 kcal-per-pound (7,700 kcal/kg) rule overestimates long-run weight change because expenditure falls as mass falls; adaptive, measurement-driven adjustment is the practical remedy.',
};

const WEIGHT_NOISE: Citation = {
  source: 'Measurement literature',
  reference:
    'Within-person day-to-day body weight varies by roughly 0.5-2 kg from hydration, glycogen, sodium, gut contents and menstrual-cycle phase; smoothing (rolling mean or exponential filter) is required before a trend can be read. See e.g. Helms ER, et al. and the daily-weighing literature on trend-based feedback.',
};

const REDS_CITATION: Citation = {
  source: 'IOC',
  reference:
    'Mountjoy M, et al. IOC consensus statement on Relative Energy Deficiency in Sport (REDs). Br J Sports Med. 2023;57:1073-1097 — rapid or sustained energy deficiency impairs endocrine, bone and immune function.',
};

// ---------------------------------------------------------------------------
// Series handling
// ---------------------------------------------------------------------------

interface DailyPoint {
  dayOffset: number;
  weightKg: number;
}

/** Parse to day offsets from the first measurement; average same-day readings. */
export function toDailySeries(measurements: WeightMeasurement[]): DailyPoint[] {
  const parsed = measurements
    .map((m) => ({ t: Date.parse(`${m.date}T00:00:00Z`), weightKg: m.weightKg }))
    .filter((m) => Number.isFinite(m.t) && Number.isFinite(m.weightKg) && m.weightKg > 0)
    .sort((a, b) => a.t - b.t);
  if (parsed.length === 0) return [];

  const start = parsed[0].t;
  const byDay = new Map<number, number[]>();
  for (const p of parsed) {
    const day = Math.round((p.t - start) / 86_400_000);
    const bucket = byDay.get(day);
    if (bucket) bucket.push(p.weightKg);
    else byDay.set(day, [p.weightKg]);
  }
  return Array.from(byDay.entries())
    .map(([dayOffset, weights]) => ({
      dayOffset,
      weightKg: weights.reduce((a, b) => a + b, 0) / weights.length,
    }))
    .sort((a, b) => a.dayOffset - b.dayOffset);
}

/**
 * Trailing rolling mean over `windowDays`, emitted only once a full window of
 * calendar days is available, so early points are not fitted from one weigh-in.
 */
export function rollingMean(
  series: DailyPoint[],
  windowDays: number,
): { dayOffset: number; rollingMeanKg: number }[] {
  const out: { dayOffset: number; rollingMeanKg: number }[] = [];
  if (series.length === 0) return out;
  const lastDay = series[series.length - 1].dayOffset;
  const firstDay = series[0].dayOffset;
  for (let day = firstDay + windowDays - 1; day <= lastDay; day++) {
    const windowPoints = series.filter(
      (p) => p.dayOffset > day - windowDays && p.dayOffset <= day,
    );
    if (windowPoints.length === 0) continue;
    out.push({
      dayOffset: day,
      rollingMeanKg:
        windowPoints.reduce((a, b) => a + b.weightKg, 0) / windowPoints.length,
    });
  }
  return out;
}

/** OLS slope of y on x, with the standard error of the slope. */
export function linearTrend(
  points: { x: number; y: number }[],
): { slope: number; intercept: number; slopeStdErr: number; r2: number } | null {
  const n = points.length;
  if (n < 2) return null;
  const meanX = points.reduce((a, p) => a + p.x, 0) / n;
  const meanY = points.reduce((a, p) => a + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    sxx += (p.x - meanX) ** 2;
    sxy += (p.x - meanX) * (p.y - meanY);
    syy += (p.y - meanY) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  let sse = 0;
  for (const p of points) sse += (p.y - (intercept + slope * p.x)) ** 2;
  const dof = n - 2;
  const slopeStdErr = dof > 0 ? Math.sqrt(sse / dof / sxx) : Number.POSITIVE_INFINITY;
  const r2 = syy === 0 ? 0 : 1 - sse / syy;
  return { slope, intercept, slopeStdErr, r2 };
}

/** Signed expected rate of change for a goal, kg/week. */
export function expectedRateKgPerWeek(goal: Goal, weightKg: number): number {
  switch (goal.kind) {
    case 'fat_loss': {
      const requested = goal.targetRateKgPerWeek ?? -0.5;
      const rate = requested > 0 ? -requested : requested;
      return Math.max(rate, -0.01 * weightKg);
    }
    case 'muscle_gain': {
      const requested = goal.targetRateKgPerWeek ?? 0.25;
      const rate = Math.abs(requested);
      return Math.min(rate, 0.005 * weightKg);
    }
    default:
      return 0;
  }
}

// ---------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------

export function reconcileWeeklyEnergy(
  measurements: WeightMeasurement[],
  currentEnergyTargetKcal: number,
  goal: Goal,
  bodyStats: BodyStats,
  optionOverrides: Partial<ReconcileOptions> = {},
): ReconcileResult {
  const opts: ReconcileOptions = { ...DEFAULT_RECONCILE_OPTIONS, ...optionOverrides };
  const derivations: Derivation[] = [];
  const safetyFlags: string[] = [];

  const daily = toDailySeries(measurements);
  const spanDays = daily.length > 0 ? daily[daily.length - 1].dayOffset + 1 : 0;
  const expected = expectedRateKgPerWeek(goal, bodyStats.weightKg);

  const noChange = (status: ReconcileStatus, extra: Derivation): ReconcileResult => ({
    status,
    previousEnergyTargetKcal: currentEnergyTargetKcal,
    adjustedEnergyTargetKcal: currentEnergyTargetKcal,
    deltaKcalPerDay: 0,
    observedTrendKgPerWeek: null,
    expectedTrendKgPerWeek: expected,
    trendStdErrKgPerWeek: null,
    smoothedSeries: [],
    spanDays,
    measurementCount: daily.length,
    safetyFlags,
    derivations: [...derivations, extra],
  });

  if (spanDays < opts.minSpanDays || daily.length < opts.windowDays) {
    return noChange('insufficient_data', {
      what: 'Reconciliation skipped',
      equation: `require span >= ${opts.minSpanDays} days AND >= ${opts.windowDays} weigh-ins`,
      inputs: {
        spanDays,
        weighInDays: daily.length,
        minSpanDays: opts.minSpanDays,
        windowDays: opts.windowDays,
      },
      result: 'insufficient_data',
      citations: [WEIGHT_NOISE],
      notes: [
        'Adjusting on a short series adjusts on water weight. Two weeks of near-daily weigh-ins is the minimum at which a 0.25-0.5 kg/week signal is separable from day-to-day noise.',
      ],
    });
  }

  const smoothed = rollingMean(daily, opts.windowDays);
  const trend = linearTrend(smoothed.map((p) => ({ x: p.dayOffset, y: p.rollingMeanKg })));

  if (!trend) {
    return noChange('insufficient_data', {
      what: 'Reconciliation skipped',
      equation: 'need >= 2 distinct rolling-mean points to fit a slope',
      inputs: { smoothedPoints: smoothed.length },
      result: 'insufficient_data',
      citations: [WEIGHT_NOISE],
    });
  }

  const observed = trend.slope * 7; // kg/week
  const observedStdErr = trend.slopeStdErr * 7;

  derivations.push({
    what: 'Observed weight trend from the rolling average',
    equation: `rolling mean over ${opts.windowDays} days, then OLS slope of the smoothed series; trend_kg_per_week = slope_kg_per_day x 7`,
    inputs: {
      weighInDays: daily.length,
      spanDays,
      windowDays: opts.windowDays,
      smoothedPoints: smoothed.length,
      slope_kg_per_day: round(trend.slope, 5),
      r2: round(trend.r2, 3),
      slopeStdErr_kg_per_week: round(observedStdErr, 3),
      firstRollingMean_kg: round(smoothed[0].rollingMeanKg, 2),
      lastRollingMean_kg: round(smoothed[smoothed.length - 1].rollingMeanKg, 2),
    },
    result: round(observed, 3),
    citations: [WEIGHT_NOISE],
    notes: [
      'The slope is fitted across every smoothed point, not taken between the first and last, so a single odd week cannot dominate the estimate.',
    ],
  });

  // Safety: is the client moving faster than intended in either direction?
  const fastLossThreshold = -0.015 * bodyStats.weightKg;
  if (observed <= fastLossThreshold) {
    safetyFlags.push(
      `Observed loss ${round(observed, 2)} kg/week exceeds 1.5% of body weight per week. Sustained loss at this rate risks lean-mass loss, menstrual disruption and low energy availability — raise energy and review with a clinician.`,
    );
  }
  if (goal.kind === 'fat_loss' && observed > 0 && observed - expected > 0.5) {
    safetyFlags.push(
      'Weight is trending up during a fat-loss phase by more than 0.5 kg/week above target. Check intake adherence and portioning before trusting this correction.',
    );
  }

  const diff = expected - observed; // kg/week that the client is "missing"
  const rawDelta = (diff * opts.energyPerKgKcal) / 7; // kcal/day

  if (Math.abs(diff) <= opts.toleranceKgPerWeek) {
    return {
      status: 'on_track',
      previousEnergyTargetKcal: currentEnergyTargetKcal,
      adjustedEnergyTargetKcal: currentEnergyTargetKcal,
      deltaKcalPerDay: 0,
      observedTrendKgPerWeek: round(observed, 3),
      expectedTrendKgPerWeek: expected,
      trendStdErrKgPerWeek: round(observedStdErr, 3),
      smoothedSeries: smoothed.map((p) => ({
        dayOffset: p.dayOffset,
        rollingMeanKg: round(p.rollingMeanKg, 2),
      })),
      spanDays,
      measurementCount: daily.length,
      safetyFlags,
      derivations: [
        ...derivations,
        {
          what: 'No adjustment: within tolerance',
          equation: `|expected - observed| = ${round(Math.abs(diff), 3)} kg/wk <= tolerance ${opts.toleranceKgPerWeek} kg/wk`,
          inputs: {
            expected_kg_per_week: expected,
            observed_kg_per_week: round(observed, 3),
            tolerance_kg_per_week: opts.toleranceKgPerWeek,
          },
          result: currentEnergyTargetKcal,
          citations: [WEIGHT_NOISE],
          notes: [
            'Chasing sub-tolerance differences would move the target on noise and destabilise the plan for no physiological reason.',
          ],
        },
      ],
    };
  }

  // Damp the correction when the trend is not statistically distinguishable
  // from the expected rate.
  let delta = rawDelta;
  let status: ReconcileStatus = 'adjusted';
  const withinNoise =
    Number.isFinite(observedStdErr) && Math.abs(diff) < 1.96 * observedStdErr;
  if (withinNoise) {
    delta = rawDelta * opts.noiseDampingFactor;
    status = 'adjusted_within_noise';
  }

  const cap = Math.min(
    opts.maxAdjustmentKcalPerDay,
    opts.maxAdjustmentFraction * currentEnergyTargetKcal,
  );
  const bounded = Math.max(-cap, Math.min(cap, delta));
  if (bounded !== delta) status = 'adjusted_and_bounded';

  let adjusted = Math.round(currentEnergyTargetKcal + bounded);
  const floor = opts.minEnergyKcal ?? (bodyStats.ageYears >= 19 ? ENERGY_FLOOR_KCAL[bodyStats.sex] : 1400);
  if (adjusted < floor) {
    safetyFlags.push(
      `Correction would take the target to ${adjusted} kcal/d, below the ${floor} kcal/d floor. Held at the floor; a client who is not losing at this intake needs a clinical review (adherence, medication, thyroid) rather than a further cut.`,
    );
    adjusted = floor;
    status = 'adjusted_and_floored';
  }

  const appliedDelta = adjusted - currentEnergyTargetKcal;

  derivations.push({
    what: 'Energy target adjustment from the weight trend',
    equation:
      'delta_kcal_per_day = (expected_kg_per_week - observed_kg_per_week) x energyPerKg / 7; damped x0.5 when |diff| < 1.96 SE; clamped to +/- min(250 kcal, 10% of target); floored',
    inputs: {
      expected_kg_per_week: expected,
      observed_kg_per_week: round(observed, 3),
      difference_kg_per_week: round(diff, 3),
      energyPerKg_kcal: opts.energyPerKgKcal,
      rawDelta_kcal_per_day: Math.round(rawDelta),
      dampedForNoise: withinNoise,
      cap_kcal_per_day: Math.round(cap),
      boundedDelta_kcal_per_day: Math.round(bounded),
      appliedDelta_kcal_per_day: appliedDelta,
      previousTarget_kcal: currentEnergyTargetKcal,
      floor_kcal: floor,
    },
    result: adjusted,
    citations: [HALL_DYNAMICS, WEIGHT_NOISE, REDS_CITATION],
    notes: [
      'The 7,700 kcal/kg constant is a poor predictor of long-run weight change but a serviceable gain constant for a bounded feedback loop: any error in it is absorbed by the next week\'s correction, which is measured, not predicted.',
      'The cap is what makes this converge rather than oscillate. An uncapped correction computed from a noisy slope overshoots, and the following week\'s correction overshoots back.',
    ],
  });

  return {
    status,
    previousEnergyTargetKcal: currentEnergyTargetKcal,
    adjustedEnergyTargetKcal: adjusted,
    deltaKcalPerDay: appliedDelta,
    observedTrendKgPerWeek: round(observed, 3),
    expectedTrendKgPerWeek: expected,
    trendStdErrKgPerWeek: round(observedStdErr, 3),
    smoothedSeries: smoothed.map((p) => ({
      dayOffset: p.dayOffset,
      rollingMeanKg: round(p.rollingMeanKg, 2),
    })),
    spanDays,
    measurementCount: daily.length,
    safetyFlags,
    derivations,
  };
}

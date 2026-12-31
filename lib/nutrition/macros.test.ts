import { describe, expect, it } from 'vitest';
import {
  CARB_BANDS,
  computeFat,
  computeFiber,
  computeMacros,
  computeProtein,
  referenceWeightKg,
  PER_MEAL_FLOOR_G_PER_KG,
  PER_MEAL_FLOOR_G_PER_KG_OLDER_ADULT,
} from './macros';
import { BodyStats, Goal, TrainingLoad } from './types';

const male: BodyStats = { sex: 'male', ageYears: 30, heightCm: 180, weightKg: 85 };
const female: BodyStats = { sex: 'female', ageYears: 35, heightCm: 165, weightKg: 62 };

describe('protein', () => {
  it('uses goal-specific g/kg bands from the ISSN and ACSM/Academy position stands', () => {
    const loss = computeProtein(male, { kind: 'fat_loss' }, 'moderate', 2400);
    expect(loss.gramsPerKgPerDay).toBe(2.0);
    expect(loss.gramsPerDay).toBe(170);

    const gain = computeProtein(male, { kind: 'muscle_gain' }, 'moderate', 3200);
    expect(gain.gramsPerKgPerDay).toBe(1.8);

    const endurance = computeProtein(male, { kind: 'endurance_performance' }, 'high', 3800);
    expect(endurance.gramsPerKgPerDay).toBe(1.6); // raised by training load from 1.4

    const general = computeProtein(female, { kind: 'general_health' }, 'light', 2000);
    expect(general.gramsPerKgPerDay).toBe(1.2);
    expect(general.gramsPerDay).toBeGreaterThan(0.8 * 62); // above the bare RDA
  });

  it('exposes a per-meal floor of 0.3 g/kg — the number that differentiates clients', () => {
    const small = computeProtein(
      { sex: 'female', ageYears: 30, heightCm: 155, weightKg: 50 },
      { kind: 'maintenance' },
      'moderate',
      1900,
    );
    const large = computeProtein(
      { sex: 'male', ageYears: 30, heightCm: 193, weightKg: 105 },
      { kind: 'maintenance' },
      'moderate',
      3300,
    );
    expect(small.perMealFloorGramsPerKg).toBe(PER_MEAL_FLOOR_G_PER_KG);
    expect(small.perMealFloorGrams).toBe(15);
    expect(large.perMealFloorGrams).toBe(32);
    // In a batch-cooking model this is the operationally important difference:
    // the same tray of chicken cannot serve both clients.
    expect(large.perMealFloorGrams / small.perMealFloorGrams).toBeCloseTo(105 / 50, 1);
  });

  it('raises the per-meal floor to 0.4 g/kg for older adults (anabolic resistance)', () => {
    const older = computeProtein(
      { sex: 'female', ageYears: 72, heightCm: 160, weightKg: 60 },
      { kind: 'general_health' },
      'light',
      1700,
    );
    expect(older.perMealFloorGramsPerKg).toBe(PER_MEAL_FLOOR_G_PER_KG_OLDER_ADULT);
    expect(older.perMealFloorGrams).toBe(24);
    expect(older.gramsPerKgPerDay).toBeGreaterThanOrEqual(1.2); // PROT-AGE floor
    expect(older.derivation.notes?.join(' ')).toContain('PROT-AGE');
  });

  it('applies g/kg to adjusted body weight at BMI >= 30', () => {
    const obese: BodyStats = { sex: 'male', ageYears: 40, heightCm: 185, weightKg: 150 };
    const ref = referenceWeightKg(obese);
    expect(ref.adjusted).toBe(true);
    expect(ref.weightKg).toBeCloseTo(85.6 + 0.25 * (150 - 85.6), 0);

    const p = computeProtein(obese, { kind: 'fat_loss' }, 'light', 2100);
    expect(p.referenceWeightKg).toBeLessThan(150);
    expect(p.gramsPerDay).toBeLessThan(2.0 * 150);
    expect(p.derivation.notes?.join(' ')).toContain('adjusted body weight');
  });

  it('warns when the per-meal floor cannot fit inside the daily target', () => {
    const p = computeProtein(
      { sex: 'male', ageYears: 30, heightCm: 180, weightKg: 85 },
      { kind: 'general_health' },
      'light',
      2200,
      5, // five meals a day
    );
    // 0.3 x 85 = 26 g x 5 meals = 130 g vs a 102 g daily target.
    expect(p.perMealFloorGrams * 5).toBeGreaterThan(p.gramsPerDay);
    expect(p.derivation.notes?.join(' ')).toContain('per-meal floor');
  });

  it('never exceeds 45% of the energy target', () => {
    const p = computeProtein(
      { sex: 'male', ageYears: 30, heightCm: 175, weightKg: 100 },
      { kind: 'body_recomposition' },
      'high',
      1600,
    );
    expect(p.gramsPerDay * 4).toBeLessThanOrEqual(0.45 * 1600);
  });
});

describe('fat floor — the greater of 20% of energy and 0.5 g/kg', () => {
  it('is set by the percentage rule for a typical client', () => {
    const f = computeFat(male, 2800);
    expect(f.floorGramsPerDay).toBe(Math.round((0.2 * 2800) / 9)); // 62 g vs 42.5 g
    expect(f.derivation.notes?.join(' ')).toContain('20%-of-energy');
  });

  it('is set by the 0.5 g/kg rule for a large client on a deficit', () => {
    const big: BodyStats = { sex: 'male', ageYears: 40, heightCm: 185, weightKg: 150 };
    const f = computeFat(big, 2100);
    expect(f.floorGramsPerDay).toBe(75); // 0.5 x 150 beats 0.2 x 2100 / 9 = 47 g
    expect(f.derivation.notes?.join(' ')).toContain('0.5 g/kg');
  });

  it('applies a saturated-fat cap when one is supplied', () => {
    const f = computeFat(male, 2700, { saturatedFatCapPercentOfEnergy: 0.1 });
    expect(f.saturatedFatCapGramsPerDay).toBe(30);
  });
});

describe('carbohydrate', () => {
  it('is the energy remainder after protein and fat', () => {
    const m = computeMacros(male, { kind: 'maintenance' }, 'moderate', 3000);
    const expected = Math.round((3000 - m.protein.gramsPerDay * 4 - m.fat.gramsPerDay * 9) / 4);
    expect(m.carbohydrate.gramsPerDay).toBe(expected);
  });

  it('carries the ACSM/Academy band for the training load and flags a shortfall', () => {
    const m = computeMacros(male, { kind: 'fat_loss' }, 'high', 2600);
    expect(m.carbohydrate.trainingLoadBandGramsPerKg).toEqual(CARB_BANDS.high);
    expect(m.carbohydrate.belowTrainingLoadBand).toBe(true);
    expect(m.carbohydrate.derivation.notes?.join(' ')).toContain('training load');
  });

  it('walks fat back to its floor before reporting a carbohydrate shortfall', () => {
    const athlete: BodyStats = { sex: 'male', ageYears: 26, heightCm: 180, weightKg: 75 };
    const generous = computeMacros(athlete, { kind: 'endurance_performance' }, 'very_high', 3600);
    // 8 g/kg = 600 g carbohydrate is unreachable at 3,600 kcal, so fat must be
    // at its floor, not at the 28% default.
    expect(generous.fat.gramsPerDay).toBe(generous.fat.floorGramsPerDay);
    expect(generous.carbohydrate.derivation.notes?.join(' ')).toContain('fat reduced');
  });

  it('meets the band when energy is sufficient', () => {
    const athlete: BodyStats = { sex: 'male', ageYears: 26, heightCm: 180, weightKg: 75 };
    const m = computeMacros(athlete, { kind: 'endurance_performance' }, 'high', 4200);
    expect(m.carbohydrate.gramsPerKgPerDay).toBeGreaterThanOrEqual(CARB_BANDS.high[0]);
    expect(m.carbohydrate.belowTrainingLoadBand).toBe(false);
  });
});

describe('fiber', () => {
  it('is 14 g per 1,000 kcal', () => {
    expect(computeFiber(2000).gramsPerDay).toBe(28);
    expect(computeFiber(1600).gramsPerDay).toBe(22);
    expect(computeFiber(4000).gramsPerDay).toBe(56);
  });

  it('takes the higher of the energy-scaled value and a lab-driven minimum', () => {
    const raised = computeFiber(1800, { minGramsPerDay: 35, reason: 'HbA1c 6.1%' });
    expect(raised.gramsPerDay).toBe(35);
    expect(raised.derivation.notes?.join(' ')).toContain('HbA1c');
    const notRaised = computeFiber(3000, { minGramsPerDay: 35 });
    expect(notRaised.gramsPerDay).toBe(42);
  });

  it('holds fiber at the maintenance figure (clamped 25-40) for a deficit goal', () => {
    // Maintenance ~2,400 cal -> 34 g. On a deficit that 14 g/1,000 cal would drop
    // toward 24 g; the hold keeps it at the maintenance figure.
    const held = computeFiber(1700, { holdMaintenanceGramsPerDay: 34 });
    expect(held.gramsPerDay).toBe(34);
    expect(held.gramsPerDay).toBeGreaterThan(Math.round((14 * 1700) / 1000)); // > the 24 g drop
    expect(held.derivation.notes?.join(' ').toLowerCase()).toContain('held');

    // Never below the 25 g Reynolds floor, even when maintenance itself is low.
    expect(computeFiber(1300, { holdMaintenanceGramsPerDay: 20 }).gramsPerDay).toBe(25);
    // Capped at 40 g even for a very large maintenance figure.
    expect(computeFiber(2000, { holdMaintenanceGramsPerDay: 60 }).gramsPerDay).toBe(40);
    // A higher lab minimum still wins over the hold.
    expect(computeFiber(1700, { holdMaintenanceGramsPerDay: 30, minGramsPerDay: 38 }).gramsPerDay).toBe(38);
  });

  it('a fat-loss client holds fiber at its maintenance value, never below 25 g (end to end)', () => {
    const client: BodyStats = { sex: 'female', ageYears: 31, heightCm: 167.6, weightKg: 65.8 };
    const maint = computeMacros(client, { kind: 'maintenance' }, 'moderate', 2400, {});
    const fatLoss = computeMacros(client, { kind: 'fat_loss' }, 'moderate', 1800, {
      maintenanceFiberGramsPerDay: maint.fiber.gramsPerDay,
    });
    const expected = Math.min(40, Math.max(25, maint.fiber.gramsPerDay));
    expect(fatLoss.fiber.gramsPerDay).toBe(expected);
    expect(fatLoss.fiber.gramsPerDay).toBeGreaterThanOrEqual(25);
  });
});

describe('property: macro calories reconcile with the energy target', () => {
  // Deterministic LCG so failures are reproducible.
  function lcg(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
  }

  it('holds across 1,000 pseudo-random clients', () => {
    const rand = lcg(20260815);
    const goals: Goal[] = [
      { kind: 'fat_loss' },
      { kind: 'muscle_gain' },
      { kind: 'maintenance' },
      { kind: 'body_recomposition' },
      { kind: 'endurance_performance' },
      { kind: 'general_health' },
    ];
    const loads: TrainingLoad[] = ['light', 'moderate', 'high', 'very_high'];
    let checked = 0;

    for (let i = 0; i < 1000; i++) {
      const stats: BodyStats = {
        sex: rand() < 0.5 ? 'male' : 'female',
        ageYears: Math.round(18 + rand() * 70),
        heightCm: Math.round(140 + rand() * 60),
        weightKg: Math.round(40 + rand() * 120),
      };
      const goal = goals[Math.floor(rand() * goals.length)];
      const load = loads[Math.floor(rand() * loads.length)];
      const energyKcal = Math.round(1200 + rand() * 3300);
      const m = computeMacros(stats, goal, load, energyKcal, {
        mealsPerDay: 3 + Math.floor(rand() * 3),
      });

      const sum =
        m.protein.gramsPerDay * 4 + m.fat.gramsPerDay * 9 + m.carbohydrate.gramsPerDay * 4;
      expect(m.macroKcal).toBe(sum);
      expect(m.protein.gramsPerDay).toBeGreaterThan(0);
      expect(m.fat.gramsPerDay).toBeGreaterThanOrEqual(m.fat.floorGramsPerDay);
      expect(m.carbohydrate.gramsPerDay).toBeGreaterThanOrEqual(0);
      expect(m.fiber.gramsPerDay).toBe(Math.round((14 * energyKcal) / 1000));

      if (m.carbohydrate.gramsPerDay > 0) {
        // Carbohydrate absorbs the remainder, so the only residual is gram
        // rounding: at most 2 kcal (half a gram of carbohydrate).
        expect(Math.abs(m.macroKcal - energyKcal)).toBeLessThanOrEqual(2);
        checked++;
      } else {
        // The only permitted escape hatch: the protein and fat floors alone
        // exceeded the energy target, which must be flagged, not hidden.
        expect(m.carbohydrate.belowTrainingLoadBand).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(900);
  });
});

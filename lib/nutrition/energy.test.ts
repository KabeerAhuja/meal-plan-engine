import { describe, expect, it } from 'vitest';
import {
  computeEnergyTarget,
  estimatedEnergyRequirement,
  energyDepositionKcal,
  exerciseEnergyExpenditureKcal,
  leanBodyMassKg,
  selectPalCategory,
  selectTrainingLoad,
  sepvKcal,
  assertSupportedLifeStage,
  EER_ADULT_MALE,
  EER_ADULT_FEMALE,
} from './energy';
import { BodyStats, PalCategory, UnsupportedClientError, WearableActivity } from './types';

describe('NASEM 2023 EER — known values from the report\'s own worked examples', () => {
  // NASEM 2023, Dietary Reference Intakes for Energy, Chapter 7 (Applications).
  it('22-year-old low-active woman, 165 cm, 63 kg -> 2,275 kcal/day', () => {
    const stats: BodyStats = { sex: 'female', ageYears: 22, heightCm: 165, weightKg: 63 };
    expect(estimatedEnergyRequirement(stats, 'low_active').value).toBe(2275);
  });

  it('70-year-old inactive woman, 157 cm, 70 kg -> 1,812 kcal/day', () => {
    const stats: BodyStats = { sex: 'female', ageYears: 70, heightCm: 157, weightKg: 70 };
    expect(estimatedEnergyRequirement(stats, 'inactive').value).toBe(1812);
  });

  it('15-year-old active boy, 170 cm, 66 kg -> 3,190 kcal/day (includes +20 kcal growth)', () => {
    const stats: BodyStats = { sex: 'male', ageYears: 15, heightCm: 170, weightKg: 66 };
    expect(estimatedEnergyRequirement(stats, 'active').value).toBe(3190);
    expect(energyDepositionKcal('male', 15)).toBe(20);
  });

  it('uses the published coefficient sets, not a resting-metabolic-rate equation', () => {
    // Spot-check the transcription against the published tables.
    expect(EER_ADULT_MALE.inactive).toEqual({
      intercept: 753.07,
      age: -10.83,
      heightCm: 6.5,
      weightKg: 14.1,
    });
    expect(EER_ADULT_FEMALE.low_active).toEqual({
      intercept: 575.77,
      age: -7.01,
      heightCm: 6.6,
      weightKg: 12.14,
    });
    // Mifflin-St Jeor for the 22-y woman would give an RMR of 1,405 kcal; the
    // engine must not be returning anything near a resting value.
    const stats: BodyStats = { sex: 'female', ageYears: 22, heightCm: 165, weightKg: 63 };
    expect(estimatedEnergyRequirement(stats, 'low_active').value).toBeGreaterThan(1800);
  });

  it('a derivation states the equation, the inputs and the source', () => {
    const stats: BodyStats = { sex: 'female', ageYears: 22, heightCm: 165, weightKg: 63 };
    const d = estimatedEnergyRequirement(stats, 'low_active').derivation;
    expect(d.equation).toContain('575.77');
    expect(d.equation).toContain('12.14');
    expect(d.inputs.weight_kg).toBe(63);
    expect(d.citations.map((c) => c.source)).toContain('NASEM');
    expect(d.result).toBe(2275);
  });
});

describe('standard error of the predicted value', () => {
  it('matches NASEM Table 5-8 by life stage and sex', () => {
    expect(sepvKcal('male', 40)).toBe(342);
    expect(sepvKcal('female', 40)).toBe(241);
    expect(sepvKcal('male', 15)).toBe(258);
    expect(sepvKcal('female', 15)).toBe(221);
  });

  it('is surfaced as an interval, never a point estimate', () => {
    const stats: BodyStats = { sex: 'male', ageYears: 40, heightCm: 178, weightKg: 80 };
    const t = computeEnergyTarget(stats, { kind: 'maintenance' }, { avgDailySteps: 6000 });
    expect(t.targetHighKcal - t.targetLowKcal).toBe(2 * 342);
    expect(t.targetLowKcal).toBe(t.targetKcal - 342);
    expect(t.targetHighKcal).toBe(t.targetKcal + 342);
  });
});

describe('PAL selection from wearable behaviour counts', () => {
  const female: BodyStats = { sex: 'female', ageYears: 35, heightCm: 165, weightKg: 70 };
  const male: BodyStats = { sex: 'male', ageYears: 30, heightCm: 180, weightKg: 85 };

  it('3,000 steps and no training -> inactive', () => {
    const r = selectPalCategory(female, { avgDailySteps: 3000 });
    expect(r.value.category).toBe('inactive');
    expect(r.value.estimatedPal).toBeLessThan(1.53);
  });

  it('10,000 steps + 150 min/week moderate -> active (free-living slope)', () => {
    // ~10,000 free-living steps reaches active PAL (Kumahara/Tanaka DLW).
    const r = selectPalCategory(female, {
      avgDailySteps: 10000,
      workouts: { minutesPerWeek: 150, intensity: 'moderate', mostlyAmbulatory: true },
    });
    expect(r.value.category).toBe('active');
  });

  it('12,000 steps + 300 min/week vigorous non-ambulatory -> very active', () => {
    const r = selectPalCategory(male, {
      avgDailySteps: 12000,
      workouts: { minutesPerWeek: 300, intensity: 'vigorous', mostlyAmbulatory: false },
    });
    expect(r.value.category).toBe('very_active');
  });

  // Plausibility fixtures — a PERMANENT guard on the free-living step slope; this
  // is the class of check that would have caught the underfeeding bug five phases
  // ago. Assert the CATEGORY, not the PAL float, so they survive a future
  // recalibration of the constants but still fail if the classification drifts.
  // Category is weight-independent (the PAL model is per-kg), so `female` suffices.
  const palFixtures: { name: string; activity: WearableActivity; category: PalCategory }[] = [
    { name: 'desk worker, 3,000 steps, no workouts', activity: { avgDailySteps: 3000 }, category: 'inactive' },
    { name: 'commuter, 10,000 steps, no workouts', activity: { avgDailySteps: 10000 }, category: 'active' },
    {
      name: 'gym-goer, 8,000 steps + 4x45min moderate',
      activity: { avgDailySteps: 8000, workouts: { minutesPerWeek: 180, intensity: 'moderate', mostlyAmbulatory: false } },
      category: 'active',
    },
    {
      name: 'marathoner, 14,000 steps + 8h/wk vigorous',
      activity: { avgDailySteps: 14000, workouts: { minutesPerWeek: 480, intensity: 'vigorous', mostlyAmbulatory: true } },
      category: 'very_active',
    },
    { name: 'bedbound, 0 steps', activity: { avgDailySteps: 0 }, category: 'inactive' },
  ];
  for (const f of palFixtures) {
    it(`plausibility: ${f.name} -> ${f.category}`, () => {
      expect(selectPalCategory(female, f.activity).value.category).toBe(f.category);
    });
  }

  it('endurance athlete, 15,000 steps + 600 min/week running -> very active', () => {
    const r = selectPalCategory(
      { sex: 'male', ageYears: 28, heightCm: 178, weightKg: 70 },
      {
        avgDailySteps: 15000,
        workouts: { minutesPerWeek: 600, intensity: 'vigorous', mostlyAmbulatory: true },
      },
    );
    expect(r.value.category).toBe('very_active');
  });

  it('does not double-count ambulatory training in both steps and workout minutes', () => {
    const ambulatory = selectPalCategory(female, {
      avgDailySteps: 14000,
      workouts: { minutesPerWeek: 350, intensity: 'moderate', mostlyAmbulatory: true },
    });
    const nonAmbulatory = selectPalCategory(female, {
      avgDailySteps: 14000,
      workouts: { minutesPerWeek: 350, intensity: 'moderate', mostlyAmbulatory: false },
    });
    expect(ambulatory.value.estimatedPal).toBeLessThan(nonAmbulatory.value.estimatedPal);
    expect(ambulatory.derivation.notes?.join(' ')).toContain('not counted twice');
  });

  it('clamps implausible step counts and says so', () => {
    const r = selectPalCategory(female, { avgDailySteps: 250000 });
    expect(r.value.estimatedPal).toBeLessThanOrEqual(2.5);
    expect(r.derivation.notes?.join(' ')).toContain('plausible ceiling');
  });

  it('flags short observation windows', () => {
    const r = selectPalCategory(female, { avgDailySteps: 9000, observationDays: 2 });
    expect(r.derivation.notes?.join(' ')).toContain('low-confidence');
  });

  it('uses age-appropriate PAL cut points (adolescents differ from adults)', () => {
    const teen: BodyStats = { sex: 'male', ageYears: 15, heightCm: 170, weightKg: 60 };
    const adult: BodyStats = { sex: 'male', ageYears: 35, heightCm: 170, weightKg: 60 };
    const activity: WearableActivity = { avgDailySteps: 11000 };
    const teenPal = selectPalCategory(teen, activity);
    const adultPal = selectPalCategory(adult, activity);
    // Same PAL estimate, different boundaries: 1.56 vs 1.53 for low active.
    expect(teenPal.value.estimatedPal).toBe(adultPal.value.estimatedPal);
    expect(teenPal.derivation.inputs.palCategoryLowerBounds).toContain('1.56');
    expect(adultPal.derivation.inputs.palCategoryLowerBounds).toContain('1.53');
  });

  it('NEVER accepts a wearable active-calorie figure', () => {
    const activity: WearableActivity = {
      avgDailySteps: 9000,
      // @ts-expect-error active-calorie fields are typed `never` on purpose:
      // consumer wearables carry 27-93% error on energy expenditure.
      activeCalories: 640,
    };
    // Even if one is smuggled past the type system at runtime, it changes nothing.
    const withField = selectPalCategory({ sex: 'female', ageYears: 35, heightCm: 165, weightKg: 70 }, activity);
    const without = selectPalCategory(
      { sex: 'female', ageYears: 35, heightCm: 165, weightKg: 70 },
      { avgDailySteps: 9000 },
    );
    expect(withField.value).toEqual(without.value);
    expect(withField.derivation.notes?.join(' ')).toContain('NEVER used');
  });
});

describe('training load band', () => {
  it('maps workout volume to the ACSM/Academy bands', () => {
    expect(selectTrainingLoad({ avgDailySteps: 4000 }).value).toBe('light');
    expect(
      selectTrainingLoad({
        avgDailySteps: 8000,
        workouts: { minutesPerWeek: 300, intensity: 'moderate', mostlyAmbulatory: false },
      }).value,
    ).toBe('moderate');
    expect(
      selectTrainingLoad({
        avgDailySteps: 8000,
        workouts: { minutesPerWeek: 700, intensity: 'vigorous', mostlyAmbulatory: false },
      }).value,
    ).toBe('high');
    expect(
      selectTrainingLoad({
        avgDailySteps: 8000,
        workouts: { minutesPerWeek: 2100, intensity: 'vigorous', mostlyAmbulatory: true },
      }).value,
    ).toBe('very_high');
  });
});

describe('goal adjustment', () => {
  const male: BodyStats = { sex: 'male', ageYears: 35, heightCm: 180, weightKg: 90 };

  it('applies a deficit for fat loss and reports maintenance separately', () => {
    const t = computeEnergyTarget(male, { kind: 'fat_loss' }, { avgDailySteps: 8000 });
    expect(t.targetKcal).toBeLessThan(t.maintenanceKcal);
    expect(t.maintenanceKcal - t.targetKcal).toBeCloseTo((0.5 * 7700) / 7, 0);
  });

  it('limits the loss rate to 1% of body weight per week', () => {
    const t = computeEnergyTarget(
      male,
      { kind: 'fat_loss', targetRateKgPerWeek: -2 },
      { avgDailySteps: 8000 },
    );
    const goalDerivation = t.derivations.find((d) => d.what.includes('Goal adjustment'))!;
    expect(goalDerivation.inputs.targetRate_kg_per_week).toBe(-0.9);
    expect(goalDerivation.notes?.join(' ')).toContain('1% of body weight');
  });

  it('caps the surplus for muscle gain', () => {
    const t = computeEnergyTarget(
      male,
      { kind: 'muscle_gain', targetRateKgPerWeek: 1 },
      { avgDailySteps: 8000 },
    );
    expect(t.targetKcal).toBeGreaterThan(t.maintenanceKcal);
    const goalDerivation = t.derivations.find((d) => d.what.includes('Goal adjustment'))!;
    expect(goalDerivation.inputs.targetRate_kg_per_week).toBe(0.45);
  });

  it('never returns a target below the adult energy floor', () => {
    const tiny: BodyStats = { sex: 'female', ageYears: 70, heightCm: 148, weightKg: 42 };
    const t = computeEnergyTarget(
      tiny,
      { kind: 'fat_loss', targetRateKgPerWeek: -1 },
      { avgDailySteps: 1500 },
    );
    expect(t.targetKcal).toBeGreaterThanOrEqual(1200);
  });

  it('makes no adjustment for maintenance or general health', () => {
    const t = computeEnergyTarget(male, { kind: 'general_health' }, { avgDailySteps: 8000 });
    expect(t.targetKcal).toBe(t.maintenanceKcal);
  });
});

describe('life-stage guards', () => {
  it('refuses pregnancy and lactation rather than guessing', () => {
    expect(() =>
      assertSupportedLifeStage({
        sex: 'female',
        ageYears: 30,
        heightCm: 165,
        weightKg: 70,
        pregnancyStatus: 'pregnant',
      }),
    ).toThrow(UnsupportedClientError);
    expect(() =>
      assertSupportedLifeStage({
        sex: 'female',
        ageYears: 30,
        heightCm: 165,
        weightKg: 70,
        pregnancyStatus: 'lactating',
      }),
    ).toThrow(/refer/i);
  });

  it('refuses under-3s (infant equations are not implemented)', () => {
    expect(() =>
      assertSupportedLifeStage({ sex: 'male', ageYears: 2, heightCm: 88, weightKg: 12 }),
    ).toThrow(UnsupportedClientError);
  });

  it('refuses impossible body stats', () => {
    expect(() =>
      assertSupportedLifeStage({ sex: 'male', ageYears: 30, heightCm: 0, weightKg: 70 }),
    ).toThrow(/Height/);
    expect(() =>
      assertSupportedLifeStage({ sex: 'male', ageYears: 30, heightCm: 175, weightKg: -1 }),
    ).toThrow(/Weight/);
  });
});

describe('edge-case clients', () => {
  it('handles a very small older adult', () => {
    const stats: BodyStats = { sex: 'female', ageYears: 82, heightCm: 145, weightKg: 40 };
    const t = computeEnergyTarget(stats, { kind: 'maintenance' }, { avgDailySteps: 2000 });
    expect(t.palCategory).toBe('inactive');
    expect(t.maintenanceKcal).toBeGreaterThan(900);
    expect(t.maintenanceKcal).toBeLessThan(1800);
  });

  it('handles a very large client', () => {
    const stats: BodyStats = { sex: 'male', ageYears: 45, heightCm: 190, weightKg: 180 };
    const t = computeEnergyTarget(stats, { kind: 'fat_loss' }, { avgDailySteps: 4000 });
    expect(t.maintenanceKcal).toBeGreaterThan(3000);
    // 1% of 180 kg would be 1.8 kg/wk = ~1,980 kcal/d, so the 25% cap binds.
    const goalDerivation = t.derivations.find((d) => d.what.includes('Goal adjustment'))!;
    expect(goalDerivation.inputs.delta_kcal_per_day).toBeGreaterThanOrEqual(
      -0.25 * t.maintenanceKcal,
    );
  });

  it('handles a competitive athlete', () => {
    const stats: BodyStats = { sex: 'male', ageYears: 26, heightCm: 183, weightKg: 78 };
    const t = computeEnergyTarget(
      stats,
      { kind: 'endurance_performance' },
      {
        avgDailySteps: 18000,
        workouts: { minutesPerWeek: 840, intensity: 'vigorous', mostlyAmbulatory: true },
      },
    );
    expect(t.palCategory).toBe('very_active');
    expect(t.maintenanceKcal).toBeGreaterThan(3300);
  });
});

describe('leanBodyMassKg (Janmahasatian 2005)', () => {
  it('estimates fat-free mass from sex, weight and BMI, and stays below total weight', () => {
    // Female 65.8 kg / 167.6 cm: BMI 23.4 -> (9270 x 65.8)/(8780 + 244 x 23.4) ~= 42.1 kg.
    const female: BodyStats = { sex: 'female', ageYears: 31, heightCm: 167.6, weightKg: 65.8 };
    expect(leanBodyMassKg(female).value).toBeCloseTo(42.1, 1);
    expect(leanBodyMassKg(female).value).toBeLessThan(female.weightKg);

    // Male 85 kg / 180 cm: BMI 26.2 -> ~63.8 kg.
    const male: BodyStats = { sex: 'male', ageYears: 30, heightCm: 180, weightKg: 85 };
    expect(leanBodyMassKg(male).value).toBeCloseTo(63.8, 1);
  });

  it('carries a Janmahasatian citation and flags that it is an estimate', () => {
    const d = leanBodyMassKg({ sex: 'female', ageYears: 40, heightCm: 160, weightKg: 60 }).derivation;
    expect(d.citations.some((c) => c.source.includes('Janmahasatian'))).toBe(true);
    expect(d.notes?.some((n) => n.toLowerCase().includes('estimate'))).toBe(true);
  });
});

describe('exerciseEnergyExpenditureKcal (behaviour counts only)', () => {
  it('is net MET x workout hours x weight, and zero with no workouts', () => {
    // 1,000 min/wk vigorous, 50 kg: 8.5 x (1000/7/60) x 50 ~= 1,012 cal/day.
    const stats: BodyStats = { sex: 'female', ageYears: 28, heightCm: 160, weightKg: 50 };
    const eee = exerciseEnergyExpenditureKcal(stats, {
      avgDailySteps: 9000,
      workouts: { minutesPerWeek: 1000, intensity: 'vigorous', mostlyAmbulatory: false },
    });
    expect(eee.value).toBeCloseTo(1012, 0);

    expect(exerciseEnergyExpenditureKcal(stats, { avgDailySteps: 3000 }).value).toBe(0);
  });
});

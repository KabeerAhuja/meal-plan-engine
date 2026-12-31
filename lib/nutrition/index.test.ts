import { describe, expect, it } from 'vitest';
import { auditTrail, computeTargets } from './index';
import type { MicroClaim } from './claims';
import { ComputeTargetsInput, Goal, UnsupportedClientError } from './types';

const isLabFlag = (c: MicroClaim): c is Extract<MicroClaim, { trigger: { kind: 'lab_flag' } }> =>
  c.trigger.kind === 'lab_flag';

const baseline: ComputeTargetsInput = {
  bodyStats: { sex: 'female', ageYears: 42, heightCm: 166, weightKg: 74 },
  goal: { kind: 'fat_loss' },
  activity: {
    avgDailySteps: 9000,
    observationDays: 28,
    workouts: { minutesPerWeek: 180, intensity: 'moderate', mostlyAmbulatory: false },
  },
  dietPattern: 'omnivore',
  mealsPerDay: 3,
};

describe('computeTargets — composition', () => {
  it('returns an energy range, macros, micros and an audit trail', () => {
    const r = computeTargets(baseline);

    expect(r.energy.targetLowKcal).toBeLessThan(r.energy.targetKcal);
    expect(r.energy.targetHighKcal).toBeGreaterThan(r.energy.targetKcal);
    expect(r.energy.sepvKcal).toBe(241);
    expect(r.energy.targetKcal).toBeLessThan(r.energy.maintenanceKcal); // deficit applied

    expect(r.macros.protein.gramsPerDay).toBeGreaterThan(100);
    expect(r.macros.protein.perMealFloorGrams).toBe(22); // 0.3 x 74 kg
    expect(r.macros.fat.gramsPerDay).toBeGreaterThanOrEqual(r.macros.fat.floorGramsPerDay);
    // fat_loss HOLDS fiber at the maintenance figure (clamped 25-40), not the
    // deficit's 14 g/1,000 cal — density rises as calories fall.
    expect(r.macros.fiber.gramsPerDay).toBe(Math.min(40, Math.max(25, r.maintenance.fiberG)));
    expect(r.macros.fiber.gramsPerDay).toBeGreaterThan(Math.round((14 * r.energy.targetKcal) / 1000));

    expect(r.micronutrients).toHaveLength(9);
    expect(r.micronutrients.find((m) => m.nutrient === 'iron')!.targetValue).toBe(18);
    expect(r.micronutrients.find((m) => m.nutrient === 'magnesium')!.ulAppliesTo).toBe(
      'supplemental_only',
    );
    expect(r.micronutrients.find((m) => m.nutrient === 'folate')!.ulAppliesTo).toBe(
      'synthetic_only',
    );

    const trail = auditTrail(r);
    expect(trail.length).toBeGreaterThan(10);
    expect(trail.join('\n')).toContain('NASEM');
  });

  it('macro calories reconcile with the energy target', () => {
    const r = computeTargets(baseline);
    expect(Math.abs(r.macros.energyReconciliationDeltaKcal)).toBeLessThanOrEqual(2);
    expect(r.warnings.join(' ')).not.toContain('differ from the energy target');
  });

  it('every derivation names an equation, its inputs and a result', () => {
    const r = computeTargets(baseline);
    for (const d of r.derivations) {
      expect(d.what.length).toBeGreaterThan(3);
      expect(d.equation.length).toBeGreaterThan(3);
      expect(Object.keys(d.inputs).length).toBeGreaterThan(0);
      expect(d.result).toBeDefined();
    }
  });

  it('refuses unsupported life stages instead of guessing', () => {
    expect(() =>
      computeTargets({
        ...baseline,
        bodyStats: { ...baseline.bodyStats, pregnancyStatus: 'pregnant' },
      }),
    ).toThrow(UnsupportedClientError);
  });
});

describe('computeTargets — labs flow through to targets', () => {
  it('applies HbA1c, lipid and ferritin rules end to end', () => {
    const r = computeTargets({
      ...baseline,
      labs: [
        { marker: 'hba1c', value: 6.1, unit: 'percent', confirmed: true },
        { marker: 'ldl_c', value: 168, unit: 'mg_per_dL', confirmed: true, labFlag: 'high' },
        { marker: 'ferritin', value: 13, unit: 'ng_per_mL', confirmed: true, labFlag: 'low' },
        { marker: 'hs_crp', value: 0.9, unit: 'mg_per_L', confirmed: true },
      ],
    });

    // fiber = max(HbA1c floor 30, held maintenance fiber clamped 25-40).
    const heldFiber = Math.min(40, Math.max(25, r.maintenance.fiberG));
    expect(r.macros.fiber.gramsPerDay).toBe(Math.max(30, heldFiber));
    expect(r.macros.fiber.solubleFiberGramsPerDay).toBe(10);
    expect(r.macros.fat.saturatedFatCapGramsPerDay).toBe(
      Math.round((0.1 * r.energy.targetKcal) / 9),
    );
    expect(r.micronutrients.find((m) => m.nutrient === 'iron')!.targetValue).toBe(27);
    expect(r.warnings.join(' ')).toContain('low-GI');
  });

  it('withholds the iron rule when hs-CRP is elevated, end to end', () => {
    const r = computeTargets({
      ...baseline,
      labs: [
        { marker: 'ferritin', value: 13, unit: 'ng_per_mL', confirmed: true, labFlag: 'low' },
        { marker: 'hs_crp', value: 9.2, unit: 'mg_per_L', confirmed: true, labFlag: 'high' },
      ],
    });
    expect(r.micronutrients.find((m) => m.nutrient === 'iron')!.targetValue).toBe(18);
    expect(r.labs.referrals.some((x) => x.marker === 'ferritin')).toBe(true);
  });

  it('ignores unconfirmed labs and says so', () => {
    const r = computeTargets({
      ...baseline,
      labs: [{ marker: 'hba1c', value: 7.4, unit: 'percent', confirmed: false }],
    });
    // Unconfirmed lab ignored; fiber is still the fat_loss held value, not a lab min.
    expect(r.macros.fiber.gramsPerDay).toBe(Math.min(40, Math.max(25, r.maintenance.fiberG)));
    expect(r.warnings.join(' ')).toContain('unconfirmed');
  });

  it('refers, without changing a single target, for markers outside the four rules', () => {
    const withLabs = computeTargets({
      ...baseline,
      labs: [
        { marker: 'other', name: 'TSH', value: 6.2, unit: 'mIU/L', confirmed: true, labFlag: 'high' },
      ],
    });
    const without = computeTargets(baseline);
    expect(withLabs.macros).toEqual(without.macros);
    expect(withLabs.micronutrients).toEqual(without.micronutrients);
    expect(withLabs.labs.referrals).toHaveLength(1);
  });
});

describe('computeTargets — client archetypes', () => {
  it('very small older adult', () => {
    const r = computeTargets({
      bodyStats: { sex: 'female', ageYears: 78, heightCm: 150, weightKg: 46 },
      goal: { kind: 'general_health' },
      activity: { avgDailySteps: 3500, observationDays: 30 },
      mealsPerDay: 3,
    });
    expect(r.energy.palCategory).toBe('inactive');
    expect(r.macros.protein.gramsPerKgPerDay).toBeGreaterThanOrEqual(1.2);
    expect(r.macros.protein.perMealFloorGrams).toBe(18); // 0.4 g/kg for 65+
    expect(r.micronutrients.find((m) => m.nutrient === 'vitamin_d')!.targetValue).toBe(20);
    expect(r.micronutrients.find((m) => m.nutrient === 'calcium')!.targetValue).toBe(1200);
    expect(r.micronutrients.find((m) => m.nutrient === 'iron')!.targetValue).toBe(8);
  });

  it('very large client on a deficit', () => {
    const r = computeTargets({
      bodyStats: { sex: 'male', ageYears: 47, heightCm: 188, weightKg: 172 },
      goal: { kind: 'fat_loss', targetRateKgPerWeek: -1 },
      activity: { avgDailySteps: 4200, observationDays: 14 },
    });
    // Fat floor is set by 0.5 g/kg, not by the percentage rule.
    expect(r.macros.fat.floorGramsPerDay).toBe(86);
    expect(r.macros.protein.referenceWeightKg).toBeLessThan(172);
    expect(r.energy.targetKcal).toBeGreaterThan(1500);
    expect(Math.abs(r.macros.energyReconciliationDeltaKcal)).toBeLessThanOrEqual(2);
  });

  it('vegan endurance athlete', () => {
    const r = computeTargets({
      bodyStats: { sex: 'female', ageYears: 29, heightCm: 170, weightKg: 58 },
      goal: { kind: 'endurance_performance' },
      activity: {
        avgDailySteps: 16000,
        observationDays: 28,
        workouts: { minutesPerWeek: 600, intensity: 'vigorous', mostlyAmbulatory: true },
      },
      dietPattern: 'vegan',
      mealsPerDay: 4,
    });
    expect(r.energy.palCategory).toBe('very_active');
    // NASEM's very-active female equation returns ~2,580 kcal here — noticeably
    // less than an RMR x activity-factor approach would give. That is the
    // equation's answer, and the +/-241 kcal interval is where the honesty is.
    expect(r.energy.targetKcal).toBeGreaterThan(2500);
    expect(r.energy.targetHighKcal - r.energy.targetLowKcal).toBe(482);
    expect(r.micronutrients.find((m) => m.nutrient === 'iron')!.targetValue).toBe(32.4); // 18 x 1.8
    expect(r.micronutrients.find((m) => m.nutrient === 'zinc')!.targetValue).toBe(12); // 8 x 1.5
    expect(r.macros.carbohydrate.gramsPerKgPerDay).toBeGreaterThan(4);
  });

  it('adolescent athlete uses the paediatric equation and growth term', () => {
    const r = computeTargets({
      bodyStats: { sex: 'male', ageYears: 16, heightCm: 175, weightKg: 68 },
      goal: { kind: 'muscle_gain' },
      activity: {
        avgDailySteps: 12000,
        workouts: { minutesPerWeek: 420, intensity: 'vigorous', mostlyAmbulatory: false },
      },
    });
    expect(r.energy.sepvKcal).toBe(258);
    const eerDerivation = r.derivations.find((d) => d.what.includes('Estimated Energy'))!;
    expect(eerDerivation.inputs.energyDeposition_kcal).toBe(20);
    expect(eerDerivation.inputs.lifeStage).toContain('3-18');
  });
});

describe('computeTargets — framework, gates and claims', () => {
  it('carries the goal framework, active deltas, gates and claims', () => {
    const r = computeTargets(baseline);
    expect(r.framework.goal).toBe('fat_loss');
    expect(r.activeDeltas.length).toBe(r.framework.deltas.length); // nothing blocked
    expect(r.gates.map((g) => g.gate)).toContain('energy_availability');
    expect(r.gates.map((g) => g.gate)).toContain('potassium_renal');
    expect(Array.isArray(r.claims)).toBe(true);
    // Every gate is auditable alongside the applied numbers.
    expect(r.derivations.some((d) => d.what.includes('Energy availability'))).toBe(true);
  });

  it('fails the potassium gate closed when no health answer is given', () => {
    const potassium = computeTargets(baseline).gates.find((g) => g.gate === 'potassium_renal')!;
    expect(potassium.passed).toBe(false);
  });

  it('clamps energy for a high-training fat-loss client, keeping the delta', () => {
    const r = computeTargets({
      bodyStats: { sex: 'female', ageYears: 28, heightCm: 160, weightKg: 50 },
      goal: { kind: 'fat_loss' },
      activity: {
        avgDailySteps: 9000,
        observationDays: 30,
        workouts: { minutesPerWeek: 1000, intensity: 'vigorous', mostlyAmbulatory: false },
      },
    });
    const ea = r.gates.find((g) => g.gate === 'energy_availability')!;
    expect(ea.passed).toBe(false);
    expect(ea.opsReview).toBe(true);
    expect(ea.effect.kind).toBe('clamp_energy_floor');
    if (ea.effect.kind === 'clamp_energy_floor') {
      expect(r.energy.targetKcal).toBe(ea.effect.minKcal); // intake raised to the floor
    }
    expect(r.activeDeltas.some((d) => d.axis === 'energy')).toBe(true); // delta kept, not removed
    expect(r.warnings.join(' ').toLowerCase()).toContain('energy availability');
  });

  it('emits a ferritin lab_flag claim (with referral) when ferritin is low and CRP normal', () => {
    const r = computeTargets({
      ...baseline,
      labs: [
        { marker: 'ferritin', value: 13, unit: 'ng_per_mL', confirmed: true, labFlag: 'low' },
        { marker: 'hs_crp', value: 0.9, unit: 'mg_per_L', confirmed: true },
      ],
    });
    const labFlag = r.claims.find(isLabFlag);
    expect(labFlag).toBeDefined();
    expect(labFlag!.trigger.marker).toBe('ferritin');
    expect(labFlag!.referral.toLowerCase()).toContain('physician');
    // No composition claims without a planComposition.
    expect(r.claims.some((c) => c.trigger.kind === 'composition')).toBe(false);
  });
});

describe('computeTargets — resolved delta copy (maintenance pass)', () => {
  it("a fat-loss client's maintenance baseline matches an identical maintenance client (carb is the remainder)", () => {
    const fatLoss = computeTargets(baseline);
    const maint = computeTargets({ ...baseline, goal: { kind: 'maintenance' } });

    // The base numbers come from a maintenance-energy pass. If they were computed
    // from the goal-adjusted energy, protein (g/kg) would still match but
    // carbohydrate — the energy remainder — would silently be the deficit carb.
    expect(fatLoss.maintenance.carbG).toBe(maint.macros.carbohydrate.gramsPerDay);
    expect(fatLoss.maintenance.energyKcal).toBe(maint.energy.targetKcal);
    expect(fatLoss.maintenance.proteinG).toBe(maint.macros.protein.gramsPerDay);
    // And the baseline is genuinely NOT the goal figure (a deficit lowers carb).
    expect(fatLoss.maintenance.carbG).not.toBe(fatLoss.macros.carbohydrate.gramsPerDay);
    // The resolved energy delta shows the maintenance calories as its base.
    const energyDelta = fatLoss.resolvedDeltas.find((d) => d.axis === 'energy')!;
    expect(energyDelta.change).toContain(fatLoss.maintenance.energyKcal.toLocaleString('en-US'));
  });

  it('leaves no unresolved {{token}} in any resolved delta of any goal', () => {
    const goals: Goal[] = [
      { kind: 'fat_loss' },
      { kind: 'muscle_gain' },
      { kind: 'endurance_performance' },
      { kind: 'general_health' },
      { kind: 'body_recomposition' },
    ];
    for (const goal of goals) {
      const r = computeTargets({ ...baseline, goal });
      for (const d of r.resolvedDeltas) {
        expect(d.change, `${goal.kind} / ${d.axis} change`).not.toContain('{{');
        expect(d.why, `${goal.kind} / ${d.axis} why`).not.toContain('{{');
      }
    }
  });

  it("maintenance's resolvedDeltas is empty — it is the baseline", () => {
    const r = computeTargets({ ...baseline, goal: { kind: 'maintenance' } });
    expect(r.activeDeltas).toHaveLength(0);
    expect(r.resolvedDeltas).toHaveLength(0);
  });
});

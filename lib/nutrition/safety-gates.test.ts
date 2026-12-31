import { describe, expect, it } from 'vitest';
import { computeEnergyTarget } from './energy';
import { applyLabAdjustments } from './labs';
import {
  evaluateSafetyGates,
  type GateEffect,
  type GateResult,
  type ScreenAnswer,
} from './safety-gates';
import type { BodyStats, LabMarker, WearableActivity } from './types';

// A small, lean, very-high-training-load woman: a 20% fat-loss deficit pushes
// her energy availability below the IOC trigger — the classic RED-S case, and
// the reason EA is evaluated for fat loss, not endurance.
const highTrainingFemale: BodyStats = { sex: 'female', ageYears: 28, heightCm: 160, weightKg: 50 };
const highTraining: WearableActivity = {
  avgDailySteps: 9000,
  observationDays: 30,
  workouts: { minutesPerWeek: 1000, intensity: 'vigorous', mostlyAmbulatory: false },
};

// A sedentary woman with a modest deficit stays above the trigger.
const sedentaryFemale: BodyStats = { sex: 'female', ageYears: 35, heightCm: 165, weightKg: 72 };
const lightActivity: WearableActivity = { avgDailySteps: 4000, observationDays: 30 };

const fatLoss = { kind: 'fat_loss' } as const;

function eaOf(bodyStats: BodyStats, activity: WearableActivity): GateResult {
  const energy = computeEnergyTarget(bodyStats, fatLoss, activity);
  const gate = evaluateSafetyGates({ bodyStats, activity, energy }).find(
    (g) => g.gate === 'energy_availability',
  );
  if (!gate) throw new Error('energy_availability gate missing');
  return gate;
}

/** Model the effect on intake, to prove no gate ever reduces it. */
function applyEnergyEffect(intake: number, effect: GateEffect): number {
  return effect.kind === 'clamp_energy_floor' ? Math.max(intake, effect.minKcal) : intake;
}

describe('energy availability gate', () => {
  it('clamps a high-training fat-loss client below EA 30 up to a floor, keeps the delta, flags review', () => {
    const energy = computeEnergyTarget(highTrainingFemale, fatLoss, highTraining);
    const ea = evaluateSafetyGates({
      bodyStats: highTrainingFemale,
      activity: highTraining,
      energy,
    }).find((g) => g.gate === 'energy_availability')!;

    expect(ea.passed).toBe(false);
    expect(ea.effect.kind).toBe('clamp_energy_floor'); // clamp, NOT block — the delta stays
    if (ea.effect.kind === 'clamp_energy_floor') {
      expect(ea.effect.minKcal).toBeGreaterThan(energy.targetKcal); // clamping RAISES intake
    }
    expect(ea.opsReview).toBe(true); // it acts on an FFM estimate → human review
    expect(ea.reason.toLowerCase()).toContain('review');
  });

  it('passes a sedentary client with a modest deficit and does not flag review', () => {
    const ea = eaOf(sedentaryFemale, lightActivity);
    expect(ea.passed).toBe(true);
    expect(ea.opsReview).toBe(false);
  });

  it('never reduces intake — the energy effect is a floor, never a cut', () => {
    for (const [bodyStats, activity] of [
      [highTrainingFemale, highTraining],
      [sedentaryFemale, lightActivity],
    ] as const) {
      const energy = computeEnergyTarget(bodyStats, fatLoss, activity);
      for (const g of evaluateSafetyGates({ bodyStats, activity, energy })) {
        expect(applyEnergyEffect(energy.targetKcal, g.effect)).toBeGreaterThanOrEqual(
          energy.targetKcal,
        );
      }
    }
  });
});

describe('potassium renal gate — fail closed', () => {
  const potassiumGate = (answer?: ScreenAnswer): GateResult => {
    const energy = computeEnergyTarget(sedentaryFemale, fatLoss, lightActivity);
    return evaluateSafetyGates({
      bodyStats: sedentaryFemale,
      activity: lightActivity,
      energy,
      clientAnswers: answer ? { renalOrRaasMedication: answer } : undefined,
    }).find((g) => g.gate === 'potassium_renal')!;
  };

  it('is CLOSED when the kidney/medication question is unanswered', () => {
    const gate = potassiumGate(undefined);
    expect(gate.passed).toBe(false);
    // It withholds the potassium MicroClaim; it does not block a delta.
    expect(gate.effect.kind).toBe('withhold_claim');
    if (gate.effect.kind === 'withhold_claim') {
      expect(gate.effect.claims).toContain('potassium');
    }
  });

  it('is CLOSED for "Not sure" and "Yes"', () => {
    expect(potassiumGate('not_sure').passed).toBe(false);
    expect(potassiumGate('yes').passed).toBe(false);
  });

  it('opens only for an explicit "No"', () => {
    expect(potassiumGate('no').passed).toBe(true);
  });
});

describe('referral gates', () => {
  const base = () => ({
    bodyStats: sedentaryFemale,
    activity: lightActivity,
    energy: computeEnergyTarget(sedentaryFemale, fatLoss, lightActivity),
  });

  it('uses the 150 (menstruating) ferritin threshold for a female by default, and 200 only on an explicit "no"', () => {
    // 175 ng/mL: above 150 (menstruating default) but below 200 (non-menstruating).
    const ferritin175: LabMarker = { marker: 'ferritin', value: 175, unit: 'ng_per_mL', confirmed: true };
    const dflt = evaluateSafetyGates({ ...base(), labs: [ferritin175] }).find((g) => g.gate === 'iron_overload');
    expect(dflt).toBeDefined(); // 175 > 150 -> overload referral for a (default) menstruating female
    const notSure = evaluateSafetyGates({
      ...base(),
      labs: [ferritin175],
      clientAnswers: { menstruates: 'not_sure' },
    }).find((g) => g.gate === 'iron_overload');
    expect(notSure).toBeDefined(); // not_sure keeps 150
    const no = evaluateSafetyGates({
      ...base(),
      labs: [ferritin175],
      clientAnswers: { menstruates: 'no' },
    }).find((g) => g.gate === 'iron_overload');
    expect(no).toBeUndefined(); // explicit "no" -> 200 threshold -> 175 not overloaded
  });

  it('routes high ferritin to a referral with zero dietary adjustments', () => {
    const ferritinHigh: LabMarker = {
      marker: 'ferritin',
      value: 400,
      unit: 'ng_per_mL',
      confirmed: true,
      labFlag: 'high',
    };
    const iron = evaluateSafetyGates({ ...base(), labs: [ferritinHigh] }).find(
      (g) => g.gate === 'iron_overload',
    );
    expect(iron).toBeDefined();
    expect(iron!.passed).toBe(false);
    expect(iron!.effect.kind).toBe('referral_only'); // structurally cannot change the meal plan
    expect(iron!.opsReview).toBe(true);
    expect(iron!.reason.toLowerCase()).toContain('physician');

    // And the labs pipeline itself makes no dietary iron change for high ferritin.
    const labResult = applyLabAdjustments([ferritinHigh], {
      stats: sedentaryFemale,
      dietPattern: 'omnivore',
      energyKcal: 1800,
      currentIronTargetMg: 18,
      currentFiberTargetG: 25,
    });
    expect(labResult.adjustments.some((a) => a.kind === 'raise_iron')).toBe(false);
  });

  it('does not emit an iron_overload gate for ferritin below the overload threshold', () => {
    const ferritinLow: LabMarker = {
      marker: 'ferritin',
      value: 12,
      unit: 'ng_per_mL',
      confirmed: true,
      labFlag: 'low',
    };
    expect(
      evaluateSafetyGates({ ...base(), labs: [ferritinLow] }).find((g) => g.gate === 'iron_overload'),
    ).toBeUndefined();
  });

  it('ignores an unconfirmed high ferritin', () => {
    const unconfirmed: LabMarker = {
      marker: 'ferritin',
      value: 400,
      unit: 'ng_per_mL',
      confirmed: false,
    };
    expect(
      evaluateSafetyGates({ ...base(), labs: [unconfirmed] }).find(
        (g) => g.gate === 'iron_overload',
      ),
    ).toBeUndefined();
  });

  it('routes an abnormal regulatory-axis marker (serum potassium) to a referral', () => {
    const highK: LabMarker = {
      marker: 'other',
      name: 'Serum potassium',
      value: 5.9,
      unit: 'mmol_per_L',
      confirmed: true,
      labFlag: 'high',
    };
    const ar = evaluateSafetyGates({ ...base(), labs: [highK] }).find(
      (g) => g.gate === 'abnormal_referral_only',
    );
    expect(ar).toBeDefined();
    expect(ar!.effect.kind).toBe('referral_only');
    expect(ar!.opsReview).toBe(true);
  });
});

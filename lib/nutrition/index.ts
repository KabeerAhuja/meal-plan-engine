/**
 * Nutrient target engine — single entry point.
 *
 * computeTargets() composes:
 *   energy.ts    NASEM 2023 EER + PAL from wearable behaviour counts -> kcal range
 *   macros.ts    protein -> fat -> carbohydrate remainder -> fiber
 *   micros.ts    DRI targets + UL scope handling
 *   labs.ts      the four evidence-based adjustments, everything else referred
 *   reconcile.ts (not called here — it runs weekly, on measured weight)
 *
 * Order matters: labs are evaluated against the baseline targets so an
 * adjustment can be expressed as "raise fiber from 31 g to 35 g" rather than as
 * a bare number, and the final targets are then recomputed with those
 * adjustments applied.
 */

import {
  computeEnergyTarget,
  selectTrainingLoad,
  assertSupportedLifeStage,
  leanBodyMassKg,
  exerciseEnergyExpenditureKcal,
  ENERGY_PER_KG_BODY_MASS,
  round,
} from './energy';
import { computeMacros } from './macros';
import { computeMicronutrientTargets } from './micros';
import { applyLabAdjustments, labDrivenOptions } from './labs';
import {
  GOAL_FRAMEWORKS,
  resolveDeltaCopy,
  type DeltaCopyContext,
  type GoalDelta,
} from './goal-frameworks';
import { evaluateSafetyGates } from './safety-gates';
import { buildMicroClaims, type MicroClaim } from './claims';
import {
  ComputeTargetsInput,
  ComputeTargetsResult,
  Derivation,
  EnergyTarget,
  MicronutrientKey,
  MicronutrientTarget,
} from './types';

/** "2,401" — deterministic thousands separator (no locale dependence). */
function grouped(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
/** "6" for 6.0, "6.3" for 6.3 — trailing .0 stripped (carbohydrate g/kg style). */
function trimmed(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

export function computeTargets(input: ComputeTargetsInput): ComputeTargetsResult {
  const { bodyStats, goal, activity } = input;
  const dietPattern = input.dietPattern ?? 'omnivore';
  const mealsPerDay = input.mealsPerDay ?? 3;
  const warnings: string[] = [];

  assertSupportedLifeStage(bodyStats);

  // 1. Energy + framework -----------------------------------------------------
  const initialEnergy = computeEnergyTarget(bodyStats, goal, activity);
  const trainingLoad = selectTrainingLoad(activity);
  const framework = GOAL_FRAMEWORKS[goal.kind];

  // 1.5 Safety gates. Evaluated against the goal-adjusted intake, for EVERY goal
  //     (energy availability is a risk of intake + training, not of a goal).
  const gates = evaluateSafetyGates({
    bodyStats,
    activity,
    energy: initialEnergy,
    labs: input.labs,
    clientAnswers: input.clientAnswers,
  });

  // 1.6 Apply the energy-availability CLAMP: if a deficit drops EA below the IOC
  //     trigger, raise intake to the floor that holds EA >= 30 (never lower it),
  //     keep the delta, and flag for human review. Everything downstream uses the
  //     clamped figure, so the plan and the resolved copy show the same number.
  let energy = initialEnergy;
  const eaGate = gates.find((g) => g.gate === 'energy_availability');
  if (
    eaGate &&
    !eaGate.passed &&
    eaGate.effect.kind === 'clamp_energy_floor' &&
    eaGate.effect.minKcal > initialEnergy.targetKcal
  ) {
    const clamped = eaGate.effect.minKcal;
    energy = {
      ...initialEnergy,
      targetKcal: clamped,
      targetLowKcal: clamped - initialEnergy.sepvKcal,
      targetHighKcal: clamped + initialEnergy.sepvKcal,
      derivations: [...initialEnergy.derivations, eaGate.derivation],
    } satisfies EnergyTarget;
    warnings.push(
      `Energy availability: intake clamped up to ${clamped} cal to keep it at or above the review trigger; the goal delta is kept and this is flagged for human review.`,
    );
  }

  // 1.7 MAINTENANCE PASS ------------------------------------------------------
  // Computed up front (from MAINTENANCE energy, never the goal-adjusted figure —
  // carbohydrate is the remainder) because two things downstream need it: the
  // fiber-hold for deficit goals (max(14 g/1,000 cal, clamp(maintenance fiber,
  // 25, 40))) and the delta-copy base* tokens / "vs maintenance" view. Carries no
  // lab adjustments — it is the untouched baseline the goal diffs against.
  const maintEnergy = computeEnergyTarget(bodyStats, { kind: 'maintenance' }, activity);
  const maintMacros = computeMacros(bodyStats, { kind: 'maintenance' }, trainingLoad.value, maintEnergy.targetKcal, {
    mealsPerDay,
  });

  // 2. Baseline macros and micros, pre-lab ------------------------------------
  const baselineMacros = computeMacros(bodyStats, goal, trainingLoad.value, energy.targetKcal, {
    mealsPerDay,
    maintenanceFiberGramsPerDay: maintMacros.fiber.gramsPerDay,
  });
  const baselineMicros = computeMicronutrientTargets(bodyStats, {
    dietPattern,
    menstruates: input.clientAnswers?.menstruates,
  });
  const baselineIron = baselineMicros.find((m) => m.nutrient === 'iron');

  // 3. Labs -------------------------------------------------------------------
  const labResult = applyLabAdjustments(input.labs, {
    stats: bodyStats,
    dietPattern,
    energyKcal: energy.targetKcal,
    currentIronTargetMg: baselineIron ? baselineIron.targetValue : 8,
    currentFiberTargetG: baselineMacros.fiber.gramsPerDay,
  });
  const labOptions = labDrivenOptions(labResult);

  // 4. Final targets with lab adjustments applied ------------------------------
  const macros = computeMacros(bodyStats, goal, trainingLoad.value, energy.targetKcal, {
    mealsPerDay,
    saturatedFatCapPercentOfEnergy: labOptions.saturatedFatCapPercentOfEnergy,
    fiberMinGramsPerDay: labOptions.fiberMinGramsPerDay,
    fiberReason: labOptions.fiberReason,
    solubleFiberGramsPerDay: labOptions.solubleFiberGramsPerDay,
    maintenanceFiberGramsPerDay: maintMacros.fiber.gramsPerDay,
  });
  const micronutrients: MicronutrientTarget[] = computeMicronutrientTargets(bodyStats, {
    dietPattern,
    overrides: labOptions.micronutrientOverrides,
    menstruates: input.clientAnswers?.menstruates,
  });

  // 4.5 Framework deltas and micronutrient claims -----------------------------
  // A closed block_delta gate removes deltas by axis (none fire today: potassium
  // is a withhold_claim, not a delta). The EA clamp above does NOT filter deltas.
  const activeDeltas: GoalDelta[] = framework.deltas.filter(
    (d) =>
      !gates.some((g) => !g.passed && g.effect.kind === 'block_delta' && g.effect.axes.includes(d.axis)),
  );

  const withheldClaims = new Set<MicronutrientKey>(
    gates
      .filter((g) => !g.passed && g.effect.kind === 'withhold_claim')
      .flatMap((g) => (g.effect.kind === 'withhold_claim' ? g.effect.claims : []) as MicronutrientKey[]),
  );
  const claims: MicroClaim[] = buildMicroClaims({
    labs: labResult,
    micronutrients,
    planComposition: input.planComposition,
    dietPattern,
  }).filter((c) => {
    const nutrient =
      c.trigger.kind === 'composition' || c.trigger.kind === 'diet_pattern' ? c.trigger.nutrient : null;
    return !(nutrient !== null && withheldClaims.has(nutrient));
  });

  // 4.6 Resolve delta copy against the maintenance pass -----------------------
  // Formatting (thousands separators, "2.0" not "2") is done here so templates
  // only substitute; the page renders resolvedDeltas verbatim (no nutrition
  // math in TSX). base* tokens come from the maintenance pass computed in 1.7.
  const ffm = leanBodyMassKg(bodyStats);
  const eee = exerciseEnergyExpenditureKcal(bodyStats, activity);
  const energyDeltaKcal = energy.targetKcal - maintEnergy.targetKcal;

  const deltaCtx: DeltaCopyContext = {
    baseCal: grouped(maintEnergy.targetKcal),
    targetCal: grouped(energy.targetKcal),
    energyDeltaPct: Math.round((Math.abs(energyDeltaKcal) / maintEnergy.targetKcal) * 100),
    lossRatePctBwPerWeek: (
      (Math.abs((energyDeltaKcal * 7) / ENERGY_PER_KG_BODY_MASS) / bodyStats.weightKg) *
      100
    ).toFixed(2),
    baseProtein: Math.round(maintMacros.protein.gramsPerDay),
    targetProtein: Math.round(macros.protein.gramsPerDay),
    proteinGPerKg: macros.protein.gramsPerKgPerDay.toFixed(1),
    targetFiber: Math.round(macros.fiber.gramsPerDay),
    perMealProteinFloorG: Math.round(macros.protein.perMealFloorGrams),
    baseCarb: Math.round(maintMacros.carbohydrate.gramsPerDay),
    targetCarb: Math.round(macros.carbohydrate.gramsPerDay),
    carbGPerKg: trimmed(macros.carbohydrate.gramsPerKgPerDay),
    carbBandLow: trimmed(macros.carbohydrate.trainingLoadBandGramsPerKg[0]),
    carbBandHigh: trimmed(macros.carbohydrate.trainingLoadBandGramsPerKg[1]),
    eaKcalPerKgFfm: Math.round((energy.targetKcal - eee.value) / ffm.value),
  };

  const resolvedDeltas: GoalDelta[] = activeDeltas.map((d) => ({ ...d, ...resolveDeltaCopy(d, deltaCtx) }));

  const maintenance = {
    energyKcal: maintEnergy.targetKcal,
    proteinG: maintMacros.protein.gramsPerDay,
    carbG: maintMacros.carbohydrate.gramsPerDay,
    fatG: maintMacros.fat.gramsPerDay,
    fiberG: maintMacros.fiber.gramsPerDay,
  };

  // 5. Warnings ---------------------------------------------------------------
  if (macros.carbohydrate.belowTrainingLoadBand) {
    warnings.push(
      `Carbohydrate (${macros.carbohydrate.gramsPerKgPerDay} g/kg) is below the ${trainingLoad.value} training-load band of ${macros.carbohydrate.trainingLoadBandGramsPerKg[0]}-${macros.carbohydrate.trainingLoadBandGramsPerKg[1]} g/kg. Training quality will suffer before body composition improves.`,
    );
  }
  if (Math.abs(macros.energyReconciliationDeltaKcal) > 10) {
    warnings.push(
      `Macro calories (${macros.macroKcal}) differ from the energy target (${energy.targetKcal}) by ${macros.energyReconciliationDeltaKcal} kcal. This should only happen when a floor was binding.`,
    );
  }
  if (macros.protein.perMealFloorGrams * mealsPerDay > macros.protein.gramsPerDay) {
    warnings.push(
      `Per-meal protein floor (${macros.protein.perMealFloorGrams} g x ${mealsPerDay}) exceeds the daily protein target (${macros.protein.gramsPerDay} g).`,
    );
  }
  if (labResult.ignoredUnconfirmed.length > 0) {
    warnings.push(
      `Ignored ${labResult.ignoredUnconfirmed.length} unconfirmed lab marker(s): ${labResult.ignoredUnconfirmed.join(', ')}. Only confirmed results drive targets.`,
    );
  }
  if (activity.observationDays !== undefined && activity.observationDays < 7) {
    warnings.push(
      `Activity data covers only ${activity.observationDays} day(s); the PAL category is provisional.`,
    );
  }
  if (labOptions.preferLowGiBases) {
    warnings.push('Carbohydrate bases must be low-GI selections (see lab adjustments).');
  }

  const summary: Derivation = {
    what: 'Composed daily targets',
    equation:
      'energy (NASEM EER +/- SEPV, goal-adjusted) -> protein (g/kg by goal) -> fat (max(20% energy, 0.5 g/kg) floor) -> carbohydrate (remainder, checked against training-load band) -> fiber (14 g/1,000 kcal) -> micronutrients (DRI) -> lab adjustments',
    inputs: {
      sex: bodyStats.sex,
      age_y: bodyStats.ageYears,
      height_cm: bodyStats.heightCm,
      weight_kg: bodyStats.weightKg,
      goal: goal.kind,
      dietPattern,
      mealsPerDay,
      palCategory: energy.palCategory,
      trainingLoad: trainingLoad.value,
      energyTarget_kcal: energy.targetKcal,
      protein_g: macros.protein.gramsPerDay,
      fat_g: macros.fat.gramsPerDay,
      carbohydrate_g: macros.carbohydrate.gramsPerDay,
      fiber_g: macros.fiber.gramsPerDay,
      labAdjustments: labResult.adjustments.length,
      referrals: labResult.referrals.length,
    },
    result: `${energy.targetLowKcal}-${energy.targetHighKcal} kcal/d`,
    citations: [],
    notes: [
      'The energy figure is an estimate with a 221-342 kcal/d standard error until reconcileWeeklyEnergy() has at least two weeks of weight data to correct it against.',
    ],
  };

  return {
    energy,
    macros,
    micronutrients,
    labs: labResult,
    warnings,
    maintenance,
    framework,
    activeDeltas,
    resolvedDeltas,
    claims,
    gates,
    derivations: [
      ...energy.derivations,
      trainingLoad.derivation,
      macros.protein.derivation,
      macros.fat.derivation,
      macros.carbohydrate.derivation,
      macros.fiber.derivation,
      ...micronutrients.map((m) => m.derivation),
      ...labResult.adjustments.map((a) => a.derivation),
      // A blocked/clamped gate is as auditable as an applied delta.
      ...gates.map((g) => g.derivation),
      summary,
    ],
  };
}

/** Everything an auditor needs, flattened. */
export function auditTrail(result: ComputeTargetsResult): string[] {
  return result.derivations.map(
    (d) =>
      `${d.what}: ${d.equation} | inputs: ${JSON.stringify(d.inputs)} | result: ${d.result} | sources: ${d.citations
        .map((c) => c.source)
        .join('; ')}`,
  );
}

export { round };
export * from './types';
export * from './energy';
export * from './macros';
export * from './micros';
export * from './dri-tables';
export * from './labs';
export * from './reconcile';

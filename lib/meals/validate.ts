/**
 * The deterministic validation layer — the most important code in this repo.
 *
 * It NEVER trusts a model-supplied nutrient number. For every plate it:
 *   1. Recomputes the nutrient panel from the foods table (per 100 g × grams).
 *   2. Hard-fails any allergen the client excludes (deterministic exclusion,
 *      no exceptions).
 *   3. Hard-fails any Tolerable Upper Intake Level breach, delegating to
 *      `assessUpperLimit` so `ulAppliesTo` is honoured — magnesium (UL is
 *      supplemental-only) and folate (synthetic-only) never false-alarm on food.
 *   4. Hard-fails a plate below the per-meal protein floor (~0.3 g/kg).
 *   5. Scores deviation from the per-meal target share and flags outliers for a
 *      human to review before the chef cooks.
 *
 * A "fail" issue blocks the plate (triggers regeneration). A "warn" is surfaced
 * to a human but does not block.
 */
import { dietAllows } from '@/lib/foods/diet';
import { assessUpperLimit, type MicronutrientKey, type UlAssessment } from '@/lib/nutrition';
import { scaleNutrients, sumNutrients, type FoodNutrients, type FoodRecord } from '@/lib/foods/types';
import type {
  ClientValidationContext,
  Deviation,
  GeneratedPlate,
  PlateValidation,
  ValidationIssue,
  WeeklyValidationReport,
  ClientValidationSummary,
} from './types';

/** The nine micronutrients the engine models; UL is checked for each present. */
const MICRONUTRIENTS: MicronutrientKey[] = [
  'iron',
  'magnesium',
  'vitamin_d',
  'vitamin_b12',
  'omega3_epa_dha',
  'zinc',
  'calcium',
  'folate',
  'potassium',
];

/** Composite-deviation threshold above which a client is flagged an outlier. */
export const OUTLIER_COMPOSITE_THRESHOLD = 0.25;

/** Recompute the authoritative nutrient panel for a plate from the foods table. */
export function recomputePlate(
  plate: GeneratedPlate,
  foodsById: Map<string, FoodRecord>,
): { nutrients: FoodNutrients; missing: string[] } {
  const missing: string[] = [];
  const panels: FoodNutrients[] = [];
  for (const item of plate.items) {
    const food = foodsById.get(item.foodId);
    if (!food) {
      missing.push(item.foodId);
      continue;
    }
    panels.push(scaleNutrients(food.nutrients, item.grams));
  }
  return { nutrients: sumNutrients(panels), missing };
}

function frac(actual: number, target: number): number {
  if (target <= 0) return 0;
  return Math.abs(actual - target) / target;
}

/** Deviation of a plate against the per-meal share of daily targets. */
function scoreDeviation(recomputed: FoodNutrients, ctx: ClientValidationContext): Deviation {
  const n = Math.max(1, ctx.targets.mealsPerDay);
  const kcalMid = (ctx.targets.kcalLow + ctx.targets.kcalHigh) / 2 / n;
  const kcal = frac(recomputed.kcal, kcalMid);
  const protein = frac(recomputed.protein_g, ctx.targets.proteinG / n);
  const fat = frac(recomputed.fat_g, ctx.targets.fatG / n);
  const carb = frac(recomputed.carb_g, ctx.targets.carbG / n);
  const fiber = frac(recomputed.fiber_g, ctx.targets.fiberG / n);
  // Protein-weighted: the per-client protein hit is what the batch model exists
  // to differentiate, so it dominates the composite.
  const composite = 0.4 * protein + 0.2 * kcal + 0.15 * fat + 0.15 * carb + 0.1 * fiber;
  return { kcal, protein, fat, carb, fiber, composite };
}

/**
 * Validate a single plate. Pure — all inputs supplied, no I/O.
 */
export function validatePlate(
  plate: GeneratedPlate,
  ctx: ClientValidationContext,
  foodsById: Map<string, FoodRecord>,
): PlateValidation {
  const issues: ValidationIssue[] = [];
  const { nutrients: recomputed, missing } = recomputePlate(plate, foodsById);

  if (plate.items.length === 0) {
    issues.push({ code: 'empty_plate', severity: 'fail', message: 'Plate has no items.' });
  }
  for (const id of missing) {
    issues.push({
      code: 'unknown_food',
      severity: 'fail',
      message: `Food ${id} is not in the catalogue; its nutrients cannot be verified.`,
      data: { foodId: id },
    });
  }

  // Allergens — deterministic exclusion, no exceptions.
  for (const item of plate.items) {
    const food = foodsById.get(item.foodId);
    if (!food) continue;
    const hits = food.allergens.filter((a) => ctx.allergens.includes(a));
    if (hits.length > 0) {
      issues.push({
        code: 'allergen',
        severity: 'fail',
        message: `${food.name} contains excluded allergen(s): ${hits.join(', ')}.`,
        data: { foodId: item.foodId, allergens: hits },
      });
    }
    if (!dietAllows(food, ctx.dietPattern)) {
      issues.push({
        code: 'diet',
        severity: 'fail',
        message: `${food.name} does not fit a ${ctx.dietPattern} diet.`,
        data: { foodId: item.foodId, diet: ctx.dietPattern },
      });
    }
    // Dislikes are a preference, not a safety rule → warn only.
    if (ctx.dislikes?.some((d) => item.foodId === d || food.name.toLowerCase().includes(d.toLowerCase()))) {
      issues.push({
        code: 'dislike',
        severity: 'warn',
        message: `${food.name} is on the client's dislike list.`,
        data: { foodId: item.foodId },
      });
    }
  }

  // Upper limits — per plate, delegating scope handling to the nutrition engine.
  const ulAssessments: UlAssessment[] = [];
  for (const nutrient of MICRONUTRIENTS) {
    const amount = recomputed.micros[nutrient] ?? 0;
    if (amount <= 0) continue;
    // fromFood: the UL for magnesium/folate excludes food by scope, so these
    // never trip here — which is the whole point of using assessUpperLimit.
    const assessment = assessUpperLimit(nutrient, ctx.bodyStats, { fromFood: amount });
    ulAssessments.push(assessment);
    if (assessment.status === 'exceeds_ul') {
      issues.push({
        code: 'ul_breach',
        severity: 'fail',
        message: `${nutrient} intake ${assessment.comparedIntake} ${assessment.unit} exceeds the UL (${assessment.ulValue} ${assessment.unit}).`,
        data: { nutrient, compared: assessment.comparedIntake, ul: assessment.ulValue },
      });
    }
  }

  // Per-meal protein floor — an absolute minimum, not a share.
  if (recomputed.protein_g < ctx.targets.perMealProteinFloorGrams) {
    issues.push({
      code: 'protein_floor',
      severity: 'fail',
      message: `Plate protein ${recomputed.protein_g.toFixed(1)} g is below the per-meal floor of ${ctx.targets.perMealProteinFloorGrams.toFixed(1)} g.`,
      data: { protein: recomputed.protein_g, floor: ctx.targets.perMealProteinFloorGrams },
    });
  }

  // Energy sanity vs per-meal share.
  const kcalExpected = (ctx.targets.kcalLow + ctx.targets.kcalHigh) / 2 / Math.max(1, ctx.targets.mealsPerDay);
  if (recomputed.kcal < 0.4 * kcalExpected || recomputed.kcal > 2 * kcalExpected) {
    issues.push({
      code: 'kcal_out_of_range',
      severity: 'fail',
      message: `Plate energy ${Math.round(recomputed.kcal)} kcal is far from the ~${Math.round(kcalExpected)} kcal per-meal share.`,
      data: { kcal: recomputed.kcal, expected: kcalExpected },
    });
  }

  const deviation = scoreDeviation(recomputed, ctx);
  if (deviation.composite > OUTLIER_COMPOSITE_THRESHOLD) {
    issues.push({
      code: 'macro_deviation',
      severity: 'warn',
      message: `Composite macro deviation ${(deviation.composite * 100).toFixed(0)}% exceeds the ${(OUTLIER_COMPOSITE_THRESHOLD * 100).toFixed(0)}% outlier threshold.`,
      data: { deviation },
    });
  }

  return {
    clientId: plate.clientId,
    serveDate: plate.serveDate,
    mealSlot: plate.mealSlot,
    recomputed,
    proteinGrams: recomputed.protein_g,
    ulAssessments,
    deviation,
    issues,
    passed: !issues.some((i) => i.severity === 'fail'),
  };
}

/**
 * Validate a whole weekly run. Produces the report written to
 * `weekly_runs.validation_report`.
 */
export function validateWeeklyRun(
  weeklyRunId: string,
  plates: GeneratedPlate[],
  contexts: Map<string, ClientValidationContext>,
  foodsById: Map<string, FoodRecord>,
  opts: { attempt: number; generatedAt: string; escalated?: boolean },
): WeeklyValidationReport {
  const plateResults: PlateValidation[] = [];
  for (const plate of plates) {
    const ctx = contexts.get(plate.clientId);
    if (!ctx) {
      // No context = we cannot verify this client's plate. Treat as a hard fail
      // rather than silently passing an unvalidated plate.
      plateResults.push({
        clientId: plate.clientId,
        serveDate: plate.serveDate,
        mealSlot: plate.mealSlot,
        recomputed: recomputePlate(plate, foodsById).nutrients,
        proteinGrams: 0,
        ulAssessments: [],
        deviation: { kcal: 0, protein: 0, fat: 0, carb: 0, fiber: 0, composite: 0 },
        issues: [
          {
            code: 'unknown_food',
            severity: 'fail',
            message: `No validation context for client ${plate.clientId}; cannot verify plate.`,
          },
        ],
        passed: false,
      });
      continue;
    }
    plateResults.push(validatePlate(plate, ctx, foodsById));
  }

  // Per-client rollup.
  const byClient = new Map<string, PlateValidation[]>();
  for (const p of plateResults) {
    const arr = byClient.get(p.clientId) ?? [];
    arr.push(p);
    byClient.set(p.clientId, arr);
  }
  const clients: ClientValidationSummary[] = [];
  const outliers: string[] = [];
  for (const [clientId, ps] of byClient) {
    const meanComposite = ps.reduce((s, p) => s + p.deviation.composite, 0) / ps.length;
    const failCount = ps.reduce((s, p) => s + p.issues.filter((i) => i.severity === 'fail').length, 0);
    const warnCount = ps.reduce((s, p) => s + p.issues.filter((i) => i.severity === 'warn').length, 0);
    const isOutlier = meanComposite > OUTLIER_COMPOSITE_THRESHOLD;
    if (isOutlier) outliers.push(clientId);
    clients.push({
      clientId,
      plateCount: ps.length,
      meanComposite,
      failCount,
      warnCount,
      isOutlier,
      passed: failCount === 0,
    });
  }

  const failed = plateResults.filter((p) => !p.passed).length;
  const warnings = plateResults.reduce((s, p) => s + p.issues.filter((i) => i.severity === 'warn').length, 0);

  return {
    weeklyRunId,
    generatedAt: opts.generatedAt,
    attempt: opts.attempt,
    plates: plateResults,
    clients,
    outliers,
    totals: {
      plates: plateResults.length,
      passed: plateResults.length - failed,
      failed,
      warnings,
    },
    passed: failed === 0,
    escalated: opts.escalated ?? false,
  };
}

/**
 * Client profile -> planning request.
 *
 * Runs the nutrition engine on one person's stats, goal, wearable activity and
 * confirmed lab markers, and packages the result two ways: numeric targets the
 * validator enforces, and short plain-language guidance the model can cook to.
 * The guidance steers food choice only. It never loosens a validation rule.
 */
import {
  computeTargets,
  type BodyStats,
  type ComputeTargetsResult,
  type DietPattern,
  type Goal,
  type LabMarker,
  type WearableActivity,
} from '@/lib/nutrition';
import type { Allergen } from '@/lib/foods/types';
import type { ClientPlanRequest, ClientValidationContext, MealSlot } from './types';

export interface ClientProfile {
  id: string;
  bodyStats: BodyStats;
  goal: Goal;
  activity: WearableActivity;
  labs?: LabMarker[];
  dietPattern?: DietPattern;
  allergens?: Allergen[];
  dislikes?: string[];
  /** Flavours or cuisines the client enjoys. Free text, passed to the model. */
  tastes?: string[];
  serveDates: string[];
  slots: MealSlot[];
}

export interface PreparedClient {
  request: ClientPlanRequest;
  context: ClientValidationContext;
  targets: ComputeTargetsResult;
}

/** Meals eaten per day, delivered or not. Targets are split across all of them. */
const MEALS_PER_DAY = 3;

export function prepareClient(p: ClientProfile): PreparedClient {
  const targets = computeTargets({
    bodyStats: p.bodyStats,
    goal: p.goal,
    activity: p.activity,
    labs: p.labs,
    dietPattern: p.dietPattern,
    mealsPerDay: MEALS_PER_DAY,
  });
  const { energy, macros, labs } = targets;
  const clientTargets = {
    kcalLow: energy.targetLowKcal,
    kcalHigh: energy.targetHighKcal,
    proteinG: macros.protein.gramsPerDay,
    fatG: macros.fat.gramsPerDay,
    carbG: macros.carbohydrate.gramsPerDay,
    fiberG: macros.fiber.gramsPerDay,
    perMealProteinFloorGrams: macros.protein.perMealFloorGrams,
    mealsPerDay: MEALS_PER_DAY,
  };
  const allergens = p.allergens ?? [];
  const dislikes = p.dislikes ?? [];
  const guidance = [
    ...(p.dietPattern && p.dietPattern !== 'omnivore' ? [`Diet: ${p.dietPattern}.`] : []),
    ...labs.adjustments.map((a) => a.message),
    ...(p.tastes?.length ? [`Enjoys: ${p.tastes.join(', ')}.`] : []),
  ];
  return {
    targets,
    context: { clientId: p.id, bodyStats: p.bodyStats, allergens, dislikes, dietPattern: p.dietPattern, targets: clientTargets },
    request: {
      clientId: p.id,
      targets: clientTargets,
      allergens,
      dislikes,
      dietPattern: p.dietPattern,
      bodyStats: p.bodyStats,
      serveDates: p.serveDates,
      slots: p.slots,
      guidance,
    },
  };
}

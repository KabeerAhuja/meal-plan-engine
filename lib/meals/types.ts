/**
 * Meal engine types. The engine has two halves that must stay decoupled:
 *
 *   1. A `MealGenerator` that only ever chooses FOODS and GRAMS (the AI pipeline
 *      in production; a deterministic fake in tests / MEALS_MODE=fake).
 *   2. A deterministic VALIDATION layer that recomputes every nutrient from the
 *      foods table and hard-fails UL breaches, allergen violations, and
 *      protein-floor misses.
 *
 * A model-supplied nutrient number is NEVER trusted — `GeneratedPlate` may carry
 * `modelNutrients` but validation ignores them (kept only for the audit report).
 *
 * A key modelling decision: Baseline delivers SOME meals (lunch, optionally
 * dinner), not a client's whole day. So validation is PER PLATE against a
 * per-meal share of the daily target, plus the absolute per-meal protein floor.
 * A single plate breaching a daily UL is unambiguously wrong, so the UL check is
 * per-plate too.
 */
import type { BodyStats, DietPattern, UlAssessment } from '@/lib/nutrition';
import type { Allergen, FoodNutrients, FoodRecord } from '@/lib/foods/types';

export type PlanItemRole = 'protein' | 'base' | 'vegetable' | 'topper' | 'sauce';
export type MealSlot = 'lunch' | 'dinner';

/** One component of a plate: a food and how many grams of it. */
export interface GeneratedItem {
  foodId: string;
  grams: number;
  role: PlanItemRole;
}

/** A plate as returned by a generator. `modelNutrients` is audit-only. */
export interface GeneratedPlate {
  clientId: string;
  serveDate: string; // YYYY-MM-DD
  mealSlot: MealSlot;
  items: GeneratedItem[];
  recipeName?: string;
  recipeSteps?: string[];
  /** Whatever nutrient numbers the model reported. IGNORED by validation. */
  modelNutrients?: Record<string, number>;
}

/** A client's daily targets plus the two things per-meal validation needs. */
export interface ClientTargets {
  kcalLow: number;
  kcalHigh: number;
  proteinG: number;
  fatG: number;
  carbG: number;
  fiberG: number;
  /** Absolute hard minimum protein per delivered meal, grams (~0.3 g/kg). */
  perMealProteinFloorGrams: number;
  /** How many meals/day Baseline delivers this client (1 lunch, 2 lunch+dinner). */
  mealsPerDay: number;
}

/** Everything the validator needs about one client. */
export interface ClientValidationContext {
  clientId: string;
  bodyStats: BodyStats;
  allergens: Allergen[];
  dislikes?: string[];
  dietPattern?: DietPattern;
  targets: ClientTargets;
}

/** What the generator is asked to plan for one client for the week. */
export interface ClientPlanRequest {
  clientId: string;
  targets: ClientTargets;
  allergens: Allergen[];
  dislikes: string[];
  dietPattern?: DietPattern;
  bodyStats: BodyStats;
  /** ISO dates the client is served this week. */
  serveDates: string[];
  /** Which slots per serve date (lunch, or lunch+dinner). */
  slots: MealSlot[];
  /** Plain-language steers from the lab rules and goal, for the model only. */
  guidance?: string[];
}

/** The whole week's generation request. */
export interface WeeklyPlanRequest {
  weeklyRunId: string;
  weekStart: string;
  /** The week's batch selections — the generator must build from these. */
  proteinFoodIds: string[];
  baseFoodIds: string[];
  clients: ClientPlanRequest[];
}

export type IssueSeverity = 'fail' | 'warn';

export type IssueCode =
  | 'unknown_food'
  | 'empty_plate'
  | 'allergen'
  | 'diet'
  | 'ul_breach'
  | 'protein_floor'
  | 'kcal_out_of_range'
  | 'macro_deviation'
  | 'dislike';

export interface ValidationIssue {
  code: IssueCode;
  severity: IssueSeverity;
  message: string;
  data?: Record<string, unknown>;
}

/** Per-meal deviation from the per-meal target share, as fractions (0 = perfect). */
export interface Deviation {
  kcal: number;
  protein: number;
  fat: number;
  carb: number;
  fiber: number;
  /** Weighted composite; protein-heavy since it is the differentiator. */
  composite: number;
}

export interface PlateValidation {
  clientId: string;
  serveDate: string;
  mealSlot: MealSlot;
  /** Authoritative nutrients, recomputed from the foods table. */
  recomputed: FoodNutrients;
  proteinGrams: number;
  ulAssessments: UlAssessment[];
  deviation: Deviation;
  issues: ValidationIssue[];
  /** True when there are no `fail`-severity issues. */
  passed: boolean;
}

export interface ClientValidationSummary {
  clientId: string;
  plateCount: number;
  /** Mean composite deviation across the client's plates. */
  meanComposite: number;
  failCount: number;
  warnCount: number;
  isOutlier: boolean;
  passed: boolean;
}

export interface WeeklyValidationReport {
  weeklyRunId: string;
  generatedAt: string;
  attempt: number;
  plates: PlateValidation[];
  clients: ClientValidationSummary[];
  /** Client ids flagged for a human to review before the chef cooks. */
  outliers: string[];
  totals: { plates: number; passed: number; failed: number; warnings: number };
  /** True only when every plate passed. */
  passed: boolean;
  /** True when we exhausted regeneration attempts and a human must intervene. */
  escalated: boolean;
}

/** The generator interface. LLM = generator.llm.ts; fake = deterministic. */
export interface MealGenerator {
  generate(
    request: WeeklyPlanRequest,
    foodsById: Map<string, FoodRecord>,
    /** The previous attempt's failed report, so a model can fix what was wrong. */
    previous?: WeeklyValidationReport,
  ): Promise<GeneratedPlate[]>;
}

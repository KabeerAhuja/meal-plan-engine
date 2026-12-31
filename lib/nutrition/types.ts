/**
 * Nutrient target engine — shared types.
 *
 * Design rules for this whole module:
 *  1. Pure functions. No I/O, no clock reads, no randomness. Everything the
 *     engine needs arrives as an argument.
 *  2. Every computed value carries a `Derivation`: the equation applied, the
 *     inputs used, and the citation. The app shows its work; an auditor can
 *     re-derive any number by hand from the derivation alone.
 *  3. Nothing here silently invents a rule. If the evidence does not support a
 *     dietary action, the engine emits a referral note instead of a number.
 */

// Type-only imports of the goal-framework / safety / claims layer, so the
// engine result can carry them. These are erased at compile time — no runtime
// dependency cycle (those modules import types from here, and nothing more).
import type { GoalFramework, GoalDelta } from './goal-frameworks';
import type { GateResult } from './safety-gates';
import type { MicroClaim } from './claims';

// ---------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------

export interface Citation {
  /** Publishing body, e.g. "NASEM". */
  source: string;
  /** Full reference string. */
  reference: string;
  url?: string;
}

/**
 * The audit record attached to every computed value.
 * `equation` is written so a human with a calculator can reproduce `inputs` -> result.
 */
export interface Derivation {
  /** What was computed, in one phrase. */
  what: string;
  /** Literal equation or rule applied, with coefficients. */
  equation: string;
  /** Every input that entered the equation, with units in the key name. */
  inputs: Record<string, number | string | boolean | null>;
  /** Result, for round-trip checking. */
  result: number | string;
  citations: Citation[];
  /** Caveats, assumptions, and anything a reviewer should know. */
  notes?: string[];
}

export interface Derived<T> {
  value: T;
  derivation: Derivation;
}

// ---------------------------------------------------------------------------
// Client inputs
// ---------------------------------------------------------------------------

/**
 * Biological sex, used only because the DRI/EER equations are sex-stratified —
 * NASEM fitted separate coefficient sets for males and females and there is no
 * validated equation for any other category. For transgender clients, the
 * clinically usual approach is to use the sex matching the client's current
 * predominant hormonal milieu and to converge via `reconcileWeeklyEnergy()`,
 * which measures the individual rather than the population.
 */
export type Sex = 'male' | 'female';

export type PregnancyStatus = 'none' | 'pregnant' | 'lactating';

export interface BodyStats {
  sex: Sex;
  ageYears: number;
  heightCm: number;
  weightKg: number;
  /**
   * Pregnancy and lactation have their own EER equations stratified by
   * pre-pregnancy BMI and gestational week. This engine deliberately does NOT
   * implement them: getting them wrong is harmful, and the input data
   * (gestational week, pre-pregnancy weight) is not part of this product's
   * intake. Anything other than 'none' is refused with a referral.
   */
  pregnancyStatus?: PregnancyStatus;
}

export type DietPattern = 'omnivore' | 'pescatarian' | 'vegetarian' | 'vegan';

/**
 * A structured yes/no/not-sure answer from onboarding. `not_sure` and an absent
 * answer are treated the same as the risk-averse default — code can read a
 * checkbox, never free text, and every gate that consumes one fails closed.
 */
export type ScreenAnswer = 'yes' | 'no' | 'not_sure';

/**
 * Structured health answers that gate specific recommendations. Client inputs,
 * so they live here with BodyStats and Goal. Consumed by safety-gates.ts (the
 * potassium gate, the ferritin overload threshold) and micros.ts (the iron
 * target). Only an explicit answer changes behaviour; unanswered fails safe.
 */
export interface ClientHealthAnswers {
  /**
   * The renal / RAAS-medication screen: reduced kidney function, or a
   * blood-pressure medicine ending -pril or -sartan, or spironolactone. Only an
   * explicit 'no' opens the potassium gate.
   */
  readonly renalOrRaasMedication?: ScreenAnswer;
  /**
   * Whether the client menstruates. Only an explicit 'no' opts a female of
   * menstruating age OUT of the menstruating defaults (18 mg iron target, and the
   * lower 150 µg/L ferritin overload threshold); 'yes'/'not_sure'/absent keep
   * those defaults, which are the risk-averse choice.
   */
  readonly menstruates?: ScreenAnswer;
}

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

/**
 * Discriminated union. `rateKgPerWeek` is always signed in the direction of the
 * intended change (negative = loss) so the reconciliation math never has to
 * guess sign from the goal kind.
 */
export type Goal =
  | { kind: 'fat_loss'; targetRateKgPerWeek?: number }
  | { kind: 'maintenance' }
  | { kind: 'muscle_gain'; targetRateKgPerWeek?: number }
  | { kind: 'body_recomposition' }
  | { kind: 'endurance_performance' }
  | { kind: 'general_health' };

export type GoalKind = Goal['kind'];

// ---------------------------------------------------------------------------
// Wearable activity
// ---------------------------------------------------------------------------

export type WorkoutIntensity = 'light' | 'moderate' | 'vigorous';

export interface WorkoutSummary {
  minutesPerWeek: number;
  intensity: WorkoutIntensity;
  /**
   * True when the sessions are walking/running/hiking, i.e. they also produce
   * steps. Used to avoid double-counting the same movement in both the step
   * term and the workout term of the PAL estimate.
   */
  mostlyAmbulatory: boolean;
}

/**
 * Wearable-derived activity.
 *
 * !!! DO NOT ADD AN `activeCalories` / `activeEnergyBurned` / `totalCalories`
 * !!! FIELD TO THIS INTERFACE, AND DO NOT WIRE ONE IN DOWNSTREAM.
 *
 * Consumer wearables' active-energy figures carry roughly 27–93% error against
 * doubly-labelled water and indirect calorimetry, with device-specific and
 * activity-specific bias; they are not calibrated to any individual. Feeding
 * them into an energy target propagates that error straight onto the plate.
 * Steps and workout minutes are *behaviour counts* — they are what wearables
 * measure comparatively well — so they are used only to *select a PAL
 * category*, i.e. one of four coarse buckets, which is a decision robust to a
 * large fraction of counting error.
 *
 * The `never` field below makes wiring one in a compile error rather than a
 * silent regression.
 */
export interface WearableActivity {
  /** Mean daily step count over the observation window (>= 7 days preferred). */
  avgDailySteps: number;
  /** Number of days the average is computed over; low values reduce confidence. */
  observationDays?: number;
  workouts?: WorkoutSummary;
  /** @deprecated NEVER USE. See interface docblock. Typed `never` on purpose. */
  activeCalories?: never;
  /** @deprecated NEVER USE. See interface docblock. Typed `never` on purpose. */
  activeEnergyBurnedKcal?: never;
  /** @deprecated NEVER USE. See interface docblock. Typed `never` on purpose. */
  totalCaloriesBurned?: never;
}

/** NASEM 2023 physical activity level categories. */
export type PalCategory = 'inactive' | 'low_active' | 'active' | 'very_active';

/** ACSM/Academy training-load bands used for carbohydrate prescription. */
export type TrainingLoad = 'light' | 'moderate' | 'high' | 'very_high';

// ---------------------------------------------------------------------------
// Labs
// ---------------------------------------------------------------------------

export type LabFlag = 'low' | 'normal' | 'high' | 'critical';

/**
 * A lab result. `confirmed` means a clinician or the lab itself has released
 * the result and the client has confirmed it belongs to them; the engine
 * ignores unconfirmed markers rather than acting on unverified data.
 */
interface LabBase {
  confirmed: boolean;
  collectedOn?: string; // ISO date, informational only
  /** The lab's own reference-range flag, passed through untouched. */
  labFlag?: LabFlag;
}

export type LabMarker =
  | (LabBase & { marker: 'hba1c'; value: number; unit: 'percent' | 'mmol_per_mol' })
  | (LabBase & { marker: 'ldl_c'; value: number; unit: 'mg_per_dL' | 'mmol_per_L' })
  | (LabBase & { marker: 'triglycerides'; value: number; unit: 'mg_per_dL' | 'mmol_per_L' })
  | (LabBase & { marker: 'ferritin'; value: number; unit: 'ng_per_mL' | 'ug_per_L' })
  | (LabBase & { marker: 'hs_crp'; value: number; unit: 'mg_per_L' })
  | (LabBase & { marker: 'vitamin_b12'; value: number; unit: 'pg_per_mL' | 'pmol_per_L' })
  /**
   * Everything else. There is no dietary rule for these in this engine — by
   * design. They are passed through with the lab's own flag and a referral.
   */
  | (LabBase & { marker: 'other'; name: string; value: number; unit: string });

export type LabMarkerKind = LabMarker['marker'];

// ---------------------------------------------------------------------------
// Micronutrients
// ---------------------------------------------------------------------------

export type MicronutrientKey =
  | 'iron'
  | 'magnesium'
  | 'vitamin_d'
  | 'vitamin_b12'
  | 'omega3_epa_dha'
  | 'zinc'
  | 'calcium'
  | 'folate'
  | 'potassium';

/**
 * WHICH INTAKE THE UL IS COMPARED AGAINST. Getting this wrong is the single
 * most common source of false "you are over the safe limit" alarms:
 *
 *  - 'total'            — UL applies to intake from all sources combined.
 *  - 'supplemental_only'— UL applies ONLY to supplements/medications, never to
 *                         the nutrient as it occurs in food (magnesium).
 *  - 'synthetic_only'   — UL applies ONLY to the synthetic form from fortified
 *                         foods and supplements, never to the naturally
 *                         occurring food form (folate/folic acid).
 */
export type UlScope = 'total' | 'supplemental_only' | 'synthetic_only';

export type DriBasis = 'RDA' | 'AI' | 'expert_guidance_no_DRI';

export interface DriRow {
  nutrient: MicronutrientKey;
  sex: Sex | 'any';
  /** Inclusive lower bound, years. */
  minAgeYears: number;
  /** Exclusive upper bound, years. Use Infinity for the open-ended band. */
  maxAgeYears: number;
  value: number;
  unit: string;
  basis: DriBasis;
  /** null when no UL has been established (e.g. B12, potassium). */
  ulValue: number | null;
  /** null iff `ulValue` is null. */
  ulAppliesTo: UlScope | null;
  /** Source citation for THIS row's numbers. */
  citation: string;
  notes?: string[];
}

export interface MicronutrientTarget {
  nutrient: MicronutrientKey;
  targetValue: number;
  unit: string;
  basis: DriBasis;
  ulValue: number | null;
  ulAppliesTo: UlScope | null;
  derivation: Derivation;
}

/** Intake split by source, so UL scope can be applied honestly. */
export interface NutrientIntakeSplit {
  /** Naturally occurring, from unfortified food. */
  fromFood?: number;
  /** Dietary supplements and medications (e.g. Mg citrate, antacids). */
  fromSupplements?: number;
  /** Synthetic folic acid added to fortified foods. Only meaningful for folate. */
  fromFortification?: number;
}

export interface UlAssessment {
  nutrient: MicronutrientKey;
  unit: string;
  /** The intake actually compared against the UL, per `ulAppliesTo`. */
  comparedIntake: number;
  ulValue: number | null;
  ulAppliesTo: UlScope | null;
  status: 'no_ul_established' | 'within_ul' | 'exceeds_ul';
  derivation: Derivation;
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

export interface EnergyTarget {
  /** NASEM EER point estimate for weight maintenance, kcal/day. */
  maintenanceKcal: number;
  /** Goal-adjusted point estimate, kcal/day. */
  targetKcal: number;
  /** Lower bound of the reported interval, kcal/day. */
  targetLowKcal: number;
  /** Upper bound of the reported interval, kcal/day. */
  targetHighKcal: number;
  /** NASEM standard error of the predicted value for this life stage/sex. */
  sepvKcal: number;
  palCategory: PalCategory;
  estimatedPal: number;
  derivations: Derivation[];
}

export interface ProteinTarget {
  gramsPerKgPerDay: number;
  gramsPerDay: number;
  /** Lower/upper of the cited g/kg band, in grams/day. */
  rangeGramsPerDay: [number, number];
  /** Per-meal floor in g/kg — the number that actually differentiates clients. */
  perMealFloorGramsPerKg: number;
  perMealFloorGrams: number;
  /** Body weight the g/kg figures were applied to (may be adjusted body weight). */
  referenceWeightKg: number;
  derivation: Derivation;
}

export interface FatTarget {
  gramsPerDay: number;
  floorGramsPerDay: number;
  percentOfEnergy: number;
  /** Present only when a lab adjustment caps saturated fat. */
  saturatedFatCapGramsPerDay?: number;
  derivation: Derivation;
}

export interface CarbTarget {
  gramsPerDay: number;
  gramsPerKgPerDay: number;
  /** ACSM/Academy band for the client's training load, g/kg/day. */
  trainingLoadBandGramsPerKg: [number, number];
  trainingLoad: TrainingLoad;
  /** True when the energy remainder fell below the band for this training load. */
  belowTrainingLoadBand: boolean;
  derivation: Derivation;
}

export interface FiberTarget {
  gramsPerDay: number;
  /** Present only when a lab adjustment raises soluble fiber specifically. */
  solubleFiberGramsPerDay?: number;
  derivation: Derivation;
}

export interface MacroTargets {
  protein: ProteinTarget;
  fat: FatTarget;
  carbohydrate: CarbTarget;
  fiber: FiberTarget;
  /** protein*4 + fat*9 + carb*4, for reconciliation against the energy target. */
  macroKcal: number;
  energyReconciliationDeltaKcal: number;
}

// ---------------------------------------------------------------------------
// Lab adjustments
// ---------------------------------------------------------------------------

export type LabAdjustmentKind =
  | 'raise_fiber'
  | 'prefer_low_gi_bases'
  | 'raise_soluble_fiber'
  | 'shift_fat_quality'
  | 'cap_saturated_fat'
  | 'raise_iron'
  | 'iron_absorption_pairing'
  | 'raise_b12'
  | 'refer_to_physician'
  | 'no_dietary_rule';

export interface LabAdjustment {
  kind: LabAdjustmentKind;
  marker: LabMarkerKind;
  /** Human-readable instruction for the meal planner. */
  message: string;
  /** Machine-readable payload, e.g. { fiberGramsPerDay: 35 }. */
  effect?: Record<string, number | string | boolean>;
  derivation: Derivation;
}

export interface LabReferral {
  marker: LabMarkerKind;
  markerName: string;
  labFlag: LabFlag | 'unflagged';
  reason: string;
}

export interface LabAdjustmentResult {
  adjustments: LabAdjustment[];
  referrals: LabReferral[];
  /** Markers dropped because `confirmed` was false. */
  ignoredUnconfirmed: LabMarkerKind[];
}

// ---------------------------------------------------------------------------
// Weekly reconciliation
// ---------------------------------------------------------------------------

export interface WeightMeasurement {
  /** ISO date, YYYY-MM-DD. Multiple readings on one date are averaged. */
  date: string;
  weightKg: number;
}

export interface ReconcileOptions {
  /** Rolling-average window, days. */
  windowDays: number;
  /** Minimum span of data before any adjustment is made. */
  minSpanDays: number;
  /** Hard cap on the size of a single weekly adjustment, kcal/day. */
  maxAdjustmentKcalPerDay: number;
  /** Additional cap as a fraction of the current target. */
  maxAdjustmentFraction: number;
  /** Rate differences smaller than this are treated as noise. */
  toleranceKgPerWeek: number;
  /** Energy equivalent of one kg of body mass change, kcal. */
  energyPerKgKcal: number;
  /** Damping applied when the trend is not statistically distinguishable. */
  noiseDampingFactor: number;
  /** Absolute floor on the adjusted target, kcal/day. */
  minEnergyKcal?: number;
}

export type ReconcileStatus =
  | 'insufficient_data'
  | 'on_track'
  | 'adjusted'
  | 'adjusted_within_noise'
  | 'adjusted_and_bounded'
  | 'adjusted_and_floored';

export interface ReconcileResult {
  status: ReconcileStatus;
  previousEnergyTargetKcal: number;
  adjustedEnergyTargetKcal: number;
  deltaKcalPerDay: number;
  observedTrendKgPerWeek: number | null;
  expectedTrendKgPerWeek: number;
  /** Standard error of the fitted slope, kg/week. */
  trendStdErrKgPerWeek: number | null;
  smoothedSeries: { dayOffset: number; rollingMeanKg: number }[];
  spanDays: number;
  measurementCount: number;
  /** Flags a loss/gain rate fast enough to warrant a human look. */
  safetyFlags: string[];
  derivations: Derivation[];
}

// ---------------------------------------------------------------------------
// Engine entry point
// ---------------------------------------------------------------------------

export interface ComputeTargetsInput {
  bodyStats: BodyStats;
  goal: Goal;
  activity: WearableActivity;
  labs?: LabMarker[];
  dietPattern?: DietPattern;
  /** Meals per day the client is served; drives the per-meal protein floor. */
  mealsPerDay?: number;
  /**
   * Computed micronutrient composition of the plan, per day, per nutrient. Drives
   * `composition` micronutrient claims. Absent until a per-day plan total is
   * computed (no such total exists yet); when absent, NO composition claim is
   * emitted — never a placeholder.
   */
  planComposition?: Partial<Record<MicronutrientKey, number>>;
  /** Structured onboarding health answers; drives the potassium safety gate (fail-closed when absent). */
  clientAnswers?: ClientHealthAnswers;
}

/**
 * The client's MAINTENANCE baseline — what every goal diffs against. Computed
 * from a maintenance-energy pass (NOT the goal-adjusted figure: carbohydrate is
 * the energy remainder). Feeds the delta-copy base* tokens and the page's "vs
 * maintenance" column, so no nutrition math happens in TSX.
 */
export interface MaintenanceBaseline {
  energyKcal: number;
  proteinG: number;
  carbG: number;
  fatG: number;
  fiberG: number;
}

export interface ComputeTargetsResult {
  energy: EnergyTarget;
  macros: MacroTargets;
  micronutrients: MicronutrientTarget[];
  labs: LabAdjustmentResult;
  warnings: string[];
  /** The maintenance baseline the goal diffs against (for the "vs maintenance" view). */
  maintenance: MaintenanceBaseline;
  derivations: Derivation[];
  /** The goal's framework (headline, deltas, notDoing) — rendered on the plan page. */
  framework: GoalFramework;
  /** Framework deltas that survived the safety gates (block_delta gates remove by axis). RAW templates, for auditing. */
  activeDeltas: GoalDelta[];
  /**
   * `activeDeltas` with `change`/`why` already resolved against this client's
   * numbers (a maintenance pass fills the base* tokens, the goal pass the rest).
   * The page renders THIS and resolves nothing itself — no nutrition math in TSX.
   */
  resolvedDeltas: GoalDelta[];
  /** Descriptive micronutrient claims from labs / composition / diet pattern. */
  claims: MicroClaim[];
  /** Safety-gate results; each also joins `derivations`. */
  gates: GateResult[];
}

/** Thrown for inputs the engine refuses to guess at. */
export class UnsupportedClientError extends Error {
  readonly reason: string;
  readonly referral: string;
  constructor(reason: string, referral: string) {
    super(`${reason} — ${referral}`);
    this.name = 'UnsupportedClientError';
    this.reason = reason;
    this.referral = referral;
  }
}

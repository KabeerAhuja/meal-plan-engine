/**
 * Goal frameworks — every goal expressed as DELTAS FROM MAINTENANCE.
 *
 * Maintenance is the baseline and carries ZERO deltas by construction; it is the
 * thing the other goals diff against, so giving it a delta would break the whole
 * model. Every other goal is a set of `GoalDelta`s, each with its own reason
 * (`why`), evidence key, and optional machine-readable `effect`. This generalises
 * the goal-keyed `PROTEIN_BANDS` table in macros.ts to every goal-driven
 * decision and makes the reasoning renderable.
 *
 * NON-NEGOTIABLE: a delta may change energy, macros, timing, quality, or the
 * portioning basis. It may NEVER, on its own, trigger a micronutrient claim —
 * that is why `DeltaAxis` has no micronutrient axis and why `ClaimTrigger`
 * (claims.ts) has no `goal` variant.
 *
 * WORDING. Every client-specific figure is a `{{token}}`, resolved at render time
 * by `resolveDeltaCopy()` against that client's own targets. Do not soften,
 * shorten, or upgrade the wording around the tokens.
 * `notDoing` copy, headlines/notes, and evidence references are genuinely
 * client-independent and stay literal. Spelling is "fiber" and client-facing
 * energy units are "cal".
 *
 * body_recomposition is COMPOSED from the other two frameworks: it reuses fat_loss's fiber and food-quality deltas and
 * muscle_gain's meal-timing delta verbatim, at a smaller energy delta. Its
 * energy and protein deltas are its own (it runs a higher g/kg than either
 * single goal, so muscle_gain's protein wording would be false here), and it
 * inherits the DIETFITS and carb-hypertrophy nulls from its two parents. It
 * introduces no new evidence key. Because the reused deltas are tokenised, they
 * resolve to body_recomposition's own numbers, not muscle_gain's.
 *
 * ===========================================================================
 * COPY TEMPLATE CONTRACT — the full token set, which the page renders against.
 * `resolveDeltaCopy(delta, ctx)` substitutes `{{token}}` -> `ctx.token`. This
 * layer stays a pure table: it substitutes, it never computes. The wiring layer
 * builds a `DeltaCopyContext` from a client's `ComputeTargetsResult`.
 *
 *   {{baseCal}}              maintenance energy, cal          energy.maintenanceKcal
 *   {{targetCal}}            goal-adjusted energy, cal        energy.targetKcal
 *   {{energyDeltaPct}}       |target-base| / base, %          derived from energy
 *   {{lossRatePctBwPerWeek}} projected loss rate, % BW/week   derived (fat_loss)
 *   {{baseProtein}}          maintenance protein, g           maintenance-pass protein
 *   {{targetProtein}}        goal protein, g                  macros.protein.gramsPerDay
 *   {{proteinGPerKg}}        protein target, g/kg             macros.protein.gramsPerKgPerDay
 *   {{targetFiber}}          fiber target, g/day              macros.fiber.gramsPerDay
 *   {{perMealProteinFloorG}} per-meal protein floor, g        macros.protein.perMealFloorGrams
 *   {{baseCarb}}             maintenance carbohydrate, g      maintenance-pass carbohydrate
 *   {{targetCarb}}           goal carbohydrate, g             macros.carbohydrate.gramsPerDay
 *   {{carbGPerKg}}           carbohydrate target, g/kg        macros.carbohydrate.gramsPerKgPerDay
 *   {{carbBandLow}}          ACSM carb band low, g/kg         macros.carbohydrate.trainingLoadBandGramsPerKg[0]
 *   {{carbBandHigh}}         ACSM carb band high, g/kg        macros.carbohydrate.trainingLoadBandGramsPerKg[1]
 *   {{eaKcalPerKgFfm}}       energy availability, cal/kg FFM  derived (endurance)
 *
 * base* tokens are MAINTENANCE values. ComputeTargetsResult exposes maintenance
 * energy but not maintenance macros, so the wiring layer derives baseProtein and
 * baseCarb from the maintenance pass. Format (thousands separators, decimal
 * places like "2.0") is decided when the ctx is built — pass a string when the
 * literal rendering matters, since String(2.0) is "2".
 * ===========================================================================
 */

import type { GoalKind } from './types';
import type { EvidenceKey } from './evidence';

export type DeltaAxis =
  | 'energy'
  | 'protein'
  | 'carbohydrate'
  | 'fat'
  | 'fiber'
  | 'meal_timing'
  | 'food_quality'
  | 'portioning_basis';

/**
 * Safety-gate identifiers.
 *
 * Defined here rather than in safety-gates.ts to prevent a circular import:
 * safety-gates.ts imports both `SafetyGateKey` and `DeltaAxis` from this file, and
 * this file imports nothing from it.
 */
export type SafetyGateKey =
  | 'potassium_renal'
  | 'energy_availability'
  | 'iron_overload'
  | 'abnormal_referral_only';

export interface GoalDelta {
  readonly axis: DeltaAxis;
  /** Imperative, for the meal planner. A template; resolve with resolveDeltaCopy. */
  readonly change: string;
  /** Client-facing "why is mine different?". A template; resolve with resolveDeltaCopy. */
  readonly why: string;
  readonly evidence: EvidenceKey;
  /** Machine-readable, so the planner acts on data not prose. */
  readonly effect?: Readonly<Record<string, number | string | boolean>>;
}

export interface NotDoingItem {
  /** Something clients believe that the evidence does not support. Literal copy. */
  readonly claim: string;
  readonly why: string;
  readonly evidence: EvidenceKey;
}

export interface GoalFramework {
  readonly goal: GoalKind;
  /** One sentence. What this goal actually optimises for. Literal copy. */
  readonly headline: string;
  /**
   * The section-2 framing line ("Most of this plan is the same as a maintenance
   * plan…"). Carried on the framework so nutrition copy stays out of
   * components. Absent for maintenance and body_recomposition.
   */
  readonly note?: string;
  readonly deltas: readonly GoalDelta[];
  readonly notDoing: readonly NotDoingItem[];
  /**
   * Gates DECLARED by this framework — i.e. block-a-delta gates whose scope is a
   * delta this goal carries. Only the potassium delta needs one (potassium_renal),
   * and that delta is omitted for now, so every framework's
   * list is currently empty.
   *
   * Energy availability is deliberately NOT here: it is a risk of the client's
   * intake and training, not of a goal, and it is evaluated for EVERY client in
   * safety-gates.ts. Fat loss is the goal that can actually push EA below 30 (a
   * deficit on a high-training-load client); endurance's delta RAISES intake and
   * cannot. A gate declared only on the goal that can't trigger it would read as
   * covered while doing nothing. Referral gates (iron_overload,
   * abnormal_referral_only) are likewise lab-driven, not framework-declared.
   */
  readonly safetyGates: readonly SafetyGateKey[];
}

// ---------------------------------------------------------------------------
// Copy resolution
// ---------------------------------------------------------------------------

/**
 * The values a delta's `change`/`why` templates are resolved against. Every key
 * is a token documented in the COPY TEMPLATE CONTRACT above. Values may be
 * numbers or pre-formatted strings (use a string when "2,401" or "2.0" must
 * render exactly).
 */
export interface DeltaCopyContext {
  readonly baseCal: number | string;
  readonly targetCal: number | string;
  readonly energyDeltaPct: number | string;
  readonly lossRatePctBwPerWeek: number | string;
  readonly baseProtein: number | string;
  readonly targetProtein: number | string;
  readonly proteinGPerKg: number | string;
  readonly targetFiber: number | string;
  readonly perMealProteinFloorG: number | string;
  readonly baseCarb: number | string;
  readonly targetCarb: number | string;
  readonly carbGPerKg: number | string;
  readonly carbBandLow: number | string;
  readonly carbBandHigh: number | string;
  readonly eaKcalPerKgFfm: number | string;
}

const TOKEN_RE = /\{\{(\w+)\}\}/g;

/** Substitute `{{token}}` occurrences; leave unknown tokens intact so typos surface. */
function fillTemplate(template: string, ctx: DeltaCopyContext): string {
  const bag = ctx as unknown as Record<string, number | string | undefined>;
  return template.replace(TOKEN_RE, (match, token: string) => {
    const value = bag[token];
    return value === undefined ? match : String(value);
  });
}

/**
 * Resolve a delta's template copy for a specific client. `notDoing`, headlines,
 * and evidence references are client-independent and are NOT passed through this.
 */
export function resolveDeltaCopy(
  delta: GoalDelta,
  ctx: DeltaCopyContext,
): { change: string; why: string } {
  return {
    change: fillTemplate(delta.change, ctx),
    why: fillTemplate(delta.why, ctx),
  };
}

// ---------------------------------------------------------------------------
// Shared deltas — defined once so body_recomposition literally REUSES them,
// making "recomposition is a scheduling of the other two" true in the data.
// Their tokens resolve to whichever goal's ctx they are rendered against.
// ---------------------------------------------------------------------------

const FAT_LOSS_FIBER: GoalDelta = {
  axis: 'fiber',
  change: 'Held at {{targetFiber}} g even though calories dropped',
  why: "Same grams, fewer calories, so every meal is denser in the thing that actually makes you feel full. This is the change you'll physically notice most.",
  evidence: 'fiber_mortality_reynolds_2019',
};

const FAT_LOSS_FOOD_QUALITY: GoalDelta = {
  axis: 'food_quality',
  change: 'Minimally processed bases throughout',
  why: 'When people ate the same calories on offer in ultra-processed form, they ate about 500 more calories a day without reporting feeling any fuller.',
  evidence: 'upf_energy_intake_hall_2019',
};

const MUSCLE_GAIN_PROTEIN: GoalDelta = {
  axis: 'protein',
  change: '{{baseProtein}} g → {{targetProtein}} g ({{proteinGPerKg}} g per kg)',
  why: 'Across 49 trials, the benefit of more protein flattens out around 1.6 g per kg. We sit slightly above that for margin. Going to 3 g per kg buys nothing except a harder plan to eat.',
  evidence: 'protein_breakpoint_morton_2018',
};

const MUSCLE_GAIN_MEAL_TIMING: GoalDelta = {
  axis: 'meal_timing',
  change: 'At least {{perMealProteinFloorG}} g of protein in every meal we send',
  why: 'Distribution matters at the margin. Total daily protein matters much more — so we hit the floor per meal and then stop worrying about it.',
  evidence: 'protein_breakpoint_morton_2018',
};

// Shared notDoing items. body_recomposition inherits both — the macro-ratio null
// applies to its deficit side, the carb-hypertrophy null to its building side.
const ND_DIETFITS_MACRO_RATIO: NotDoingItem = {
  claim: "You should go low-carb because you're insulin resistant.",
  why: "This was tested directly. A 609-person trial pre-registered exactly this prediction and measured insulin secretion at baseline. The interaction came back at p=0.47 — no signal at all. Once calories and protein match, the carb-to-fat ratio doesn't change the result.",
  evidence: 'macro_ratio_null_dietfits_2018',
};

const ND_CARB_HYPERTROPHY_NULL: NotDoingItem = {
  claim: 'High carbs drive hypertrophy.',
  why: "Meta-analysed across the available trials, the effect size is 0.15 and not statistically significant. Carbohydrate fuels the training you do — it isn't an independent muscle-building lever, and we won't charge you for one.",
  evidence: 'carb_hypertrophy_null_henselmans_2026',
};

// ---------------------------------------------------------------------------
// Frameworks
// ---------------------------------------------------------------------------

const MAINTENANCE: GoalFramework = {
  goal: 'maintenance',
  headline:
    'Your maintenance requirement, met with enough protein, fiber and micronutrient coverage to not lose ground.',
  deltas: [], // The baseline. Must stay empty — everything else diffs against it.
  notDoing: [],
  safetyGates: [],
};

const FAT_LOSS: GoalFramework = {
  goal: 'fat_loss',
  headline: 'An energy deficit small enough to keep your muscle and your appetite manageable.',
  note: 'Most of this plan is the same as a maintenance plan. Four things changed.',
  deltas: [
    {
      axis: 'energy',
      change: '{{baseCal}} → {{targetCal}} cal, a {{energyDeltaPct}}% deficit',
      why: "That works out to roughly {{lossRatePctBwPerWeek}}% of your body weight per week. Going faster doesn't get you there sooner in any way that lasts — it just takes muscle along with the fat.",
      evidence: 'loss_rate_garthe_2011',
    },
    {
      axis: 'protein',
      change: '{{baseProtein}} g → {{targetProtein}} g ({{proteinGPerKg}} g per kg)',
      why: 'In a deficit, protein is the thing that decides whether the weight you lose is fat or muscle. In a controlled trial, the high-protein group gained 1.2 kg of lean mass while losing fat; the low-protein group gained almost none.',
      evidence: 'protein_deficit_lean_mass_longland_2016',
    },
    FAT_LOSS_FIBER,
    FAT_LOSS_FOOD_QUALITY,
  ],
  notDoing: [
    ND_DIETFITS_MACRO_RATIO,
    {
      claim: 'Fix your vitamin D to unlock fat loss.',
      why: 'The causal arrow points the other way. Genetic evidence shows higher body weight lowers vitamin D, not the reverse — and supplementing it changes fat mass by an amount indistinguishable from zero.',
      evidence: 'vitamin_d_causal_direction',
    },
  ],
  safetyGates: [],
};

const MUSCLE_GAIN: GoalFramework = {
  goal: 'muscle_gain',
  headline: 'A surplus just big enough to build with, and enough protein to use it.',
  note: "Two of these will look smaller than you expect. That's deliberate.",
  deltas: [
    {
      axis: 'energy',
      change: '{{baseCal}} → {{targetCal}} cal, a {{energyDeltaPct}}% surplus',
      why: "Bigger isn't better here. Athletes given an extra 621 calories a day gained no more lean mass than the controlled-surplus group — they just gained about 15% more fat.",
      evidence: 'surplus_size_garthe_2013',
    },
    MUSCLE_GAIN_PROTEIN,
    MUSCLE_GAIN_MEAL_TIMING,
  ],
  notDoing: [
    ND_CARB_HYPERTROPHY_NULL,
    {
      claim: 'Zinc or magnesium will raise your testosterone.',
      why: 'There is no randomised evidence for this in men with normal testosterone. None. The entire story traces back to a four-person study of severe dietary restriction and a nine-person study in deficient elderly men.',
      evidence: 'magnesium_null_wang_2017',
    },
  ],
  safetyGates: [],
};

const ENDURANCE_PERFORMANCE: GoalFramework = {
  goal: 'endurance_performance',
  headline:
    "Enough carbohydrate for the training you're actually doing, and enough total energy to keep your hormones and bones intact.",
  note: 'Your training volume raises the whole plan, and most of the increase lands in carbohydrate — which is where the evidence is strongest for this goal.',
  deltas: [
    {
      axis: 'carbohydrate',
      change: '{{baseCarb}} g → {{targetCarb}} g ({{carbGPerKg}} g per kg)',
      why: 'Your training volume puts you in the {{carbBandLow}}–{{carbBandHigh}} g per kg band. This is the most reliable number in sports nutrition: below the band, the quality of your sessions drops before anything else does.',
      evidence: 'carb_bands_acsm_2016',
      // No hardcoded band: it is training-load dependent (3-5 / 5-7 / 6-10 /
      // 8-12 g/kg). macros.ts supplies the client's band at wiring time, which
      // fills {{carbBandLow}}/{{carbBandHigh}} above.
    },
    {
      axis: 'energy',
      change: '{{baseCal}} → {{targetCal}} cal',
      why: "This is the NASEM energy estimate for your body and activity, adjusted for your goal — we start from a calorie figure rather than building one up. Protein and a fat floor for hormone health come out of that figure, and carbohydrate is whatever remains. That's why the band check above matters: it flags the case where what remains lands below the carbohydrate your training needs.",
      evidence: 'carb_bands_acsm_2016',
    },
    {
      axis: 'protein',
      change: '{{baseProtein}} g → {{targetProtein}} g ({{proteinGPerKg}} g per kg)',
      why: 'Endurance athletes need more protein than most people assume — the measured requirement runs as high as 1.8 g per kg. We sit toward the lower end of the accepted range on purpose: protein and carbohydrate compete for the same calories, and for endurance, carbohydrate is the one that limits the training you can absorb.',
      evidence: 'protein_endurance_kato_2016',
    },
    {
      axis: 'portioning_basis',
      change: 'Portions sized from energy availability, not body weight',
      why: "Sizing a plan from body weight systematically underfeeds anyone training a lot, because it ignores what training burns. We size from what's left after training instead — you're at about {{eaKcalPerKgFfm}} calories per kg of lean mass, which we're watching rather than flagging.",
      evidence: 'energy_availability_ioc_reds_2023',
      effect: { minEaKcalPerKgFfm: 30, targetEaKcalPerKgFfm: 45 },
    },
  ],
  notDoing: [
    {
      claim: 'Go keto to become fat-adapted.',
      why: 'Tested twice in elite race walkers, with the second study designed to replicate the first. Both times athletes were slower — about 2.3% — and used roughly 7% more oxygen at race pace. Fat adaptation is real and it costs you economy.',
      evidence: 'keto_endurance_burke_2020',
    },
    {
      claim: 'Extra sodium prevents cramping.',
      why: "Of everything reviewed for this plan, the cramping literature is the weakest. Nobody has established what causes exercise-associated cramp. We won't build a claim on it.",
      evidence: 'salt_substitute_ssass_2021',
    },
  ],
  // No framework-declared gate. Energy availability is evaluated globally in
  // safety-gates.ts (it is a risk of intake + training, not of this goal, and
  // this goal's energy delta raises intake so it cannot cause EA < 30).
  safetyGates: [],
};

const GENERAL_HEALTH: GoalFramework = {
  goal: 'general_health',
  headline:
    "The dietary patterns with the best evidence behind them, stated honestly about what they can and can't do.",
  note: 'Calories barely move here. What changes is what the calories are made of.',
  deltas: [
    {
      axis: 'fiber',
      change: 'Target {{targetFiber}} g/day, minimum 25 g',
      why: "If you change one thing about how you eat, this is the one with the most evidence behind it. It's the strongest single dietary target that exists, and most people eat about half of it.",
      evidence: 'fiber_mortality_reynolds_2019',
    },
    {
      axis: 'protein',
      change: '{{baseProtein}} g → {{targetProtein}} g ({{proteinGPerKg}} g per kg)',
      why: "Above the official requirement of 0.8, below the athlete range. You're not training for a sport, so we're not going to pretend you need a lifter's protein intake.",
      evidence: 'plant_protein_naghshi_2020',
    },
    {
      axis: 'food_quality',
      change: 'More of your protein from plants',
      why: 'In large cohort studies, plant protein tracks with a modestly lower mortality rate while animal protein tracks with no change. This is observational, so we treat it as a lean, not a rule.',
      evidence: 'plant_protein_naghshi_2020',
    },
    {
      axis: 'food_quality',
      change: 'Unsaturated fats substituted for saturated',
      why: 'Replacing saturated fat lowers cardiovascular events by about a fifth across the randomised evidence. Worth knowing: the same evidence shows no effect on how long people live.',
      evidence: 'sfa_substitution_cochrane',
    },
  ],
  notDoing: [
    {
      claim: 'This plan will help you live longer.',
      why: "No diet has ever been shown to reduce all-cause mortality in a robust, replicated randomised trial. The most famous one, PREDIMED, reduced heart attacks and strokes but not deaths — and was retracted and republished after a fifth of its participants turned out to be improperly randomised. We'll tell you what's in your food and what that's associated with. We won't sell you years.",
      evidence: 'no_diet_reduces_acm',
    },
    {
      claim: 'A multivitamin covers your bases.',
      why: "In a 390,000-person cohort followed for two decades, daily multivitamin users had a mortality hazard ratio of 1.04 — slightly worse, not better. We'd rather put the nutrients in the food.",
      evidence: 'multivitamin_loftfield_2024',
    },
  ],
  // The potassium delta (renal-gated) is omitted: it fails closed until the
  // kidney/medication question is answered, so there is no delta for potassium_renal to guard yet.
  safetyGates: [],
};

const BODY_RECOMPOSITION: GoalFramework = {
  goal: 'body_recomposition',
  // Composed: recomposition is a scheduling of the
  // other two goals, and saying so is more honest than manufacturing a
  // literature.
  headline:
    'Losing fat and building muscle at the same time: a small deficit run at a protein target above either single-goal plan.',
  deltas: [
    {
      axis: 'energy',
      change: 'A deficit about half the size of a fat-loss plan',
      why: "Recomposition isn't a separate diet — it's a mild deficit run with a protein and per-meal target high enough to build on. Keeping the deficit small protects the recovery you need to add muscle while you lose fat; the protein target does the rest.",
      evidence: 'loss_rate_garthe_2011',
    },
    // Own protein delta, NOT muscle_gain's: recomposition runs a higher g/kg
    // than either single goal, so muscle_gain's "sit slightly above 1.6"
    // wording would be false here.
    {
      axis: 'protein',
      change: '{{baseProtein}} g → {{targetProtein}} g ({{proteinGPerKg}} g per kg)',
      why: "Recomposition asks protein to do two jobs at once — build new muscle and defend the muscle you already have while you're in a deficit — so we run it higher than either a fat-loss or a muscle-gain plan alone, at the top of the range the evidence supports.",
      evidence: 'protein_breakpoint_morton_2018',
    },
    MUSCLE_GAIN_MEAL_TIMING,
    FAT_LOSS_FIBER,
    FAT_LOSS_FOOD_QUALITY,
  ],
  notDoing: [ND_DIETFITS_MACRO_RATIO, ND_CARB_HYPERTROPHY_NULL],
  safetyGates: [],
};

export const GOAL_FRAMEWORKS: Record<GoalKind, GoalFramework> = {
  maintenance: MAINTENANCE,
  fat_loss: FAT_LOSS,
  muscle_gain: MUSCLE_GAIN,
  endurance_performance: ENDURANCE_PERFORMANCE,
  general_health: GENERAL_HEALTH,
  body_recomposition: BODY_RECOMPOSITION,
};

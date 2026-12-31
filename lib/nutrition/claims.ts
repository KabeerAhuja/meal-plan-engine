/**
 * Micronutrient claims — the regulatory and scientific discipline lives here.
 *
 * The one-line version of the law (FTC 2022; FDA structure/function): a
 * food company can substantiate COMPOSITION statements and general nutrition
 * science; it CANNOT substantiate a personalised biomarker-correction claim.
 * So every claim here is descriptive — it reports a number and its source, names
 * a guideline and who issued it, states what the food contains, and refers when
 * a value is abnormal. It never predicts what a client's future value will do.
 *
 * A claim may be triggered by a FLAGGED LAB VALUE or by a COMPOSITION FACT or by
 * a DIET PATTERN. It may NEVER be triggered by the goal — `ClaimTrigger` has no
 * `goal` variant, so that illegal state cannot be written.
 *
 * Three hard rules, enforced here (not left to the next writer):
 *  1. NO composition claim from an absent `planComposition`. If the per-plate/
 *     per-day total isn't computed, emit NOTHING for that nutrient — no
 *     placeholder, no "approximately", no borrowed number. (No
 *     per-day plan total exists in the codebase yet, so composition claims do
 *     not fire in production until one does.)
 *  2. Every composition claim is SCOPED to the meals Baseline sends — "the
 *     {{mealCount}} meals we send you", never "your plan averages" / "your daily
 *     intake". A test bans those two phrases.
 *  3. Every lab_flag claim carries a physician-referral line. It is a safety
 *     instruction, not a disclaimer, and it is MANDATORY — the type makes a
 *     lab_flag claim without `referral` a compile error.
 */

import type { DietPattern, LabAdjustmentResult, LabFlag, LabMarkerKind, MicronutrientKey, MicronutrientTarget } from './types';
import type { EvidenceKey } from './evidence';
import { PLANT_PATTERN_NOTES } from './micros';

/** No `goal` variant exists. This is deliberate and load-bearing. */
export type ClaimTrigger =
  | { readonly kind: 'lab_flag'; readonly marker: LabMarkerKind; readonly flag: LabFlag; readonly assayNote: string }
  | {
      readonly kind: 'composition';
      readonly nutrient: MicronutrientKey;
      readonly planValue: number;
      readonly targetValue: number;
      readonly unit: string;
    }
  | { readonly kind: 'diet_pattern'; readonly pattern: DietPattern; readonly nutrient: MicronutrientKey };

interface MicroClaimBase {
  /** Descriptive. Never predictive, never diagnostic. May contain `{{tokens}}`. */
  readonly text: string;
  readonly evidence: EvidenceKey;
  /** 1–2 plan foods. Empty until the meal plan is wired in (not a buildMicroClaims input). */
  readonly ingredients: readonly string[];
}

/**
 * A lab_flag claim REQUIRES a referral string (rule 3); composition and
 * diet_pattern claims carry none. The discriminated union makes "a lab_flag
 * claim with no referral" unconstructible.
 */
export type MicroClaim =
  | (MicroClaimBase & {
      readonly trigger: Extract<ClaimTrigger, { kind: 'lab_flag' }>;
      readonly referral: string;
    })
  | (MicroClaimBase & {
      readonly trigger: Extract<ClaimTrigger, { kind: 'composition' }>;
      readonly referral?: undefined;
    })
  | (MicroClaimBase & {
      readonly trigger: Extract<ClaimTrigger, { kind: 'diet_pattern' }>;
      readonly referral?: undefined;
    });

/** Evidence keys any claim builder may cite. The registry's "no dead citations" test unions this with the frameworks'. */
export const CLAIM_EVIDENCE_KEYS: readonly EvidenceKey[] = [
  'ferritin_who_2020_thresholds',
  'magnesium_assay_invalid',
  'omega3_index_harris_zones',
  'b12_reflex_mma',
  'ala_conversion_brenna_2009',
];

/**
 * Phrases that turn a descriptive statement into an unsubstantiated efficacy or
 * disease claim. Includes the FDA disease-word list.
 * The test asserts none appears in a RESOLVED claim
 * string — a token could otherwise resolve into a banned phrase.
 */
export const FORBIDDEN_PHRASES: readonly string[] = [
  'optimal range',
  'optimize your',
  'boost',
  'deficient',
  'will raise',
  'will lower',
  'will improve',
  'will correct',
  'will normalize',
  'normalize your',
  'correct your',
  'reverse your',
  'treat your',
  'cure',
  '% of americans',
];

// ---------------------------------------------------------------------------
// Copy resolution — composition claims carry counts buildMicroClaims can't see.
// ---------------------------------------------------------------------------

export interface ClaimCopyContext {
  /** Meals Baseline sends per day — scopes a composition claim ("the two meals we send you"). */
  readonly mealCount: number | string;
  /** Oily-fish meals per week — for the omega-3 composition claim. */
  readonly fishMealsPerWeek: number | string;
}

const TOKEN_RE = /\{\{(\w+)\}\}/g;

function fillTemplate(template: string, ctx: ClaimCopyContext): string {
  const bag = ctx as unknown as Record<string, number | string | undefined>;
  return template.replace(TOKEN_RE, (match, token: string) => {
    const value = bag[token];
    return value === undefined ? match : String(value);
  });
}

/** Resolve a claim's `{{tokens}}` for a specific client (composition claims only carry any). */
export function resolveClaimCopy(claim: MicroClaim, ctx: ClaimCopyContext): MicroClaim {
  const text = fillTemplate(claim.text, ctx);
  return text === claim.text ? claim : { ...claim, text };
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function num(v: number | string | boolean | undefined): number | undefined {
  return typeof v === 'number' ? v : undefined;
}

/**
 * The ferritin lab_flag claim, built from the `raise_iron` adjustment labs.ts
 * emits for low ferritin with a normal hs-CRP. Values are read from that
 * adjustment (real, already computed) — never invented. Four safe shapes:
 * REPORT the value, ATTRIBUTE the guideline, COMPOSE the food response, REFER.
 *
 * COUPLING (do not let this drift silently): the ATTRIBUTE line cites the WHO
 * <15 µg/L depletion threshold. That is only honest if labs.ts raises iron ONLY
 * below 15 — i.e. LAB_THRESHOLDS.ferritinDepletedNgMl (15) is the raise_iron
 * action threshold, not the 15–30 referral band. claims.test.ts has a tripwire
 * asserting a ferritin-25 / normal-CRP client produces no raise_iron and no
 * claim; if the threshold reverts, that test breaks rather than this copy lying.
 */
function buildFerritinClaim(
  effect: Readonly<Record<string, number | string | boolean>>,
  ironTarget: MicronutrientTarget | undefined,
): MicroClaim | null {
  const ferritin = num(effect.ferritinNgMl);
  const crp = num(effect.hsCrpMgL);
  const raisedIron = num(effect.ironTargetMg);
  if (ferritin === undefined || crp === undefined || raisedIron === undefined) return null;
  const baselineIron = ironTarget?.targetValue;

  const report = `Your uploaded result lists ferritin at ${ferritin} ng/mL, with hs-CRP at ${crp} mg/L.`;
  const attribute =
    "The World Health Organization uses ferritin below 15 µg/L to indicate depleted iron stores. Your hs-CRP is under 3 mg/L, so inflammation isn't distorting the reading.";
  const compose =
    baselineIron !== undefined
      ? `We've built your meals to ${raisedIron} mg of iron a day, up from the ${baselineIron} mg we'd normally target, and every iron-bearing meal is paired with a vitamin C source.`
      : `We've built your meals to ${raisedIron} mg of iron a day, and every iron-bearing meal is paired with a vitamin C source.`;

  return {
    trigger: {
      kind: 'lab_flag',
      marker: 'ferritin',
      flag: 'low',
      assayNote: 'Ferritin read alongside hs-CRP (not inflamed), so it reflects iron stores.',
    },
    text: [report, attribute, compose].join('\n\n'),
    evidence: 'ferritin_who_2020_thresholds',
    ingredients: [],
    referral:
      'Please review this result with your physician. Low ferritin has several possible causes, and some of them need medical evaluation rather than a change of diet.',
  };
}

/**
 * Magnesium composition claim. The POINT of this card is that no blood test
 * validly measures magnesium status, which is why Baseline works from food — the
 * lead must say so, or the card is a random milligram total and the
 * magnesium_assay_invalid citation is orphaned. Target-comparison, scoped to
 * the meals we send.
 */
function buildMagnesiumClaim(planValue: number, target: MicronutrientTarget | undefined): MicroClaim | null {
  if (target === undefined) return null;
  const t = target.targetValue;
  const tail =
    planValue >= t
      ? `already above the ${t} mg recommended for your whole day`
      : `against the ${t} mg recommended for your whole day`;
  return {
    trigger: { kind: 'composition', nutrient: 'magnesium', planValue, targetValue: t, unit: 'mg' },
    text: [
      "There's no blood test that reliably measures magnesium status, so we work from your food instead.",
      `Serum magnesium is about 0.3% of what's in your body and stays steady regardless of intake. The {{mealCount}} meals we send you average ${planValue} mg a day between them — ${tail}.`,
    ].join('\n\n'),
    evidence: 'magnesium_assay_invalid',
    ingredients: [],
  };
}

/** Omega-3 composition claim (omnivore/pescatarian) — amount + food-source shape. */
function buildOmega3CompositionClaim(planValue: number, target: MicronutrientTarget | undefined): MicroClaim | null {
  // Return null on a missing target rather than inventing 0 — that is rule 1 in
  // miniature (a number fabricated when the data is absent).
  if (target === undefined) return null;
  return {
    trigger: {
      kind: 'composition',
      nutrient: 'omega3_epa_dha',
      planValue,
      targetValue: target.targetValue,
      unit: 'g',
    },
    text: `The meals we send you average ${planValue} g of EPA and DHA a day, from {{fishMealsPerWeek}} oily-fish meals a week.\n\nOne salmon serving is roughly 1.8 g, so this is a target food can hit on its own.`,
    evidence: 'omega3_index_harris_zones',
    ingredients: [],
  };
}

/** Diet-pattern claim — reuses the micros.ts note verbatim (single source, no drift). */
function buildDietPatternClaim(nutrient: 'omega3_epa_dha' | 'vitamin_b12', pattern: DietPattern): MicroClaim {
  // Each cites the source that actually supports ITS sentence: B12 → the BOND
  // at-risk-group evidence; omega-3 → the ALA->EPA/DHA conversion evidence (NOT
  // the Harris index zones, which say nothing about conversion).
  return {
    trigger: { kind: 'diet_pattern', pattern, nutrient },
    text: PLANT_PATTERN_NOTES[nutrient],
    evidence: nutrient === 'vitamin_b12' ? 'b12_reflex_mma' : 'ala_conversion_brenna_2009',
    ingredients: [],
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Build the micronutrient claims for a client. Ordered lab_flag → composition →
 * diet_pattern. Composition claims fire ONLY when `planComposition` carries the
 * nutrient (rule 1). Potassium is NOT here — it is a MicroClaim gated by the
 * potassium_renal safety gate (`withhold_claim`), composed at wiring time.
 */
export function buildMicroClaims(input: {
  labs: LabAdjustmentResult;
  micronutrients: MicronutrientTarget[];
  planComposition?: Partial<Record<MicronutrientKey, number>>;
  dietPattern: DietPattern;
}): MicroClaim[] {
  const claims: MicroClaim[] = [];
  const targetOf = (n: MicronutrientKey) => input.micronutrients.find((m) => m.nutrient === n);
  const plan = input.planComposition;

  // 1. lab_flag — only ferritin has reviewed claim copy; it rides the raise_iron
  //    adjustment (which labs.ts emits only for confirmed low ferritin + normal CRP).
  const ironAdj = input.labs.adjustments.find((a) => a.kind === 'raise_iron');
  if (ironAdj?.effect) {
    const claim = buildFerritinClaim(ironAdj.effect, targetOf('iron'));
    if (claim) claims.push(claim);
  }

  // 2. composition — magnesium is always a composition claim (never a lab_flag),
  //    gated on a computed plan value.
  if (plan?.magnesium !== undefined) {
    const claim = buildMagnesiumClaim(plan.magnesium, targetOf('magnesium'));
    if (claim) claims.push(claim);
  }

  // 3. omega-3 + B12 — diet_pattern for plant-based clients; for omnivores/
  //    pescatarians omega-3 is a composition claim, gated on a computed value.
  if (input.dietPattern === 'vegan' || input.dietPattern === 'vegetarian') {
    claims.push(buildDietPatternClaim('omega3_epa_dha', input.dietPattern));
    claims.push(buildDietPatternClaim('vitamin_b12', input.dietPattern));
  } else if (plan?.omega3_epa_dha !== undefined) {
    const claim = buildOmega3CompositionClaim(plan.omega3_epa_dha, targetOf('omega3_epa_dha'));
    if (claim) claims.push(claim);
  }

  return claims;
}

/**
 * Safety gates.
 *
 * Safety belongs in code, not copy. A gate is a machine-checkable rule that
 * changes or blocks part of the plan BEFORE it is emitted; it is never a
 * disclaimer bolted on afterwards. Each gate's power is an explicit `GateEffect`,
 * so a reviewer can see exactly what a gate can do and the illegal combination
 * ("a gate that reduces intake") cannot be written.
 *
 * Three rules, learned the hard way:
 *  1. A gate is evaluated WHERE THE RISK CAN ARISE, not where it is topically
 *     associated. Energy availability is checked for EVERY client from intake
 *     and training, because the goal that actually causes EA < 30 is FAT LOSS
 *     (a deficit on a high-training-load client), not endurance — whose delta
 *     raises intake and cannot. A gate that can't fire reads as covered.
 *  2. Gates FAIL CLOSED. An unanswered screening question is a closed gate.
 *  3. No gate ever REDUCES intake. The energy-availability effect is a FLOOR
 *     (clamp up to hold EA >= 30), never a cut — under-feeding is the harm, and
 *     removing a fat-loss deficit outright would jump the client to maintenance
 *     in one silent step.
 */

import type {
  BodyStats,
  ClientHealthAnswers,
  Citation,
  Derivation,
  EnergyTarget,
  LabMarker,
  ScreenAnswer,
  Sex,
  WearableActivity,
} from './types';
import type { DeltaAxis, SafetyGateKey } from './goal-frameworks';

// ScreenAnswer / ClientHealthAnswers moved to types.ts (client inputs, also read
// by micros.ts and mapping.ts). Re-exported here so existing imports still resolve.
export type { ScreenAnswer, ClientHealthAnswers } from './types';
import { exerciseEnergyExpenditureKcal, leanBodyMassKg, round } from './energy';
import { ferritinToNgMl } from './labs';
import { EVIDENCE } from './evidence';

/**
 * What a gate is allowed to do. Making the capability explicit keeps every
 * gate's power visible and stops an EA gate from ever being wired to remove a
 * delta (for a deficit, that would drop the client to maintenance in one step).
 */
export type GateEffect =
  // Reserved: NOTHING uses block_delta yet. It is for the future general_health
  // potassium delta, which will carry its own DeltaAxis. Kept in the union so
  // that gate can declare its effect later without a type change. An unused
  // variant is fine; a variant that lies about what a gate does is not.
  | { readonly kind: 'block_delta'; readonly axes: readonly DeltaAxis[] }
  | { readonly kind: 'clamp_energy_floor'; readonly minKcal: number }
  // Suppress named MicroClaims (claims.ts). potassium is a MicroClaim,
  // not a delta.
  | { readonly kind: 'withhold_claim'; readonly claims: readonly string[] }
  | { readonly kind: 'referral_only' };

export interface GateResult {
  readonly gate: SafetyGateKey;
  /** true = nothing to enforce (safe as-is). false = the effect must be applied. */
  readonly passed: boolean;
  readonly effect: GateEffect;
  /** Client/ops-facing sentence. For EA, IOC wording: a review trigger, not a diagnosis. */
  readonly reason: string;
  /** Route to a human. Set for a fired EA gate (it acts on an estimate) and for referrals. */
  readonly opsReview: boolean;
  readonly derivation: Derivation;
}

export interface SafetyGateInput {
  readonly bodyStats: BodyStats;
  readonly activity: WearableActivity;
  /** The computed energy target; the EA gate reads targetKcal as intake. */
  readonly energy: EnergyTarget;
  /** Raw lab markers; unconfirmed ones are ignored, as everywhere else in the engine. */
  readonly labs?: readonly LabMarker[];
  readonly clientAnswers?: ClientHealthAnswers;
}

/** IOC 2023 REDs review trigger, cal/kg fat-free mass/day. A trigger, not a diagnosis. */
export const EA_REVIEW_TRIGGER_KCAL_PER_KG_FFM = 30;
/** IOC 2023 target energy availability, cal/kg FFM/day. */
export const EA_TARGET_KCAL_PER_KG_FFM = 45;

/**
 * WHO ferritin overload thresholds, ng/mL (= µg/L). The menstruating threshold
 * (150) applies to a female UNLESS she answered `menstruates: 'no'`, in which
 * case the "others" threshold (200) applies; males always use 200. An absent or
 * "not sure" answer keeps 150 for females — it refers slightly more often, the
 * safe direction.
 */
export const FERRITIN_OVERLOAD_NG_ML = { menstruating: 150, other: 200 } as const;

/** Whether to treat this client as menstruating for the iron/ferritin defaults. */
function treatAsMenstruating(sex: Sex, menstruates: ScreenAnswer | undefined): boolean {
  return sex === 'female' && menstruates !== 'no';
}

const WHO_FERRITIN_OVERLOAD_2020: Citation = {
  source: 'WHO 2020',
  reference:
    'WHO guideline on use of ferritin concentrations to assess iron status. Geneva: WHO, 2020. Elevated ferritin (> 150 µg/L in menstruating women, > 200 µg/L in men) may indicate iron overload or inflammation and warrants clinical assessment, not a dietary change.',
};

type FerritinMarker = Extract<LabMarker, { marker: 'ferritin' }>;
type OtherMarker = Extract<LabMarker, { marker: 'other' }>;

/** Substrings that mark an 'other' lab as a regulatory-axis marker → referral. */
const REGULATORY_AXIS_MARKERS = ['calcium', 'potassium', 'tsh', 'thyroid'];

// ---------------------------------------------------------------------------
// Individual gates
// ---------------------------------------------------------------------------

/**
 * Energy availability. EA = (intake - exercise energy expenditure) / kg FFM.
 * Below the IOC review trigger the effect is a FLOOR: clamp intake up to the
 * smallest value that holds EA >= 30, keep the goal delta, and flag for review.
 */
function energyAvailabilityGate(input: SafetyGateInput): GateResult {
  const ffm = leanBodyMassKg(input.bodyStats);
  const eee = exerciseEnergyExpenditureKcal(input.bodyStats, input.activity);
  const intake = input.energy.targetKcal;
  const ea = (intake - eee.value) / ffm.value;
  const eaRounded = round(ea, 1);
  // Intake that yields EA exactly at the trigger; ceil so the clamp clears it.
  const minKcal = Math.ceil(EA_REVIEW_TRIGGER_KCAL_PER_KG_FFM * ffm.value + eee.value);
  const passed = intake >= minKcal; // equivalently, EA >= 30

  const reason = passed
    ? `Energy availability is about ${eaRounded} cal/kg fat-free mass, at or above the ${EA_REVIEW_TRIGGER_KCAL_PER_KG_FFM} review trigger.`
    : `Energy availability would be about ${eaRounded} cal/kg fat-free mass, below the ${EA_REVIEW_TRIGGER_KCAL_PER_KG_FFM} cal/kg review trigger (IOC 2023 — a trigger for review, not a diagnosis). Intake is clamped up to ${minKcal} cal so energy availability holds at ${EA_REVIEW_TRIGGER_KCAL_PER_KG_FFM}; the goal delta is kept and this is flagged for a person to review, because fat-free mass here is an estimate.`;

  return {
    gate: 'energy_availability',
    passed,
    effect: { kind: 'clamp_energy_floor', minKcal },
    reason,
    opsReview: !passed,
    derivation: {
      what: 'Energy availability against the IOC review trigger',
      equation:
        'EA = (intakeKcal - exerciseEnergyExpenditureKcal) / fatFreeMassKg; intake floored at 30 x FFM + EEE',
      inputs: {
        intake_kcal: intake,
        exerciseEnergyExpenditure_kcal: eee.value,
        fatFreeMass_kg: ffm.value,
        energyAvailability_kcal_per_kg_ffm: eaRounded,
        reviewTrigger_kcal_per_kg_ffm: EA_REVIEW_TRIGGER_KCAL_PER_KG_FFM,
        minIntakeToClearTrigger_kcal: minKcal,
      },
      result: passed ? 'at_or_above_trigger' : `clamp_to_${minKcal}`,
      citations: [...ffm.derivation.citations, EVIDENCE.energy_availability_ioc_reds_2023.citation],
      notes: [
        'Evaluated for every client, not just endurance: the goal that can push EA below the trigger is fat loss. The clamp is a floor — it only raises intake, never lowers it.',
        ...(ffm.derivation.notes ?? []),
      ],
    },
  };
}

/** Potassium-raising guidance is gated on a structured renal / RAAS-medication screen. */
function potassiumRenalGate(input: SafetyGateInput): GateResult {
  const answer = input.clientAnswers?.renalOrRaasMedication;
  const open = answer === 'no'; // only an explicit "no" opens it
  const answerLabel = answer ?? 'unanswered';

  const reason = open
    ? 'The kidney-function and blood-pressure-medication screen was answered "no", so potassium-raising guidance is permitted.'
    : `Potassium-raising guidance is withheld: the kidney-function and blood-pressure-medication screen is "${answerLabel}". Raising dietary potassium is unsafe with reduced kidney function or ACE-inhibitor / ARB / potassium-sparing diuretic use, so this fails closed — only an explicit "no" opens it.`;

  return {
    gate: 'potassium_renal',
    passed: open,
    // Potassium is a MicroClaim,
    // not a delta, so a closed gate WITHHOLDS the claim. When passed is false,
    // claims.ts must not emit the potassium claim.
    effect: { kind: 'withhold_claim', claims: ['potassium'] },
    reason,
    opsReview: false,
    derivation: {
      what: 'Renal / RAAS-medication screen for potassium guidance',
      equation:
        'gate open iff renalOrRaasMedication === "no" (fail closed on yes / not_sure / unanswered)',
      inputs: { renalOrRaasMedication: answerLabel, opens_gate: open },
      result: open ? 'open' : 'closed',
      citations: [EVIDENCE.salt_substitute_ssass_2021.citation],
      notes: [
        'A blank or free-text answer cannot open this gate; only a structured "no". Fail-closed protects clients with reduced kidney function from a potassium load.',
      ],
    },
  };
}

/** High ferritin → referral only, never a meal-plan change. Emitted only when overloaded. */
function ironOverloadGate(
  ferritin: FerritinMarker,
  sex: Sex,
  menstruates: ScreenAnswer | undefined,
): GateResult | null {
  const value = ferritinToNgMl(ferritin.value, ferritin.unit);
  const menstruating = treatAsMenstruating(sex, menstruates);
  const threshold = menstruating ? FERRITIN_OVERLOAD_NG_ML.menstruating : FERRITIN_OVERLOAD_NG_ML.other;
  if (value <= threshold) return null;

  return {
    gate: 'iron_overload',
    passed: false,
    effect: { kind: 'referral_only' },
    reason: `Ferritin ${value} ng/mL is above the ${threshold} ng/mL overload threshold. High ferritin can reflect iron overload, inflammation, liver disease or metabolic syndrome; this is a referral, never a meal-plan change. Please review this result with your physician.`,
    opsReview: true,
    derivation: {
      what: 'High ferritin routed to referral',
      equation: `ferritin ${value} ng/mL > ${threshold} ng/mL (WHO overload; ${menstruating ? 'menstruating threshold' : 'others threshold'}) -> referral, no dietary change`,
      inputs: {
        ferritin_ng_mL: value,
        overloadThreshold_ng_mL: threshold,
        sex,
        menstruates: menstruates ?? 'unanswered',
      },
      result: 'referral_only',
      citations: [WHO_FERRITIN_OVERLOAD_2020],
      notes: [
        'The 150 (menstruating) threshold is used for a female unless she answered "no" to menstruation; it refers slightly more often, which is the safe direction.',
      ],
    },
  };
}

/**
 * Abnormal serum calcium / potassium / TSH → referral. These reflect regulatory
 * axes, not intake.
 *
 * labs.ts's applyLabAdjustments ALSO passes every `other` marker through with a
 * referral, so a page that renders both should dedupe by marker.
 */
function abnormalReferralGates(markers: readonly OtherMarker[]): GateResult[] {
  const out: GateResult[] = [];
  for (const m of markers) {
    const name = m.name.toLowerCase();
    const isRegulatoryAxis = REGULATORY_AXIS_MARKERS.some((k) => name.includes(k));
    const abnormal = m.labFlag !== undefined && m.labFlag !== 'normal';
    if (!isRegulatoryAxis || !abnormal) continue;

    out.push({
      gate: 'abnormal_referral_only',
      passed: false,
      effect: { kind: 'referral_only' },
      reason: `${m.name} is flagged ${m.labFlag}. Serum ${name} reflects a regulatory axis, not dietary intake, so this is a referral rather than a dietary rule. Please review it with your physician.`,
      opsReview: true,
      derivation: {
        what: 'Abnormal regulatory-axis marker routed to referral',
        equation: 'serum calcium / potassium / TSH abnormal -> referral, never a dietary rule',
        inputs: { marker: m.name, labFlag: m.labFlag ?? 'unflagged', value: m.value },
        result: 'referral_only',
        citations: [],
        notes: [
          'Serum calcium, potassium and TSH are homeostatically regulated and do not track intake; an abnormal value is a clinical finding, not a diet signal.',
        ],
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Evaluate every safety gate for a client. `energy_availability` and
 * `potassium_renal` are ALWAYS returned (structural, fail-closed); the referral
 * gates are returned only when a triggering marker is present. No returned gate
 * ever reduces intake — the only energy effect is a floor.
 */
export function evaluateSafetyGates(input: SafetyGateInput): GateResult[] {
  const gates: GateResult[] = [energyAvailabilityGate(input), potassiumRenalGate(input)];

  const confirmed = (input.labs ?? []).filter((l) => l.confirmed);

  const ferritin = confirmed.find((l): l is FerritinMarker => l.marker === 'ferritin');
  if (ferritin) {
    const overload = ironOverloadGate(
      ferritin,
      input.bodyStats.sex,
      input.clientAnswers?.menstruates,
    );
    if (overload) gates.push(overload);
  }

  const others = confirmed.filter((l): l is OtherMarker => l.marker === 'other');
  gates.push(...abnormalReferralGates(others));

  return gates;
}

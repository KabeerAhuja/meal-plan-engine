/**
 * Lab-driven adjustments.
 *
 * FOUR RULES. THAT IS THE WHOLE LIST.
 *
 *   1. HbA1c elevated              -> raise fiber, prefer low-GI bases
 *   2. LDL-C or triglycerides high -> raise soluble fiber, shift fat quality,
 *                                     cap saturated fat under 10% of energy
 *   3. Ferritin low AND hs-CRP normal -> raise iron, pair with vitamin C,
 *                                     separate calcium/tannins
 *   4. B12 low in a vegetarian/vegan -> raise B12 target, refer
 *
 * Everything else — every other marker, and every one of these four in a
 * context the rule does not cover — is passed through with the lab's own flag
 * and a `refer_to_physician` note, with NO dietary rule attached.
 *
 * DO NOT ADD A FIFTH RULE. The four above are the ones where a food-level
 * intervention has direct outcome evidence. Vitamin D, TSH, testosterone,
 * cortisol, homocysteine, uric acid, "food sensitivity" panels and the rest
 * either lack food-level evidence, need a clinician's differential, or are
 * being sold as personalisation theatre. A meal-prep service that acts on them
 * is practising medicine badly.
 *
 * ONE MORE TRAP, HANDLED EXPLICITLY BELOW: ferritin is an acute-phase reactant.
 * It rises with inflammation, infection, obesity, recent hard training, liver
 * disease and malignancy. A "low-normal" ferritin drawn while hs-CRP is
 * elevated can conceal real iron deficiency, and any ferritin value drawn
 * during inflammation cannot be read as iron status at all. If hs-CRP is
 * elevated, this engine refuses to interpret ferritin and refers.
 */

import { round } from './energy';
import {
  Citation,
  DietPattern,
  Derivation,
  BodyStats,
  LabAdjustment,
  LabAdjustmentResult,
  LabMarker,
  LabReferral,
  MicronutrientKey,
} from './types';

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

const ADA_STANDARDS: Citation = {
  source: 'American Diabetes Association',
  reference:
    'ADA. Standards of Care in Diabetes. Diagnosis: HbA1c 5.7-6.4% = prediabetes, >= 6.5% = diabetes. Nutrition therapy emphasises fiber intake of at least 14 g/1,000 kcal and carbohydrate sources high in fiber and minimally processed.',
};

const REYNOLDS_FIBER: Citation = {
  source: 'Lancet / PLoS Medicine',
  reference:
    'Reynolds A, et al. Carbohydrate quality and human health. Lancet 2019;393:434-445; Reynolds AN, et al. Dietary fibre in hypertension and cardiovascular disease management. PLoS Med 2020 — higher fiber intakes lower HbA1c, fasting glucose, LDL-C and body weight; benefit continues above 25-30 g/d.',
};

const LOW_GI_META: Citation = {
  source: 'BMJ / Cochrane',
  reference:
    'Chiavaroli L, et al. Effect of low glycaemic index or load dietary patterns on glycaemic control and cardiometabolic risk factors in diabetes: systematic review and meta-analysis of randomised controlled trials. BMJ 2021;374:n1651 — small but consistent reductions in HbA1c.',
};

const BROWN_SOLUBLE_FIBER: Citation = {
  source: 'Am J Clin Nutr',
  reference:
    'Brown L, et al. Cholesterol-lowering effects of dietary fiber: a meta-analysis. Am J Clin Nutr. 1999;69(1):30-42 — 2-10 g/d of soluble fiber lowers total and LDL cholesterol. FDA health claims: 3 g/d beta-glucan from oats/barley, or 7 g/d soluble fiber from psyllium.',
};

const AHA_SACKS_2017: Citation = {
  source: 'AHA',
  reference:
    'Sacks FM, et al. Dietary Fats and Cardiovascular Disease: A Presidential Advisory from the American Heart Association. Circulation. 2017;136:e1-e23 — replacing saturated fat with polyunsaturated fat lowers CVD events by about 30%; AHA advises 5-6% of energy from saturated fat for LDL lowering.',
};

const DGA_SAT_FAT: Citation = {
  source: 'Dietary Guidelines for Americans',
  reference:
    'Dietary Guidelines for Americans 2020-2025 — limit saturated fat to less than 10% of energy per day.',
};

const WHO_FERRITIN_2020: Citation = {
  source: 'WHO',
  reference:
    'WHO guideline on use of ferritin concentrations to assess iron status in individuals and populations. Geneva: WHO, 2020 — ferritin < 15 µg/L indicates depleted iron stores in adults; ferritin is an acute-phase protein, so in the presence of inflammation a higher threshold (< 70 µg/L) or concurrent CRP/AGP measurement is required.',
};

const HALLBERG_ABSORPTION: Citation = {
  source: 'Absorption literature',
  reference:
    'Hallberg L, Rossander L. Effect of ascorbic acid on iron absorption. Am J Clin Nutr 1986; Hallberg L, et al. Calcium: effect of different amounts on nonheme- and heme-iron absorption in humans. Am J Clin Nutr 1991;53:112-9; Hurrell RF, et al. Inhibition of non-haem iron absorption in man by polyphenolic-containing beverages. Br J Nutr 1999;81:289-95.',
};

const CDC_AHA_CRP: Citation = {
  source: 'AHA/CDC',
  reference:
    'Pearson TA, et al. Markers of inflammation and cardiovascular disease: application to clinical and public health practice. Circulation. 2003;107:499-511 — hs-CRP < 1 mg/L low, 1-3 mg/L average, > 3 mg/L high.',
};

const B12_VEGETARIAN: Citation = {
  source: 'Am J Clin Nutr / Nutrition Reviews',
  reference:
    'Pawlak R, et al. How prevalent is vitamin B12 deficiency among vegetarians? Nutr Rev. 2013;71(2):110-7; Herrmann W, et al. Vitamin B-12 status of vegetarians. Serum B12 < 148 pmol/L (200 pg/mL) indicates deficiency, 148-221 pmol/L is borderline and warrants methylmalonic acid testing. EFSA sets an AI of 4.0 µg/d.',
};

// ---------------------------------------------------------------------------
// Thresholds and unit conversion
// ---------------------------------------------------------------------------

export const LAB_THRESHOLDS = {
  /** ADA prediabetes cut-off, %. */
  hba1cElevatedPercent: 5.7,
  hba1cDiabetesPercent: 6.5,
  /** mg/dL. */
  ldlElevatedMgDl: 130,
  ldlAboveOptimalMgDl: 100,
  /** mg/dL. */
  triglyceridesElevatedMgDl: 150,
  triglyceridesVeryHighMgDl: 500,
  /**
   * ng/mL (= µg/L). ACTION threshold for the dietary iron rule: WHO 2020 depleted
   * stores. Below this (with a normal hs-CRP) the iron target is raised.
   */
  ferritinDepletedNgMl: 15,
  /**
   * ng/mL (= µg/L). Upper edge of the REFERRAL-ONLY band. 15–30 is referred, not
   * acted on: the intervention literature (Rubeor 2018) found benefit trials
   * universally used <=20 µg/L, and 30 flags ~half of menstruating clients most
   * of whom would not benefit. Renamed from `ferritinLowNgMl` so no reader
   * assumes it is still an action threshold.
   */
  ferritinReferralBandNgMl: 30,
  /** mg/L. Above this, ferritin cannot be read as iron status. */
  hsCrpElevatedMgL: 3,
  /** pg/mL. */
  b12DeficientPgMl: 200,
  b12BorderlinePgMl: 300,
} as const;

export function hba1cToPercent(value: number, unit: 'percent' | 'mmol_per_mol'): number {
  // NGSP % = (IFCC mmol/mol / 10.929) + 2.15
  return unit === 'percent' ? value : round(value / 10.929 + 2.15, 2);
}
export function ldlToMgDl(value: number, unit: 'mg_per_dL' | 'mmol_per_L'): number {
  return unit === 'mg_per_dL' ? value : round(value * 38.67, 1);
}
export function triglyceridesToMgDl(value: number, unit: 'mg_per_dL' | 'mmol_per_L'): number {
  return unit === 'mg_per_dL' ? value : round(value * 88.57, 1);
}
export function ferritinToNgMl(value: number, _unit: 'ng_per_mL' | 'ug_per_L'): number {
  return value; // 1 ng/mL === 1 µg/L
}
export function b12ToPgMl(value: number, unit: 'pg_per_mL' | 'pmol_per_L'): number {
  return unit === 'pg_per_mL' ? value : round(value / 0.7378, 1);
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export interface LabContext {
  stats: BodyStats;
  dietPattern: DietPattern;
  /** Energy target, needed to express fiber and saturated-fat rules in grams. */
  energyKcal: number;
  /** Current iron target in mg, so the iron rule can raise rather than replace. */
  currentIronTargetMg: number;
  /** Current fiber target in g, same reason. */
  currentFiberTargetG: number;
}

/** Options the rest of the engine consumes, derived from the adjustments. */
export interface LabDrivenOptions {
  fiberMinGramsPerDay?: number;
  fiberReason?: string;
  solubleFiberGramsPerDay?: number;
  saturatedFatCapPercentOfEnergy?: number;
  preferLowGiBases: boolean;
  micronutrientOverrides: Partial<Record<MicronutrientKey, { value: number; reason: string }>>;
}

export function applyLabAdjustments(
  labs: LabMarker[] | undefined,
  ctx: LabContext,
): LabAdjustmentResult {
  const adjustments: LabAdjustment[] = [];
  const referrals: LabReferral[] = [];
  const ignoredUnconfirmed: LabMarker['marker'][] = [];

  if (!labs || labs.length === 0) {
    return { adjustments, referrals, ignoredUnconfirmed };
  }

  const confirmed = labs.filter((l) => {
    if (!l.confirmed) {
      ignoredUnconfirmed.push(l.marker);
      return false;
    }
    return true;
  });

  const find = <K extends LabMarker['marker']>(marker: K) =>
    confirmed.find((l) => l.marker === marker) as Extract<LabMarker, { marker: K }> | undefined;

  // -------------------------------------------------------------------------
  // RULE 1 — HbA1c elevated
  // -------------------------------------------------------------------------
  const hba1c = find('hba1c');
  if (hba1c) {
    const pct = hba1cToPercent(hba1c.value, hba1c.unit);
    if (pct >= LAB_THRESHOLDS.hba1cElevatedPercent) {
      const isDiabetesRange = pct >= LAB_THRESHOLDS.hba1cDiabetesPercent;
      const baseFiber = ctx.currentFiberTargetG;
      const raised = Math.max(baseFiber, isDiabetesRange ? 35 : 30);

      adjustments.push({
        kind: 'raise_fiber',
        marker: 'hba1c',
        message: `HbA1c ${pct}% (${isDiabetesRange ? 'diabetes range' : 'prediabetes range'}). Raise total fiber to at least ${raised} g/day.`,
        effect: { fiberGramsPerDay: raised, hba1cPercent: pct },
        derivation: derivation({
          what: 'Fiber target raised for elevated HbA1c',
          equation: `fiber_g = max(14 g/1,000 kcal target = ${round(baseFiber, 1)} g, ${isDiabetesRange ? 35 : 30} g)`,
          inputs: {
            hba1c_percent: pct,
            reportedUnit: hba1c.unit,
            threshold_percent: LAB_THRESHOLDS.hba1cElevatedPercent,
            baselineFiber_g: round(baseFiber, 1),
          },
          result: raised,
          citations: [ADA_STANDARDS, REYNOLDS_FIBER],
        }),
      });

      adjustments.push({
        kind: 'prefer_low_gi_bases',
        marker: 'hba1c',
        message:
          'Prefer low-glycaemic-index bases: intact whole grains (steel-cut oats, barley, farro, quinoa), legumes, and cooled-then-reheated potato/rice over milled flour products, instant grains and juice.',
        effect: { preferLowGiBases: true },
        derivation: derivation({
          what: 'Low-GI carbohydrate base preference for elevated HbA1c',
          equation: 'if HbA1c >= 5.7% then prefer low-GI carbohydrate bases',
          inputs: { hba1c_percent: pct },
          result: 'prefer_low_gi_bases',
          citations: [LOW_GI_META, ADA_STANDARDS],
          notes: [
            'This changes food selection, not macro numbers. GI is a property of the food as eaten, so it is actionable in a batch-cooking kitchen in a way that a numeric target is not.',
          ],
        }),
      });

      if (isDiabetesRange) {
        referrals.push({
          marker: 'hba1c',
          markerName: 'HbA1c',
          labFlag: hba1c.labFlag ?? 'high',
          reason: `HbA1c ${pct}% is in the diabetes range. Meal planning does not substitute for diagnosis and medical management; medication timing may also interact with meal composition.`,
        });
      }
    } else {
      passThrough(referrals, hba1c, `HbA1c ${pct}% is below the 5.7% action threshold; no dietary rule applied.`, false);
    }
  }

  // -------------------------------------------------------------------------
  // RULE 2 — LDL-C and/or triglycerides elevated
  // -------------------------------------------------------------------------
  const ldl = find('ldl_c');
  const tg = find('triglycerides');
  const ldlMgDl = ldl ? ldlToMgDl(ldl.value, ldl.unit) : null;
  const tgMgDl = tg ? triglyceridesToMgDl(tg.value, tg.unit) : null;
  const ldlHigh =
    ldlMgDl !== null && (ldlMgDl >= LAB_THRESHOLDS.ldlElevatedMgDl || ldl?.labFlag === 'high');
  const tgHigh =
    tgMgDl !== null && (tgMgDl >= LAB_THRESHOLDS.triglyceridesElevatedMgDl || tg?.labFlag === 'high');

  if (ldlHigh || tgHigh) {
    const marker = ldlHigh ? 'ldl_c' : 'triglycerides';
    const solubleTarget = 10; // g/day, upper end of the 5-10 g/d evidence band
    const inputs = {
      ldl_mg_dL: ldlMgDl,
      ldlThreshold_mg_dL: LAB_THRESHOLDS.ldlElevatedMgDl,
      triglycerides_mg_dL: tgMgDl,
      triglyceridesThreshold_mg_dL: LAB_THRESHOLDS.triglyceridesElevatedMgDl,
    };

    adjustments.push({
      kind: 'raise_soluble_fiber',
      marker,
      message: `Include at least ${solubleTarget} g/day of viscous soluble fiber (oat/barley beta-glucan, psyllium, legumes, pectin-rich fruit) within the total fiber target.`,
      effect: { solubleFiberGramsPerDay: solubleTarget },
      derivation: derivation({
        what: 'Soluble fiber component raised for dyslipidaemia',
        equation: 'solubleFiber_g = 10 g/d (top of the 2-10 g/d evidence band)',
        inputs,
        result: solubleTarget,
        citations: [BROWN_SOLUBLE_FIBER, REYNOLDS_FIBER],
        notes: [
          'Expect roughly a 5-10% LDL-C reduction from this alone; it is additive with the fat-quality shift, not a substitute for it.',
        ],
      }),
    });

    adjustments.push({
      kind: 'shift_fat_quality',
      marker,
      message:
        'Shift fat quality: replace saturated fat with polyunsaturated and monounsaturated sources (olive and canola oil, nuts, seeds, oily fish) rather than replacing fat with refined carbohydrate.',
      effect: { replaceSaturatedWith: 'PUFA_MUFA' },
      derivation: derivation({
        what: 'Fat-quality shift for dyslipidaemia',
        equation: 'replace saturated fat energy with PUFA/MUFA energy, holding total fat constant',
        inputs,
        result: 'shift_fat_quality',
        citations: [AHA_SACKS_2017],
        notes: [
          'The substitution matters more than the total: swapping saturated fat for refined carbohydrate does not reduce events, while swapping it for polyunsaturated fat does.',
        ],
      }),
    });

    const satCapPercent = 0.1;
    const satCapGrams = Math.round((satCapPercent * ctx.energyKcal) / 9);
    adjustments.push({
      kind: 'cap_saturated_fat',
      marker,
      message: `Cap saturated fat below 10% of energy = ${satCapGrams} g/day.`,
      effect: { saturatedFatCapPercentOfEnergy: satCapPercent, saturatedFatCapGrams: satCapGrams },
      derivation: derivation({
        what: 'Saturated fat cap for dyslipidaemia',
        equation: 'satFatCap_g = 0.10 x energyKcal / 9',
        inputs: { ...inputs, energy_kcal: ctx.energyKcal },
        result: satCapGrams,
        citations: [DGA_SAT_FAT, AHA_SACKS_2017],
        notes: [
          'DGA sets < 10% of energy. The AHA advises 5-6% specifically for LDL lowering; a clinician may tighten this cap, and the field is exposed for that reason.',
        ],
      }),
    });

    if (tgMgDl !== null && tgMgDl >= LAB_THRESHOLDS.triglyceridesVeryHighMgDl) {
      referrals.push({
        marker: 'triglycerides',
        markerName: 'Triglycerides',
        labFlag: tg?.labFlag ?? 'high',
        reason: `Triglycerides ${tgMgDl} mg/dL exceed 500 mg/dL, a pancreatitis risk. This needs medical management (which may include prescription-strength omega-3 at doses far above any food target) before diet alone is relied on.`,
      });
    }
  } else {
    if (ldl && !ldlHigh)
      passThrough(referrals, ldl, `LDL-C ${ldlMgDl} mg/dL is below the ${LAB_THRESHOLDS.ldlElevatedMgDl} mg/dL action threshold; no dietary rule applied.`, false);
    if (tg && !tgHigh)
      passThrough(referrals, tg, `Triglycerides ${tgMgDl} mg/dL are below the ${LAB_THRESHOLDS.triglyceridesElevatedMgDl} mg/dL action threshold; no dietary rule applied.`, false);
  }
  if (ldlMgDl !== null && !ldlHigh && ldlMgDl >= LAB_THRESHOLDS.ldlAboveOptimalMgDl) {
    referrals.push({
      marker: 'ldl_c',
      markerName: 'LDL-C',
      labFlag: ldl?.labFlag ?? 'unflagged',
      reason: `LDL-C ${ldlMgDl} mg/dL is above optimal (<100 mg/dL) but below this engine's action threshold of ${LAB_THRESHOLDS.ldlElevatedMgDl} mg/dL. Whether to act depends on total cardiovascular risk, which is a clinician's call.`,
    });
  }

  // -------------------------------------------------------------------------
  // RULE 3 — Ferritin, gated on hs-CRP
  // -------------------------------------------------------------------------
  const ferritin = find('ferritin');
  const crp = find('hs_crp');
  if (ferritin) {
    const ferritinValue = ferritinToNgMl(ferritin.value, ferritin.unit);
    const crpValue = crp ? crp.value : null;
    const crpElevated = crpValue !== null && crpValue >= LAB_THRESHOLDS.hsCrpElevatedMgL;
    const ferritinDepleted = ferritinValue < LAB_THRESHOLDS.ferritinDepletedNgMl; // < 15
    const belowReferralBand = ferritinValue < LAB_THRESHOLDS.ferritinReferralBandNgMl; // < 30

    if (!belowReferralBand) {
      // >= 30: no rule (handles the high-flag wording too).
      passThrough(
        referrals,
        ferritin,
        ferritin.labFlag === 'high'
          ? `Ferritin ${ferritinValue} ng/mL is flagged high. High ferritin can reflect iron overload, inflammation, liver disease or metabolic syndrome; no dietary rule is applied.`
          : `Ferritin ${ferritinValue} ng/mL is at or above the ${LAB_THRESHOLDS.ferritinReferralBandNgMl} ng/mL referral band; no iron adjustment.`,
        ferritin.labFlag === 'high',
      );
    } else if (crpElevated) {
      // --- The trap branch: ferritin is uninterpretable under inflammation ---
      // Checked before the value bands: inflammation confounds any ferritin < 30.
      adjustments.push({
        kind: 'no_dietary_rule',
        marker: 'ferritin',
        message: `Ferritin ${ferritinValue} ng/mL was drawn with hs-CRP ${crpValue} mg/L (elevated). Ferritin is an acute-phase reactant, so this value CANNOT be read as iron status and NO iron adjustment is made.`,
        effect: { ironTargetChanged: false, hsCrpMgL: crpValue! },
        derivation: derivation({
          what: 'Iron rule deliberately withheld: ferritin confounded by inflammation',
          equation: `if hs-CRP >= ${LAB_THRESHOLDS.hsCrpElevatedMgL} mg/L then ferritin is not iron status -> no dietary rule`,
          inputs: {
            ferritin_ng_mL: ferritinValue,
            hsCrp_mg_L: crpValue!,
            hsCrpThreshold_mg_L: LAB_THRESHOLDS.hsCrpElevatedMgL,
          },
          result: 'no_dietary_rule',
          citations: [WHO_FERRITIN_2020, CDC_AHA_CRP],
          notes: [
            'Inflammation raises ferritin independently of iron stores, so a low-but-not-very-low value under inflammation may still mean true deficiency, and a normal value may conceal it. WHO advises a higher threshold (< 70 µg/L) or concurrent CRP/AGP and soluble transferrin receptor measurement. The engine refuses to guess which case this is.',
          ],
        }),
      });
      referrals.push({
        marker: 'ferritin',
        markerName: 'Ferritin (with elevated hs-CRP)',
        labFlag: ferritin.labFlag ?? 'low',
        reason: `Ferritin ${ferritinValue} ng/mL cannot be interpreted with hs-CRP ${crpValue} mg/L. Iron status needs re-testing once inflammation resolves, or assessment via soluble transferrin receptor / a higher ferritin threshold.`,
      });
    } else if (ferritinDepleted && crpValue === null) {
      // < 15 but no CRP to rule out inflammation → fail closed, request CRP.
      adjustments.push({
        kind: 'no_dietary_rule',
        marker: 'ferritin',
        message: `Ferritin ${ferritinValue} ng/mL is low, but no hs-CRP was provided. Without it, ferritin cannot be read as iron status, so no iron adjustment is made.`,
        effect: { ironTargetChanged: false },
        derivation: derivation({
          what: 'Iron rule withheld: no hs-CRP to rule out inflammation',
          equation: `iron rule requires BOTH ferritin < ${LAB_THRESHOLDS.ferritinDepletedNgMl} ng/mL AND hs-CRP < ${LAB_THRESHOLDS.hsCrpElevatedMgL} mg/L`,
          inputs: { ferritin_ng_mL: ferritinValue, hsCrp_mg_L: null },
          result: 'no_dietary_rule',
          citations: [WHO_FERRITIN_2020],
        }),
      });
      referrals.push({
        marker: 'ferritin',
        markerName: 'Ferritin (no hs-CRP)',
        labFlag: ferritin.labFlag ?? 'low',
        reason: 'Request hs-CRP alongside ferritin so iron status can be interpreted.',
      });
    } else if (ferritinDepleted && crpValue !== null) {
      // --- The one branch with a dietary rule: < 15 with a normal hs-CRP ---
      // (crpValue is non-null and not elevated here: nulls and elevations were
      // caught above.)
      const raisedIron = round(ctx.currentIronTargetMg * 1.5, 1);
      adjustments.push({
        kind: 'raise_iron',
        marker: 'ferritin',
        message: `Ferritin ${ferritinValue} ng/mL with hs-CRP ${crpValue} mg/L (not inflamed): raise the iron target to ${raisedIron} mg/day.`,
        effect: { ironTargetMg: raisedIron, ferritinNgMl: ferritinValue, hsCrpMgL: crpValue },
        derivation: derivation({
          what: 'Iron target raised for uninflamed low ferritin',
          equation: 'iron_mg = currentIronTarget x 1.5, applied only when hs-CRP < 3 mg/L',
          inputs: {
            ferritin_ng_mL: ferritinValue,
            ferritinThreshold_ng_mL: LAB_THRESHOLDS.ferritinDepletedNgMl,
            hsCrp_mg_L: crpValue,
            hsCrpThreshold_mg_L: LAB_THRESHOLDS.hsCrpElevatedMgL,
            currentIronTarget_mg: ctx.currentIronTargetMg,
          },
          result: raisedIron,
          citations: [WHO_FERRITIN_2020],
          notes: [
            'The dietary target stays below the 45 mg/d UL. Replenishing depleted stores usually requires supplemental iron at doses a clinician chooses, which is why this rule also refers.',
          ],
        }),
      });

      adjustments.push({
        kind: 'iron_absorption_pairing',
        marker: 'ferritin',
        message:
          'Pair every iron-bearing meal with a vitamin C source (~50 mg: citrus, peppers, tomato, broccoli) and keep dairy/calcium supplements, tea and coffee at least 1-2 hours away from those meals.',
        effect: {
          vitaminCPerIronMealMg: 50,
          separateCalciumHours: 2,
          separateTanninsHours: 2,
        },
        derivation: derivation({
          what: 'Iron absorption pairing and inhibitor separation',
          equation:
            'co-ingest ~50 mg ascorbic acid with non-heme iron; separate calcium and polyphenol sources by 1-2 h',
          inputs: { ferritin_ng_mL: ferritinValue, hsCrp_mg_L: crpValue },
          result: 'iron_absorption_pairing',
          citations: [HALLBERG_ABSORPTION],
          notes: [
            'Ascorbic acid can double or triple non-heme iron absorption from a meal; tea polyphenols can cut it by more than half. In a batch-cooking model this is a recipe-pairing instruction, not a number.',
          ],
        }),
      });

      referrals.push({
        marker: 'ferritin',
        markerName: 'Ferritin',
        labFlag: ferritin.labFlag ?? 'low',
        reason: `Ferritin ${ferritinValue} ng/mL indicates depleted iron stores. Diet alone rarely refills stores; the cause of the deficiency (blood loss, malabsorption, coeliac disease) needs a clinician.`,
      });
    } else {
      // --- The 15–30 ng/mL referral band: refer, do NOT act ---
      // A normal hs-CRP is implied here (elevated CRP was caught above). Wording
      // must not imply deficiency: report the value, name the WHO threshold, refer.
      referrals.push({
        marker: 'ferritin',
        markerName: 'Ferritin',
        labFlag: ferritin.labFlag ?? 'normal',
        reason: `Ferritin ${ferritinValue} ng/mL is at or above the WHO depletion threshold of ${LAB_THRESHOLDS.ferritinDepletedNgMl} µg/L but below the ${LAB_THRESHOLDS.ferritinReferralBandNgMl} ng/mL sometimes flagged in practice. This engine makes no dietary change in this band; whether iron stores warrant action depends on symptoms and full iron studies, which is a clinician's call.`,
      });
    }
  }

  // hs-CRP on its own has no dietary rule in this engine.
  if (crp && !ferritin) {
    passThrough(
      referrals,
      crp,
      `hs-CRP ${crp.value} mg/L. This engine uses hs-CRP only to decide whether ferritin is interpretable; it carries no dietary rule of its own.`,
      crp.value >= LAB_THRESHOLDS.hsCrpElevatedMgL,
    );
  }

  // -------------------------------------------------------------------------
  // RULE 4 — B12 low in a vegetarian/vegan
  // -------------------------------------------------------------------------
  const b12 = find('vitamin_b12');
  if (b12) {
    const pgMl = b12ToPgMl(b12.value, b12.unit);
    const low = pgMl < LAB_THRESHOLDS.b12DeficientPgMl;
    const borderline = !low && pgMl < LAB_THRESHOLDS.b12BorderlinePgMl;
    const plantBased = ctx.dietPattern === 'vegetarian' || ctx.dietPattern === 'vegan';

    if (low && plantBased) {
      const raised = 4.0; // µg/d, EFSA AI — above the 2.4 µg RDA
      adjustments.push({
        kind: 'raise_b12',
        marker: 'vitamin_b12',
        message: `Serum B12 ${pgMl} pg/mL on a ${ctx.dietPattern} diet: raise the dietary B12 target to ${raised} µg/day from fortified foods, and refer for repletion dosing.`,
        effect: { b12TargetMcg: raised, serumB12PgMl: pgMl },
        derivation: derivation({
          what: 'B12 target raised for deficiency in a plant-based pattern',
          equation: 'if serum B12 < 200 pg/mL AND dietPattern in {vegetarian, vegan} then target = 4.0 µg/d',
          inputs: {
            serumB12_pg_mL: pgMl,
            reportedUnit: b12.unit,
            threshold_pg_mL: LAB_THRESHOLDS.b12DeficientPgMl,
            dietPattern: ctx.dietPattern,
            rda_mcg: 2.4,
          },
          result: raised,
          citations: [B12_VEGETARIAN],
          notes: [
            'Food cannot correct an established deficiency quickly: repletion uses 250-1,000 µg/d oral or intramuscular dosing, which is a prescribing decision. The raised food target is for maintenance after repletion.',
            'B12 has no UL, so raising the target carries no upper-limit risk.',
          ],
        }),
      });
      referrals.push({
        marker: 'vitamin_b12',
        markerName: 'Vitamin B12',
        labFlag: b12.labFlag ?? 'low',
        reason: `Serum B12 ${pgMl} pg/mL is deficient. Needs repletion dosing and a check for neurological signs; untreated B12 deficiency can cause irreversible neuropathy.`,
      });
    } else if (low && !plantBased) {
      // Explicit branch: low B12 on an omnivorous diet is not a dietary problem.
      adjustments.push({
        kind: 'no_dietary_rule',
        marker: 'vitamin_b12',
        message: `Serum B12 ${pgMl} pg/mL on a ${ctx.dietPattern} diet. Low B12 despite animal-food intake points to malabsorption (pernicious anaemia, atrophic gastritis, metformin or PPI use, post-bariatric anatomy), not intake. No dietary rule is applied.`,
        effect: { b12TargetChanged: false },
        derivation: derivation({
          what: 'B12 rule withheld: deficiency in an omnivore is a malabsorption question',
          equation: 'B12 rule requires low B12 AND a vegetarian/vegan pattern',
          inputs: { serumB12_pg_mL: pgMl, dietPattern: ctx.dietPattern },
          result: 'no_dietary_rule',
          citations: [B12_VEGETARIAN],
        }),
      });
      referrals.push({
        marker: 'vitamin_b12',
        markerName: 'Vitamin B12',
        labFlag: b12.labFlag ?? 'low',
        reason:
          'Low B12 with animal foods in the diet suggests malabsorption and needs a clinical workup (MMA, homocysteine, intrinsic factor antibodies).',
      });
    } else if (borderline) {
      passThrough(
        referrals,
        b12,
        `Serum B12 ${pgMl} pg/mL is borderline (200-300 pg/mL). Serum B12 is insensitive in this range; methylmalonic acid or holotranscobalamin resolves it. No dietary rule applied on a borderline value.`,
        true,
      );
    } else {
      passThrough(referrals, b12, `Serum B12 ${pgMl} pg/mL is within range; no adjustment.`, false);
    }
  }

  // -------------------------------------------------------------------------
  // EVERYTHING ELSE — pass through the lab's own flag, refer, no dietary rule.
  // -------------------------------------------------------------------------
  for (const lab of confirmed) {
    if (lab.marker !== 'other') continue;
    adjustments.push({
      kind: 'no_dietary_rule',
      marker: 'other',
      message: `${lab.name}: ${lab.value} ${lab.unit}${lab.labFlag ? ` (lab flag: ${lab.labFlag})` : ''}. This engine has no evidence-based dietary rule for this marker.`,
      derivation: derivation({
        what: 'Pass-through marker',
        equation: 'no rule; pass the lab\'s own flag through and refer',
        inputs: { name: lab.name, value: lab.value, unit: lab.unit, labFlag: lab.labFlag ?? 'unflagged' },
        result: 'no_dietary_rule',
        citations: [
          {
            source: 'Engine policy',
            reference:
              'Only four marker-driven dietary rules have direct food-level outcome evidence (HbA1c/fiber, LDL-C and triglycerides/soluble fiber and fat quality, uninflamed low ferritin/iron, B12 in plant-based patterns). Acting on other markers would be personalisation theatre.',
          },
        ],
      }),
    });
    referrals.push({
      marker: 'other',
      markerName: lab.name,
      labFlag: lab.labFlag ?? 'unflagged',
      reason:
        'No evidence-based dietary rule exists for this marker in this engine. Interpretation and any action belong with the ordering clinician.',
    });
  }

  return { adjustments, referrals, ignoredUnconfirmed };
}

/**
 * Fold the adjustments into the option bag the macro/micro modules consume.
 * Multiple adjustments touching the same field take the most protective value.
 */
export function labDrivenOptions(result: LabAdjustmentResult): LabDrivenOptions {
  const out: LabDrivenOptions = { preferLowGiBases: false, micronutrientOverrides: {} };
  for (const adj of result.adjustments) {
    const e = adj.effect ?? {};
    if (typeof e.fiberGramsPerDay === 'number') {
      out.fiberMinGramsPerDay = Math.max(out.fiberMinGramsPerDay ?? 0, e.fiberGramsPerDay);
      out.fiberReason = adj.message;
    }
    if (typeof e.solubleFiberGramsPerDay === 'number') {
      out.solubleFiberGramsPerDay = Math.max(
        out.solubleFiberGramsPerDay ?? 0,
        e.solubleFiberGramsPerDay,
      );
    }
    if (typeof e.saturatedFatCapPercentOfEnergy === 'number') {
      out.saturatedFatCapPercentOfEnergy = Math.min(
        out.saturatedFatCapPercentOfEnergy ?? 1,
        e.saturatedFatCapPercentOfEnergy,
      );
    }
    if (e.preferLowGiBases === true) out.preferLowGiBases = true;
    if (typeof e.ironTargetMg === 'number') {
      out.micronutrientOverrides.iron = { value: e.ironTargetMg, reason: adj.message };
    }
    if (typeof e.b12TargetMcg === 'number') {
      out.micronutrientOverrides.vitamin_b12 = { value: e.b12TargetMcg, reason: adj.message };
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function derivation(d: Omit<Derivation, 'notes'> & { notes?: string[] }): Derivation {
  return d;
}

function passThrough(
  referrals: LabReferral[],
  lab: LabMarker,
  reason: string,
  refer: boolean,
): void {
  if (!refer) return;
  referrals.push({
    marker: lab.marker,
    markerName: lab.marker,
    labFlag: lab.labFlag ?? 'unflagged',
    reason,
  });
}

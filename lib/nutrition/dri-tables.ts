/**
 * Dietary Reference Intake table, transcribed by hand.
 *
 * EVERY ROW CARRIES ITS OWN SOURCE CITATION. If you change a number, change the
 * citation with it. Values are for non-pregnant, non-lactating people; the
 * engine refuses pregnancy/lactation upstream (see energy.ts).
 *
 * THE TWO UL TRAPS — read before touching `ulValue` / `ulAppliesTo`:
 *
 *  1. MAGNESIUM. The UL of 350 mg/day applies ONLY to magnesium from dietary
 *     supplements and medications. It is LOWER than the RDA (400-420 mg for
 *     men) because the adverse effect it is based on is osmotic diarrhoea from
 *     pharmacological magnesium salts. Compared against food magnesium it fires
 *     on almost every well-fed client — a pure false alarm.
 *
 *  2. FOLATE. The UL of 1,000 µg/day applies ONLY to synthetic folic acid from
 *     fortified foods and supplements. The adverse effect it is based on is
 *     masking of vitamin B12 deficiency anaemia, which food folate does not do.
 *     The FNB explicitly set no UL for folate from food.
 *
 * Both are encoded in `ulAppliesTo` and enforced in micros.ts.
 */

import { DriRow, MicronutrientKey, Sex, UlScope } from './types';

const ODS = (nutrient: string) =>
  `NIH Office of Dietary Supplements, ${nutrient} Fact Sheet for Health Professionals (transcribing the IOM/NASEM DRI tables)`;

/**
 * Rows are matched on nutrient, sex ('any' matches both) and age band
 * [minAgeYears, maxAgeYears).
 */
export const DRI_TABLE: DriRow[] = [
  // -------------------------------------------------------------------------
  // IRON — RDA. UL applies to TOTAL intake (food + supplements): the adverse
  // effect (GI distress, and acute toxicity at high doses) is not source-specific.
  // -------------------------------------------------------------------------
  {
    nutrient: 'iron',
    sex: 'male',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 11,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 45,
    ulAppliesTo: 'total',
    citation: `IOM 2001, DRIs for Vitamin A, Vitamin K, Arsenic, Boron, Chromium, Copper, Iodine, Iron... — via ${ODS('Iron')}`,
  },
  {
    nutrient: 'iron',
    sex: 'female',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 15,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 45,
    ulAppliesTo: 'total',
    citation: `IOM 2001 DRI (iron) — via ${ODS('Iron')}`,
    notes: ['Higher than the male value because of menstrual iron losses.'],
  },
  {
    nutrient: 'iron',
    sex: 'male',
    minAgeYears: 19,
    maxAgeYears: Infinity,
    value: 8,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 45,
    ulAppliesTo: 'total',
    citation: `IOM 2001 DRI (iron) — via ${ODS('Iron')}`,
  },
  {
    nutrient: 'iron',
    sex: 'female',
    minAgeYears: 19,
    maxAgeYears: 51,
    value: 18,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 45,
    ulAppliesTo: 'total',
    citation: `IOM 2001 DRI (iron) — via ${ODS('Iron')}`,
    notes: [
      'Assumes menstruation. Post-hysterectomy or amenorrhoeic clients are closer to the 8 mg adult value; the engine cannot know this, so it flags rather than assumes.',
    ],
  },
  {
    nutrient: 'iron',
    sex: 'female',
    minAgeYears: 51,
    maxAgeYears: Infinity,
    value: 8,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 45,
    ulAppliesTo: 'total',
    citation: `IOM 2001 DRI (iron), post-menopausal band — via ${ODS('Iron')}`,
  },

  // -------------------------------------------------------------------------
  // MAGNESIUM — TRAP 1. UL is SUPPLEMENTAL ONLY and is below the RDA.
  // -------------------------------------------------------------------------
  {
    nutrient: 'magnesium',
    sex: 'male',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 410,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 350,
    ulAppliesTo: 'supplemental_only',
    citation: `IOM 1997, DRIs for Calcium, Phosphorus, Magnesium, Vitamin D, and Fluoride — via ${ODS('Magnesium')}`,
  },
  {
    nutrient: 'magnesium',
    sex: 'female',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 360,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 350,
    ulAppliesTo: 'supplemental_only',
    citation: `IOM 1997 DRI (magnesium) — via ${ODS('Magnesium')}`,
  },
  {
    nutrient: 'magnesium',
    sex: 'male',
    minAgeYears: 19,
    maxAgeYears: 31,
    value: 400,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 350,
    ulAppliesTo: 'supplemental_only',
    citation: `IOM 1997 DRI (magnesium) — via ${ODS('Magnesium')}`,
    notes: ['UL (350 mg) is BELOW the RDA (400 mg) because it covers only supplemental magnesium.'],
  },
  {
    nutrient: 'magnesium',
    sex: 'male',
    minAgeYears: 31,
    maxAgeYears: Infinity,
    value: 420,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 350,
    ulAppliesTo: 'supplemental_only',
    citation: `IOM 1997 DRI (magnesium) — via ${ODS('Magnesium')}`,
  },
  {
    nutrient: 'magnesium',
    sex: 'female',
    minAgeYears: 19,
    maxAgeYears: 31,
    value: 310,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 350,
    ulAppliesTo: 'supplemental_only',
    citation: `IOM 1997 DRI (magnesium) — via ${ODS('Magnesium')}`,
  },
  {
    nutrient: 'magnesium',
    sex: 'female',
    minAgeYears: 31,
    maxAgeYears: Infinity,
    value: 320,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 350,
    ulAppliesTo: 'supplemental_only',
    citation: `IOM 1997 DRI (magnesium) — via ${ODS('Magnesium')}`,
  },

  // -------------------------------------------------------------------------
  // VITAMIN D — RDA in µg (1 µg = 40 IU). UL applies to total intake.
  // -------------------------------------------------------------------------
  {
    nutrient: 'vitamin_d',
    sex: 'any',
    minAgeYears: 14,
    maxAgeYears: 71,
    value: 15,
    unit: 'mcg',
    basis: 'RDA',
    ulValue: 100,
    ulAppliesTo: 'total',
    citation: `IOM 2011, DRIs for Calcium and Vitamin D — via ${ODS('Vitamin D')}`,
    notes: [
      '15 µg = 600 IU; UL 100 µg = 4,000 IU.',
      'The RDA assumes minimal sun exposure, by design of the 2011 committee.',
    ],
  },
  {
    nutrient: 'vitamin_d',
    sex: 'any',
    minAgeYears: 71,
    maxAgeYears: Infinity,
    value: 20,
    unit: 'mcg',
    basis: 'RDA',
    ulValue: 100,
    ulAppliesTo: 'total',
    citation: `IOM 2011 DRI (vitamin D), 71+ y band — via ${ODS('Vitamin D')}`,
    notes: ['20 µg = 800 IU. Raised at 71+ for fracture risk.'],
  },

  // -------------------------------------------------------------------------
  // VITAMIN B12 — RDA. No UL established (no observed adverse effects from food
  // or supplements in healthy people).
  // -------------------------------------------------------------------------
  {
    nutrient: 'vitamin_b12',
    sex: 'any',
    minAgeYears: 14,
    maxAgeYears: Infinity,
    value: 2.4,
    unit: 'mcg',
    basis: 'RDA',
    ulValue: null,
    ulAppliesTo: null,
    citation: `IOM 1998, DRIs for Thiamin, Riboflavin, Niacin, Vitamin B6, Folate, Vitamin B12... — via ${ODS('Vitamin B12')}`,
    notes: [
      'IOM advises adults over 50 to obtain most B12 from fortified foods or supplements because 10-30% have food-bound B12 malabsorption (atrophic gastritis).',
    ],
  },

  // -------------------------------------------------------------------------
  // OMEGA-3 EPA+DHA — no US DRI exists (the IOM set an AI for ALA only). This
  // row is expert guidance, flagged as such so nobody mistakes it for an RDA.
  // -------------------------------------------------------------------------
  {
    nutrient: 'omega3_epa_dha',
    sex: 'any',
    minAgeYears: 14,
    maxAgeYears: Infinity,
    value: 500,
    unit: 'mg',
    basis: 'expert_guidance_no_DRI',
    ulValue: 3000,
    ulAppliesTo: 'total',
    citation:
      'EFSA NDA Panel 2010 (AI 250 mg/d EPA+DHA for adults); AHA guidance of 2 servings of fatty fish per week (~250-500 mg/d); FDA advises total EPA+DHA intake not exceed 3 g/d, of which no more than 2 g/d from supplements; EFSA 2012 found supplemental EPA+DHA up to 5 g/d does not raise safety concerns.',
    notes: [
      'No IOM/NASEM RDA or AI exists for EPA+DHA. The 500 mg/d target is the upper end of the 250-500 mg/d consensus range; 250 mg/d is the EFSA AI.',
      'The 3,000 mg "UL" is FDA guidance, not a NASEM Tolerable Upper Intake Level.',
    ],
  },

  // -------------------------------------------------------------------------
  // ZINC — RDA. UL applies to total intake (copper antagonism).
  // -------------------------------------------------------------------------
  {
    nutrient: 'zinc',
    sex: 'male',
    minAgeYears: 14,
    maxAgeYears: Infinity,
    value: 11,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 40,
    ulAppliesTo: 'total',
    citation: `IOM 2001 DRI (zinc) — via ${ODS('Zinc')}`,
  },
  {
    nutrient: 'zinc',
    sex: 'female',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 9,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 34,
    ulAppliesTo: 'total',
    citation: `IOM 2001 DRI (zinc), 14-18 y female band (UL 34 mg) — via ${ODS('Zinc')}`,
  },
  {
    nutrient: 'zinc',
    sex: 'female',
    minAgeYears: 19,
    maxAgeYears: Infinity,
    value: 8,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 40,
    ulAppliesTo: 'total',
    citation: `IOM 2001 DRI (zinc) — via ${ODS('Zinc')}`,
  },

  // -------------------------------------------------------------------------
  // CALCIUM — RDA. UL applies to total intake and STEPS DOWN with age.
  // -------------------------------------------------------------------------
  {
    nutrient: 'calcium',
    sex: 'any',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 1300,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 3000,
    ulAppliesTo: 'total',
    citation: `IOM 2011 DRI (calcium), 14-18 y — via ${ODS('Calcium')}`,
  },
  {
    nutrient: 'calcium',
    sex: 'any',
    minAgeYears: 19,
    maxAgeYears: 51,
    value: 1000,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 2500,
    ulAppliesTo: 'total',
    citation: `IOM 2011 DRI (calcium), 19-50 y — via ${ODS('Calcium')}`,
  },
  {
    nutrient: 'calcium',
    sex: 'male',
    minAgeYears: 51,
    maxAgeYears: 71,
    value: 1000,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 2000,
    ulAppliesTo: 'total',
    citation: `IOM 2011 DRI (calcium), men 51-70 y — via ${ODS('Calcium')}`,
  },
  {
    nutrient: 'calcium',
    sex: 'female',
    minAgeYears: 51,
    maxAgeYears: Infinity,
    value: 1200,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 2000,
    ulAppliesTo: 'total',
    citation: `IOM 2011 DRI (calcium), women 51+ y — via ${ODS('Calcium')}`,
    notes: ['Raised at menopause for accelerated bone loss.'],
  },
  {
    nutrient: 'calcium',
    sex: 'male',
    minAgeYears: 71,
    maxAgeYears: Infinity,
    value: 1200,
    unit: 'mg',
    basis: 'RDA',
    ulValue: 2000,
    ulAppliesTo: 'total',
    citation: `IOM 2011 DRI (calcium), men 71+ y — via ${ODS('Calcium')}`,
  },

  // -------------------------------------------------------------------------
  // FOLATE — TRAP 2. RDA is in µg DFE (dietary folate equivalents); the UL is
  // in µg of SYNTHETIC FOLIC ACID only. Different units, different scope.
  // -------------------------------------------------------------------------
  {
    nutrient: 'folate',
    sex: 'any',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 400,
    unit: 'mcg_DFE',
    basis: 'RDA',
    ulValue: 800,
    ulAppliesTo: 'synthetic_only',
    citation: `IOM 1998 DRI (folate), 14-18 y UL 800 µg folic acid — via ${ODS('Folate')}`,
  },
  {
    nutrient: 'folate',
    sex: 'any',
    minAgeYears: 19,
    maxAgeYears: Infinity,
    value: 400,
    unit: 'mcg_DFE',
    basis: 'RDA',
    ulValue: 1000,
    ulAppliesTo: 'synthetic_only',
    citation: `IOM 1998 DRI (folate) — via ${ODS('Folate')}`,
    notes: [
      'UL of 1,000 µg applies ONLY to synthetic folic acid from fortified food and supplements. The FNB set no UL for food folate: the UL exists because folic acid can mask the anaemia of B12 deficiency while neurological damage progresses.',
      '1 µg folic acid taken with food = 1.7 µg DFE; 1 µg on an empty stomach = 2.0 µg DFE.',
    ],
  },

  // -------------------------------------------------------------------------
  // POTASSIUM — AI, revised downward by NASEM in 2019 (was 4,700 mg). No UL.
  // -------------------------------------------------------------------------
  {
    nutrient: 'potassium',
    sex: 'male',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 3000,
    unit: 'mg',
    basis: 'AI',
    ulValue: null,
    ulAppliesTo: null,
    citation: `NASEM 2019, DRIs for Sodium and Potassium — via ${ODS('Potassium')}`,
  },
  {
    nutrient: 'potassium',
    sex: 'female',
    minAgeYears: 14,
    maxAgeYears: 19,
    value: 2300,
    unit: 'mg',
    basis: 'AI',
    ulValue: null,
    ulAppliesTo: null,
    citation: `NASEM 2019 DRI (potassium) — via ${ODS('Potassium')}`,
  },
  {
    nutrient: 'potassium',
    sex: 'male',
    minAgeYears: 19,
    maxAgeYears: Infinity,
    value: 3400,
    unit: 'mg',
    basis: 'AI',
    ulValue: null,
    ulAppliesTo: null,
    citation: `NASEM 2019 DRI (potassium) — via ${ODS('Potassium')}`,
    notes: [
      'NASEM 2019 found insufficient evidence for a UL. This does NOT apply to clients with impaired potassium excretion (CKD, potassium-sparing diuretics, ACE inhibitors/ARBs) — those are a physician referral, not a target.',
    ],
  },
  {
    nutrient: 'potassium',
    sex: 'female',
    minAgeYears: 19,
    maxAgeYears: Infinity,
    value: 2600,
    unit: 'mg',
    basis: 'AI',
    ulValue: null,
    ulAppliesTo: null,
    citation: `NASEM 2019 DRI (potassium) — via ${ODS('Potassium')}`,
  },
];

export const ALL_MICRONUTRIENTS: MicronutrientKey[] = [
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

/** Lookup with an explicit failure rather than a silent default. */
export function findDriRow(
  nutrient: MicronutrientKey,
  sex: Sex,
  ageYears: number,
): DriRow | undefined {
  return DRI_TABLE.find(
    (row) =>
      row.nutrient === nutrient &&
      (row.sex === 'any' || row.sex === sex) &&
      ageYears >= row.minAgeYears &&
      ageYears < row.maxAgeYears,
  );
}

/** Human-readable description of what a UL is compared against. */
export const UL_SCOPE_EXPLANATION: Record<UlScope, string> = {
  total: 'all sources combined (food + fortification + supplements)',
  supplemental_only:
    'supplements and medications ONLY — the nutrient as it occurs in food is not counted against this UL',
  synthetic_only:
    'the synthetic form from fortified foods and supplements ONLY — naturally occurring food folate is not counted against this UL',
};

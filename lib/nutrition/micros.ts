/**
 * Micronutrient targets and Tolerable Upper Intake Level logic.
 *
 * The whole point of this file is the `ulAppliesTo` distinction. A UL is not a
 * number you compare total intake against — it is a number attached to a
 * specific *source scope*, and two of the nine nutrients here have a scope that
 * is not "total":
 *
 *   magnesium -> supplemental_only  (UL 350 mg is BELOW the RDA of 400-420 mg)
 *   folate    -> synthetic_only     (UL 1,000 µg is folic acid, not food folate)
 *
 * Comparing food magnesium against 350 mg, or food folate against 1,000 µg,
 * generates a warning for a large share of perfectly healthy clients. That is
 * how a safety feature becomes noise that users learn to dismiss.
 */

import { round } from './energy';
import { DRI_TABLE, ALL_MICRONUTRIENTS, findDriRow, UL_SCOPE_EXPLANATION } from './dri-tables';
import {
  BodyStats,
  Citation,
  DietPattern,
  MicronutrientKey,
  MicronutrientTarget,
  NutrientIntakeSplit,
  ScreenAnswer,
  UlAssessment,
} from './types';

/** Non-menstruating adult iron RDA, mg (IOM 2001) — the male / post-menopausal value. */
export const NON_MENSTRUATING_IRON_MG = 8;

export const IOM_VEGETARIAN_BIOAVAILABILITY: Citation = {
  source: 'IOM',
  reference:
    'Institute of Medicine. 2001. DRIs for Vitamin A, Vitamin K, ... Iron, ... and Zinc. The iron requirement for vegetarians is approximately 1.8 times that of non-vegetarians because of the lower bioavailability of non-heme iron; zinc requirements may be up to 50% greater where diets are high in phytate.',
};

/** Bioavailability multipliers applied to the DRI for plant-based patterns. */
export const DIET_PATTERN_MULTIPLIERS: Partial<
  Record<MicronutrientKey, Partial<Record<DietPattern, number>>>
> = {
  iron: { vegetarian: 1.8, vegan: 1.8 },
  zinc: { vegetarian: 1.5, vegan: 1.5 },
};

/**
 * Plant-pattern adequacy notes for vegans/vegetarians. Exported so claims.ts can
 * render the SAME sentence as a `diet_pattern` MicroClaim without a second copy
 * that could drift — referenced both here (the derivation notes below) and there.
 */
export const PLANT_PATTERN_NOTES = {
  omega3_epa_dha:
    'No dietary EPA/DHA in this pattern. ALA -> EPA conversion is roughly 5-10% and ALA -> DHA under 1%, so meet this target with an algal-oil source rather than assuming flax/chia covers it.',
  vitamin_b12:
    'B12 occurs naturally only in animal foods. This target must be met from fortified foods or a supplement; the RDA itself is unchanged.',
} as const satisfies Partial<Record<MicronutrientKey, string>>;

export interface MicronutrientOptions {
  dietPattern?: DietPattern;
  /** Absolute overrides produced by lab adjustments, in the row's unit. */
  overrides?: Partial<Record<MicronutrientKey, { value: number; reason: string }>>;
  /**
   * Menstruation answer. An explicit 'no' drops a female of
   * menstruating age from the 18 mg iron RDA to the 8 mg non-menstruating value;
   * 'yes'/'not_sure'/absent keep 18 mg (the risk-averse default).
   */
  menstruates?: ScreenAnswer;
}

export function computeMicronutrientTargets(
  stats: BodyStats,
  options: MicronutrientOptions = {},
): MicronutrientTarget[] {
  const dietPattern = options.dietPattern ?? 'omnivore';
  return ALL_MICRONUTRIENTS.map((nutrient) =>
    computeMicronutrientTarget(nutrient, stats, dietPattern, options.overrides?.[nutrient], options.menstruates),
  );
}

export function computeMicronutrientTarget(
  nutrient: MicronutrientKey,
  stats: BodyStats,
  dietPattern: DietPattern = 'omnivore',
  override?: { value: number; reason: string },
  menstruates?: ScreenAnswer,
): MicronutrientTarget {
  const row = findDriRow(nutrient, stats.sex, stats.ageYears);
  if (!row) {
    throw new Error(
      `No DRI row for ${nutrient}, ${stats.sex}, age ${stats.ageYears}. The table covers ages 14+; younger clients need the paediatric DRI tables.`,
    );
  }

  const notes: string[] = [];
  let value = row.value;

  // Iron: the female 19-51 DRI (18 mg) assumes menstruation. An explicit "no"
  // applies the 8 mg non-menstruating RDA; the multiplier below then scales that
  // base for a plant-based pattern. Applied BEFORE the multiplier for that reason.
  const ironMenstruationBand =
    nutrient === 'iron' && stats.sex === 'female' && stats.ageYears >= 19 && stats.ageYears < 51;
  if (ironMenstruationBand) {
    if (menstruates === 'no') {
      value = NON_MENSTRUATING_IRON_MG;
      notes.push(
        `Client reports not menstruating: the non-menstruating adult iron RDA (${NON_MENSTRUATING_IRON_MG} mg, IOM 2001) applies rather than the 18 mg menstruating value.`,
      );
    } else {
      notes.push(
        `The 18 mg iron value assumes menstruation (menstruation answer: ${menstruates ?? 'unanswered'}); an explicit "no" would apply the 8 mg non-menstruating RDA.`,
      );
    }
  }

  // The DRI base after any menstruation adjustment, before the diet multiplier —
  // this is what the equation should show (8, not 18, for a non-menstruating female).
  const baseValue = value;
  const multiplier = DIET_PATTERN_MULTIPLIERS[nutrient]?.[dietPattern];
  if (multiplier) {
    value = round(value * multiplier, 1);
    notes.push(
      `x${multiplier} for a ${dietPattern} pattern: ${nutrient === 'iron' ? 'non-heme iron is absorbed at roughly half the rate of heme iron' : 'phytate in whole grains and legumes inhibits zinc absorption'} (IOM 2001).`,
    );
  }
  if (nutrient === 'omega3_epa_dha' && (dietPattern === 'vegan' || dietPattern === 'vegetarian')) {
    notes.push(PLANT_PATTERN_NOTES.omega3_epa_dha);
  }
  if (nutrient === 'vitamin_b12' && (dietPattern === 'vegan' || dietPattern === 'vegetarian')) {
    notes.push(PLANT_PATTERN_NOTES.vitamin_b12);
  }

  if (override) {
    notes.push(`Overridden to ${override.value} ${row.unit}: ${override.reason}`);
    value = override.value;
  }

  return {
    nutrient,
    targetValue: value,
    unit: row.unit,
    basis: row.basis,
    ulValue: row.ulValue,
    ulAppliesTo: row.ulAppliesTo,
    derivation: {
      what: `${nutrient} daily target`,
      equation: multiplier
        ? `target = ${baseValue} ${row.unit} x ${multiplier} (${dietPattern} bioavailability)`
        : `target = DRI(${row.basis}) for ${row.sex} aged ${row.minAgeYears}-${row.maxAgeYears === Infinity ? '+' : row.maxAgeYears} y`,
      inputs: {
        nutrient,
        sex: stats.sex,
        age_y: stats.ageYears,
        dietPattern,
        driValue: row.value,
        baseAfterMenstruation: baseValue,
        driBasis: row.basis,
        bioavailabilityMultiplier: multiplier ?? 1,
        ulValue: row.ulValue,
        ulAppliesTo: row.ulAppliesTo,
        overridden: override ? override.reason : false,
      },
      result: `${value} ${row.unit}`,
      citations: [
        { source: 'DRI table row', reference: row.citation },
        ...(multiplier ? [IOM_VEGETARIAN_BIOAVAILABILITY] : []),
      ],
      notes: [
        row.ulValue === null
          ? 'No Tolerable Upper Intake Level has been established for this nutrient.'
          : `UL ${row.ulValue} ${row.unit}, applied to ${UL_SCOPE_EXPLANATION[row.ulAppliesTo!]}.`,
        ...(row.notes ?? []),
        ...notes,
      ],
    },
  };
}

/**
 * Compare an intake against the UL using the correct source scope.
 *
 * `intake.fromFood` is naturally occurring nutrient from unfortified food.
 * `intake.fromFortification` is the synthetic form added to foods.
 * `intake.fromSupplements` is supplements and medications.
 *
 * Scope handling:
 *   total             -> food + fortification + supplements
 *   supplemental_only -> supplements only (magnesium)
 *   synthetic_only    -> fortification + supplements (folic acid)
 */
export function assessUpperLimit(
  nutrient: MicronutrientKey,
  stats: BodyStats,
  intake: NutrientIntakeSplit,
): UlAssessment {
  const row = findDriRow(nutrient, stats.sex, stats.ageYears);
  if (!row) throw new Error(`No DRI row for ${nutrient}, ${stats.sex}, age ${stats.ageYears}.`);

  const food = intake.fromFood ?? 0;
  const supplements = intake.fromSupplements ?? 0;
  const fortification = intake.fromFortification ?? 0;
  const total = food + supplements + fortification;

  let compared: number;
  let scopeNote: string;
  switch (row.ulAppliesTo) {
    case 'supplemental_only':
      compared = supplements;
      scopeNote = `Compared ${compared} ${row.unit} of SUPPLEMENTAL ${nutrient} against the UL. The ${food} ${row.unit} from food is deliberately excluded: the UL is derived from osmotic diarrhoea caused by pharmacological magnesium salts, an effect food magnesium does not produce. Total intake here is ${total} ${row.unit}, which is NOT the number to compare.`;
      break;
    case 'synthetic_only':
      compared = supplements + fortification;
      scopeNote = `Compared ${compared} ${row.unit} of SYNTHETIC folic acid (fortification + supplements) against the UL. The ${food} ${row.unit} of naturally occurring food folate is deliberately excluded: the UL exists because folic acid can mask B12-deficiency anaemia, and the FNB set no UL for food folate. Total intake here is ${total} ${row.unit}, which is NOT the number to compare.`;
      break;
    case 'total':
      compared = total;
      scopeNote = `Compared total intake from all sources (${food} food + ${fortification} fortification + ${supplements} supplements) against the UL.`;
      break;
    default:
      compared = total;
      scopeNote = 'No UL established; nothing to compare against.';
  }

  const status: UlAssessment['status'] =
    row.ulValue === null ? 'no_ul_established' : compared > row.ulValue ? 'exceeds_ul' : 'within_ul';

  return {
    nutrient,
    unit: row.unit,
    comparedIntake: round(compared, 2),
    ulValue: row.ulValue,
    ulAppliesTo: row.ulAppliesTo,
    status,
    derivation: {
      what: `${nutrient} upper-limit assessment`,
      equation:
        row.ulAppliesTo === null
          ? 'no UL established'
          : `compare ${row.ulAppliesTo === 'total' ? 'food + fortification + supplements' : row.ulAppliesTo === 'supplemental_only' ? 'supplements only' : 'fortification + supplements'} against UL ${row.ulValue} ${row.unit}`,
      inputs: {
        fromFood: food,
        fromFortification: fortification,
        fromSupplements: supplements,
        totalIntake: round(total, 2),
        comparedIntake: round(compared, 2),
        ulValue: row.ulValue,
        ulAppliesTo: row.ulAppliesTo,
      },
      result: status,
      citations: [{ source: 'DRI table row', reference: row.citation }],
      notes: [scopeNote],
    },
  };
}

/** Every row in the table, for a "show your sources" screen. */
export function driTableSnapshot(): {
  nutrient: MicronutrientKey;
  rows: number;
  ulScopes: string[];
}[] {
  return ALL_MICRONUTRIENTS.map((nutrient) => {
    const rows = DRI_TABLE.filter((r) => r.nutrient === nutrient);
    return {
      nutrient,
      rows: rows.length,
      ulScopes: Array.from(new Set(rows.map((r) => r.ulAppliesTo ?? 'no_ul'))),
    };
  });
}

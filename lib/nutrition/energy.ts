/**
 * Energy: NASEM 2023 Estimated Energy Requirement (EER) + PAL selection.
 *
 * WHY NASEM 2023 AND NOT MIFFLIN-ST JEOR / HARRIS-BENEDICT
 * -------------------------------------------------------
 * Mifflin-St Jeor and Harris-Benedict predict *resting* metabolic rate and are
 * then multiplied by a made-up "activity factor". The 2023 DRI equations are
 * fitted directly to total energy expenditure measured by doubly-labelled water
 * in the DLW database, with the activity level built into the coefficient set.
 * They therefore predict the quantity we actually want (total daily energy),
 * and they come with a published prediction error we can surface honestly.
 *
 * Source: National Academies of Sciences, Engineering, and Medicine. 2023.
 * Dietary Reference Intakes for Energy. Washington, DC: The National Academies
 * Press. https://doi.org/10.17226/26818 — equations Table 5-16 (adults),
 * Table 5-15 (children/adolescents), SEPV Table 5-8.
 * Equation coefficients cross-checked against Health Canada's DRI tables:
 * https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/equations-estimate-energy-requirement.html
 */

import {
  BodyStats,
  Citation,
  Derivation,
  Derived,
  EnergyTarget,
  Goal,
  PalCategory,
  Sex,
  TrainingLoad,
  UnsupportedClientError,
  WearableActivity,
} from './types';

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

export const NASEM_2023: Citation = {
  source: 'NASEM',
  reference:
    'National Academies of Sciences, Engineering, and Medicine. 2023. Dietary Reference Intakes for Energy. Washington, DC: The National Academies Press. Tables 5-8, 5-15, 5-16.',
  url: 'https://doi.org/10.17226/26818',
};

export const HEALTH_CANADA_EER_TABLES: Citation = {
  source: 'Health Canada',
  reference:
    'Dietary reference intakes tables: Equations to estimate energy requirement (transcription of the 2023 NASEM equations, incl. PA CAT PAL ranges).',
  url: 'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/equations-estimate-energy-requirement.html',
};

export const WEARABLE_ERROR_CITATION: Citation = {
  source: 'Validation literature',
  reference:
    'Consumer wearable energy-expenditure validation studies report mean absolute percentage errors of roughly 27–93% against indirect calorimetry / doubly-labelled water (e.g. Shcherbina et al. 2017 J Pers Med; Fuller et al. 2020 JMIR mHealth uHealth systematic review). Step counts and exercise minutes validate far better than energy estimates.',
};

export const TUDOR_LOCKE_STEPS: Citation = {
  source: 'Tudor-Locke & Bassett',
  reference:
    'Tudor-Locke C, Bassett DR. How many steps/day are enough? Sports Med. 2004;34(1):1-8 — step-defined activity categories.',
};

export const AINSWORTH_COMPENDIUM: Citation = {
  source: 'Compendium of Physical Activities',
  reference:
    'Ainsworth BE, et al. 2011 Compendium of Physical Activities. Med Sci Sports Exerc. 2011;43(8):1575-81 — MET values used to convert workout minutes to energy cost.',
};

// ---------------------------------------------------------------------------
// EER coefficient tables (verbatim transcription)
// ---------------------------------------------------------------------------

interface EerCoefficients {
  intercept: number;
  age: number;
  heightCm: number;
  weightKg: number;
}

type PalCoefficientSet = Record<PalCategory, EerCoefficients>;

/**
 * Adults 19+ years, males. NASEM 2023 Table 5-16.
 * EER = intercept + (age coef x age) + (height coef x cm) + (weight coef x kg)
 */
export const EER_ADULT_MALE: PalCoefficientSet = {
  // EER = 753.07 - (10.83 x age) + (6.50 x height) + (14.10 x weight)
  inactive: { intercept: 753.07, age: -10.83, heightCm: 6.5, weightKg: 14.1 },
  // EER = 581.47 - (10.83 x age) + (8.30 x height) + (14.94 x weight)
  low_active: { intercept: 581.47, age: -10.83, heightCm: 8.3, weightKg: 14.94 },
  // EER = 1,004.82 - (10.83 x age) + (6.52 x height) + (15.91 x weight)
  active: { intercept: 1004.82, age: -10.83, heightCm: 6.52, weightKg: 15.91 },
  // EER = -517.88 - (10.83 x age) + (15.61 x height) + (19.11 x weight)
  very_active: { intercept: -517.88, age: -10.83, heightCm: 15.61, weightKg: 19.11 },
};

/** Adults 19+ years, females. NASEM 2023 Table 5-16. */
export const EER_ADULT_FEMALE: PalCoefficientSet = {
  // EER = 584.90 - (7.01 x age) + (5.72 x height) + (11.71 x weight)
  inactive: { intercept: 584.9, age: -7.01, heightCm: 5.72, weightKg: 11.71 },
  // EER = 575.77 - (7.01 x age) + (6.60 x height) + (12.14 x weight)
  low_active: { intercept: 575.77, age: -7.01, heightCm: 6.6, weightKg: 12.14 },
  // EER = 710.25 - (7.01 x age) + (6.54 x height) + (12.34 x weight)
  active: { intercept: 710.25, age: -7.01, heightCm: 6.54, weightKg: 12.34 },
  // EER = 511.83 - (7.01 x age) + (9.07 x height) + (12.56 x weight)
  very_active: { intercept: 511.83, age: -7.01, heightCm: 9.07, weightKg: 12.56 },
};

/** Boys 3–18 years. NASEM 2023 Table 5-15. Energy deposition added separately. */
export const EER_CHILD_MALE: PalCoefficientSet = {
  inactive: { intercept: -447.51, age: 3.68, heightCm: 13.01, weightKg: 13.15 },
  low_active: { intercept: 19.12, age: 3.68, heightCm: 8.62, weightKg: 20.28 },
  active: { intercept: -388.19, age: 3.68, heightCm: 12.66, weightKg: 20.46 },
  very_active: { intercept: -671.75, age: 3.68, heightCm: 15.38, weightKg: 23.25 },
};

/** Girls 3–18 years. NASEM 2023 Table 5-15. Energy deposition added separately. */
export const EER_CHILD_FEMALE: PalCoefficientSet = {
  inactive: { intercept: 55.59, age: -22.25, heightCm: 8.43, weightKg: 17.07 },
  low_active: { intercept: -297.54, age: -22.25, heightCm: 12.77, weightKg: 14.73 },
  active: { intercept: -189.55, age: -22.25, heightCm: 11.74, weightKg: 18.34 },
  very_active: { intercept: -709.59, age: -22.25, heightCm: 18.22, weightKg: 14.25 },
};

/**
 * Energy deposition (growth) term for children/adolescents, kcal/day.
 * NASEM 2023 Table 5-15.
 */
export function energyDepositionKcal(sex: Sex, ageYears: number): number {
  if (ageYears >= 19) return 0;
  if (sex === 'male') {
    if (ageYears < 4) return 20;
    if (ageYears < 9) return 15;
    if (ageYears < 14) return 25;
    return 20; // 14 to <19
  }
  if (ageYears < 9) return 15; // 3 to <9
  if (ageYears < 14) return 30;
  return 20; // 14 to <19
}

/**
 * Standard error of the predicted value, kcal/day. NASEM 2023 Table 5-8.
 * This is the *individual* prediction error and is why this engine reports an
 * interval. Across all life stages NASEM's SEPVs run from about 96 kcal/d
 * (infants) to 342 kcal/d (adult men); for the groups supported here they are
 * 221–342 kcal/d.
 */
export function sepvKcal(sex: Sex, ageYears: number): number {
  if (ageYears >= 19) return sex === 'male' ? 342 : 241;
  return sex === 'male' ? 258 : 221; // boys / girls 3–18 y
}

/**
 * PAL category boundaries, NASEM 2023 Dietary Reference Intakes for Energy:
 * adults from Tables 7-9 / 7-10 (footnote d), children from Table 7-7. The report
 * defines the four categories as APPROXIMATE QUARTILES of the PAL distributions
 * among age groups of doubly-labelled-water participants — distribution quartiles,
 * not fixed physiological cut-points. NASEM itself notes that assigning an
 * individual's category from readily-available measures (step counts,
 * questionnaires) correlates only weakly with DLW PAL. Ranges are [lower, upper).
 *
 * OPEN: neither verified against the printed
 * table so NOT changed: a footnote-d reading gives the adult active cut as 1.69
 * (here 1.68, a 0.01 discrepancy across sources), and the 14-19 row may be meant
 * to align with the adult row rather than differ from it.
 */
export const PAL_BOUNDARIES: {
  minAge: number;
  maxAge: number;
  lowActive: number;
  active: number;
  veryActive: number;
  max: number;
}[] = [
  { minAge: 3, maxAge: 9, lowActive: 1.31, active: 1.44, veryActive: 1.59, max: 2.5 },
  { minAge: 9, maxAge: 14, lowActive: 1.44, active: 1.59, veryActive: 1.77, max: 2.5 },
  { minAge: 14, maxAge: 19, lowActive: 1.56, active: 1.73, veryActive: 1.92, max: 2.5 },
  { minAge: 19, maxAge: Infinity, lowActive: 1.53, active: 1.68, veryActive: 1.85, max: 2.5 },
];

// ---------------------------------------------------------------------------
// PAL estimation from wearable behaviour counts
// ---------------------------------------------------------------------------

/**
 * Constants for the behaviour-count -> PAL model.
 *
 * The model is deliberately transparent rather than a fitted black box, because
 * its only job is to pick one of four coarse buckets:
 *
 *   PAL = BMR(1.00) + TEF(0.14) + unmeasured NEAT(0.20)
 *         + step activity / BMR + workout activity / BMR
 */
export const PAL_MODEL = {
  /** BMR (1.00) + thermic effect of food (~10% of TEE ~= 0.14 x BMR). */
  restingPlusTefPal: 1.14,
  /** Non-ambulatory, non-exercise activity a step counter cannot see. */
  unmeasuredNeatPal: 0.2,
  /**
   * Free-living PAL slope per observed step.
   *
   * This is NOT the locomotor energy cost of a step. That value is ~3.7e-4
   * cal/kg/step (0.48 cal/kg/km net walking cost, ~1,300 steps/km) and it is the
   * WRONG number for this model. This is the reduced-form free-living slope of
   * PAL per observed step — roughly TWICE the locomotor cost — because
   * non-locomotor activity co-varies with step count (Kumahara/Tanaka: ~10,000
   * free-living steps -> PAL 1.73, while locomotor-only in a calorimeter needs
   * ~24,000 steps for the same PAL). DO NOT "correct" this to the locomotor value:
   * doing so reinstates the systematic PAL under-estimation / underfeeding bug.
   *
   * Algebraically this is a step-scaled NEAT term folded into the slope — that is
   * where a future non-linear model (NEAT as a function of steps) would attach.
   */
  freeLivingPalSlopePerStep: 8.0e-4,
  /** Resting energy per kg per day, used only as the PAL denominator. */
  restingKcalPerKgPerDay: { male: 23, female: 21 } as Record<Sex, number>,
  /** Net (above-rest) MET cost of a workout minute by intensity. */
  /**
   * Net METs above rest: light ~3 gross (walking, mobility), moderate ~6
   * (brisk walking, general resistance training), vigorous ~9.5 (running
   * 8-10 km/h, hard cycling, circuit work) per the 2011 Compendium.
   */
  netMetByIntensity: { light: 2, moderate: 5, vigorous: 8.5 },
  /** Steps generated per minute of ambulatory training, for de-duplication. */
  stepsPerMinuteByIntensity: { light: 100, moderate: 120, vigorous: 150 },
  /** Steps above this are treated as sensor error and clamped. */
  maxPlausibleDailySteps: 40000,
} as const;

/**
 * Estimate PAL from steps and workout minutes, then map to the NASEM category.
 *
 * !!! This function must never be given a wearable "active calories" figure.
 * !!! Those carry 27–93% error (see WEARABLE_ERROR_CITATION) and would push
 * !!! that error straight into the energy target. Behaviour counts are used
 * !!! only to choose among four buckets, a decision that tolerates large
 * !!! counting error.
 */
export function selectPalCategory(
  stats: BodyStats,
  activity: WearableActivity,
): Derived<{ category: PalCategory; estimatedPal: number }> {
  const notes: string[] = [];
  const restingPerKg = PAL_MODEL.restingKcalPerKgPerDay[stats.sex];

  let steps = Math.max(0, activity.avgDailySteps || 0);
  if (steps > PAL_MODEL.maxPlausibleDailySteps) {
    notes.push(
      `Step count ${steps}/day exceeds the plausible ceiling; clamped to ${PAL_MODEL.maxPlausibleDailySteps}.`,
    );
    steps = PAL_MODEL.maxPlausibleDailySteps;
  }
  if (activity.observationDays !== undefined && activity.observationDays < 7) {
    notes.push(
      `Activity averaged over only ${activity.observationDays} day(s); PAL category is low-confidence until >= 7 days are available.`,
    );
  }

  const workout = activity.workouts;
  const workoutMinutesPerDay = workout ? Math.max(0, workout.minutesPerWeek) / 7 : 0;
  const netMet = workout ? PAL_MODEL.netMetByIntensity[workout.intensity] : 0;

  // De-duplicate: ambulatory training also shows up in the step count.
  let ambulatoryStepsPerDay = 0;
  if (workout && workout.mostlyAmbulatory) {
    ambulatoryStepsPerDay =
      workoutMinutesPerDay * PAL_MODEL.stepsPerMinuteByIntensity[workout.intensity];
    if (ambulatoryStepsPerDay > 0) {
      notes.push(
        `Subtracted ~${Math.round(ambulatoryStepsPerDay)} steps/day attributable to ambulatory training so the same movement is not counted twice.`,
      );
    }
  }
  const nonWorkoutSteps = Math.max(0, steps - ambulatoryStepsPerDay);

  const stepKcalPerKg = nonWorkoutSteps * PAL_MODEL.freeLivingPalSlopePerStep;
  const workoutKcalPerKg = netMet * (workoutMinutesPerDay / 60);

  const stepPal = stepKcalPerKg / restingPerKg;
  const workoutPal = workoutKcalPerKg / restingPerKg;

  const rawPal =
    PAL_MODEL.restingPlusTefPal + PAL_MODEL.unmeasuredNeatPal + stepPal + workoutPal;
  const estimatedPal = Math.min(2.5, Math.max(1.0, round(rawPal, 3)));
  if (rawPal > 2.5) {
    notes.push('Estimated PAL exceeded the NASEM ceiling of 2.50 and was clamped.');
  }

  const bounds =
    PAL_BOUNDARIES.find((b) => stats.ageYears >= b.minAge && stats.ageYears < b.maxAge) ??
    PAL_BOUNDARIES[PAL_BOUNDARIES.length - 1];

  let category: PalCategory = 'inactive';
  if (estimatedPal >= bounds.veryActive) category = 'very_active';
  else if (estimatedPal >= bounds.active) category = 'active';
  else if (estimatedPal >= bounds.lowActive) category = 'low_active';

  return {
    value: { category, estimatedPal },
    derivation: {
      what: 'Physical activity level (PAL) category from wearable behaviour counts',
      equation:
        'PAL = 1.14 (BMR + TEF) + 0.20 (unmeasured NEAT) + (nonWorkoutSteps x 8.0e-4 free-living PAL slope) / restingKcalPerKg + (netMET x workoutHoursPerDay) / restingKcalPerKg; category from NASEM PA CAT ranges',
      inputs: {
        avgDailySteps_steps: steps,
        ambulatoryWorkoutSteps_steps: round(ambulatoryStepsPerDay, 0),
        nonWorkoutSteps_steps: round(nonWorkoutSteps, 0),
        workoutMinutesPerDay_min: round(workoutMinutesPerDay, 1),
        workoutIntensity: workout ? workout.intensity : 'none',
        netMet_met: netMet,
        restingKcalPerKgPerDay_kcal: restingPerKg,
        stepPalContribution: round(stepPal, 3),
        workoutPalContribution: round(workoutPal, 3),
        palCategoryLowerBounds: `low_active>=${bounds.lowActive}, active>=${bounds.active}, very_active>=${bounds.veryActive}`,
      },
      result: `${category} (PAL ${estimatedPal})`,
      citations: [NASEM_2023, HEALTH_CANADA_EER_TABLES, AINSWORTH_COMPENDIUM, TUDOR_LOCKE_STEPS, WEARABLE_ERROR_CITATION],
      notes: [
        'Wearable "active calorie" / "calories burned" values are NEVER used: validation studies put their error at 27-93%. Only step counts and workout minutes (behaviour counts, which validate well) feed this model, and only to pick one of four coarse PAL buckets.',
        ...notes,
      ],
    },
  };
}

export const ACSM_AND_2016: Citation = {
  source: 'Academy of Nutrition and Dietetics / DC / ACSM',
  reference:
    'Thomas DT, Erdman KA, Burke LM. Position of the Academy of Nutrition and Dietetics, Dietitians of Canada, and the American College of Sports Medicine: Nutrition and Athletic Performance. Med Sci Sports Exerc. 2016;48(3):543-568.',
  url: 'https://pubmed.ncbi.nlm.nih.gov/26891166/',
};

/** Training load band for carbohydrate prescription, from the same behaviour counts. */
export function selectTrainingLoad(activity: WearableActivity): Derived<TrainingLoad> {
  const workout = activity.workouts;
  const minutesPerDay = workout ? Math.max(0, workout.minutesPerWeek) / 7 : 0;
  const intensity = workout ? workout.intensity : 'light';
  const steps = Math.max(0, activity.avgDailySteps || 0);

  // ACSM/Academy bands are expressed as hours per day of moderate-to-high
  // intensity exercise. Light-intensity sessions are counted at half weight.
  const effectiveHoursPerDay = (minutesPerDay / 60) * (intensity === 'light' ? 0.5 : 1);

  let load: TrainingLoad;
  if (effectiveHoursPerDay >= 4) load = 'very_high';
  else if (effectiveHoursPerDay >= 1) load = 'high';
  else if (effectiveHoursPerDay >= 0.5 || steps >= 12000) load = 'moderate';
  else load = 'light';

  return {
    value: load,
    derivation: {
      what: 'Training-load band for carbohydrate prescription',
      equation:
        'effectiveHoursPerDay = (workoutMinutesPerWeek / 7 / 60) x (light ? 0.5 : 1); >=4h very_high, >=1h high, >=0.5h or >=12,000 steps moderate, else light',
      inputs: {
        workoutMinutesPerWeek_min: workout ? workout.minutesPerWeek : 0,
        intensity,
        avgDailySteps_steps: steps,
        effectiveHoursPerDay_h: round(effectiveHoursPerDay, 2),
      },
      result: load,
      citations: [ACSM_AND_2016],
      notes: [
        'Bands mirror the ACSM/Academy of Nutrition and Dietetics carbohydrate table (light: low-intensity/skill; moderate: ~1 h/d; high: 1-3 h/d; very high: 4-5 h/d).',
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Body composition & exercise energy (for energy availability)
// ---------------------------------------------------------------------------

export const JANMAHASATIAN_2005: Citation = {
  source: 'Janmahasatian et al.',
  reference:
    'Janmahasatian S, Duffull SB, Ash S, Ward LC, Byrne NM, Green B. Quantification of lean bodyweight. Clin Pharmacokinet. 2005;44(10):1051-1065. Fat-free mass from total body weight, BMI and sex, fitted to fat-free mass across a wide BMI range.',
  url: 'https://doi.org/10.2165/00003088-200544100-00004',
};

/**
 * Estimated fat-free (lean) mass, kg — the denominator of energy availability.
 *
 * Energy availability is defined PER kg fat-free mass, and the 30 cal/kg FFM/d
 * review trigger is meaningless against total body weight (it would flag almost
 * everyone). Baseline does not ask clients for body-fat percentage — most do not
 * know it, and a "known" value usually came from a consumer scale with large
 * error. The Janmahasatian 2005 equation needs only sex, weight and BMI, all of
 * which BodyStats already carries:
 *
 *   male:   LBM = (9270 x WT) / (6680 + 216 x BMI)
 *   female: LBM = (9270 x WT) / (8780 + 244 x BMI)
 *
 * This is an ESTIMATE. That is exactly why an energy-availability shortfall
 * routes to human review rather than silently adjusting the plan.
 */
export function leanBodyMassKg(stats: BodyStats): Derived<number> {
  const heightM = stats.heightCm / 100;
  const bmi = stats.weightKg / (heightM * heightM);
  const numerator = 9270 * stats.weightKg;
  const denominator = stats.sex === 'male' ? 6680 + 216 * bmi : 8780 + 244 * bmi;
  const lbm = numerator / denominator;
  return {
    value: round(lbm, 1),
    derivation: {
      what: 'Estimated fat-free (lean) body mass',
      equation:
        'LBM = (9270 x weightKg) / ((sex=male ? 6680 : 8780) + (sex=male ? 216 : 244) x BMI); BMI = weightKg / heightM^2',
      inputs: {
        sex: stats.sex,
        weight_kg: stats.weightKg,
        heightCm: stats.heightCm,
        bmi: round(bmi, 1),
      },
      result: round(lbm, 1),
      citations: [JANMAHASATIAN_2005],
      notes: [
        'An estimate from sex, weight and BMI, not a measurement. Energy availability computed from it is a review trigger, never a silent auto-adjustment.',
      ],
    },
  };
}

/**
 * Estimated exercise energy expenditure, cal/day — the subtrahend in energy
 * availability (EA = (intake - EEE) / FFM).
 *
 * Uses the SAME behaviour-count basis as the PAL model: the net-above-rest MET
 * cost of workout minutes. It NEVER uses a wearable "active calories" figure
 * (27-93% error; see the WearableActivity `never` fields).
 * Net MET x workout hours x body weight gives net kcal, because 1 MET is
 * ~1 kcal/kg/hour and the resting baseline is already excluded by using NET METs.
 */
export function exerciseEnergyExpenditureKcal(
  stats: BodyStats,
  activity: WearableActivity,
): Derived<number> {
  const workout = activity.workouts;
  const minutesPerDay = workout ? Math.max(0, workout.minutesPerWeek) / 7 : 0;
  const netMet = workout ? PAL_MODEL.netMetByIntensity[workout.intensity] : 0;
  const hoursPerDay = minutesPerDay / 60;
  const eee = netMet * hoursPerDay * stats.weightKg;
  return {
    value: round(eee, 0),
    derivation: {
      what: 'Exercise energy expenditure from workout behaviour counts',
      equation:
        'EEE = netMET(intensity) x (workoutMinutesPerWeek / 7 / 60) x weightKg; 1 MET ~= 1 kcal/kg/h, net of rest',
      inputs: {
        workoutMinutesPerWeek_min: workout ? workout.minutesPerWeek : 0,
        intensity: workout ? workout.intensity : 'none',
        netMet_met: netMet,
        weight_kg: stats.weightKg,
      },
      result: round(eee, 0),
      citations: [AINSWORTH_COMPENDIUM, WEARABLE_ERROR_CITATION],
      notes: [
        'Behaviour counts only. Wearable "active calorie" figures are never used; only workout minutes and intensity, mapped to a net MET cost.',
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// EER
// ---------------------------------------------------------------------------

/**
 * NASEM 2023 EER — the energy intake predicted to maintain current weight.
 * Returns a point estimate; the interval is applied by `computeEnergyTarget`.
 */
export function estimatedEnergyRequirement(
  stats: BodyStats,
  pal: PalCategory,
): Derived<number> {
  assertSupportedLifeStage(stats);

  const isAdult = stats.ageYears >= 19;
  const table = isAdult
    ? stats.sex === 'male'
      ? EER_ADULT_MALE
      : EER_ADULT_FEMALE
    : stats.sex === 'male'
      ? EER_CHILD_MALE
      : EER_CHILD_FEMALE;

  const c = table[pal];
  const deposition = energyDepositionKcal(stats.sex, stats.ageYears);
  const raw =
    c.intercept +
    c.age * stats.ageYears +
    c.heightCm * stats.heightCm +
    c.weightKg * stats.weightKg +
    deposition;
  const eer = Math.round(raw);

  const sign = (n: number) => (n < 0 ? '-' : '+');
  const equation =
    `EER = ${c.intercept} ${sign(c.age)} (${Math.abs(c.age)} x age) ` +
    `${sign(c.heightCm)} (${Math.abs(c.heightCm)} x height_cm) ` +
    `${sign(c.weightKg)} (${Math.abs(c.weightKg)} x weight_kg)` +
    (deposition ? ` + ${deposition} (energy deposition for growth)` : '');

  return {
    value: eer,
    derivation: {
      what: 'NASEM 2023 Estimated Energy Requirement (weight maintenance)',
      equation,
      inputs: {
        sex: stats.sex,
        age_y: stats.ageYears,
        height_cm: stats.heightCm,
        weight_kg: stats.weightKg,
        palCategory: pal,
        lifeStage: isAdult ? 'adult 19+ y' : 'child/adolescent 3-18 y',
        energyDeposition_kcal: deposition,
        unrounded_kcal: round(raw, 2),
      },
      result: eer,
      citations: [NASEM_2023, HEALTH_CANADA_EER_TABLES],
      notes: [
        'Not Mifflin-St Jeor and not Harris-Benedict: those predict resting metabolic rate and require an invented activity multiplier. The NASEM equations are fitted to doubly-labelled-water total energy expenditure with activity level built into the coefficient set.',
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Goal adjustment
// ---------------------------------------------------------------------------

/** kcal per kg of body-mass change, used only for goal deltas and feedback. */
export const ENERGY_PER_KG_BODY_MASS = 7700;

export const DEFAULT_RATES: Record<string, number> = {
  fat_loss: -0.5,
  muscle_gain: 0.25,
};

export const ENERGY_FLOOR_KCAL: Record<Sex, number> = { male: 1500, female: 1200 };

export const GOAL_CITATIONS: Citation[] = [
  {
    source: 'Academy of Nutrition and Dietetics',
    reference:
      'Raynor HA, Champagne CM. Position of the Academy of Nutrition and Dietetics: Interventions for the Treatment of Overweight and Obesity in Adults. J Acad Nutr Diet. 2016;116(1):129-147 — 500-750 kcal/d deficit; minimum intakes of 1,200 kcal/d (women) and 1,500 kcal/d (men).',
  },
  {
    source: 'IOC',
    reference:
      'Mountjoy M, et al. IOC consensus statement on Relative Energy Deficiency in Sport (REDs). Br J Sports Med. 2023;57:1073-1097 — low energy availability risk when energy intake is chronically suppressed.',
  },
];

/**
 * Compose EER + PAL + goal into the reported energy target interval.
 *
 * The interval is the NASEM standard error of the predicted value, not a
 * confidence interval on the mean: an individual's true requirement sits within
 * roughly +/- 1 SEPV of the prediction. Reporting a single number would imply a
 * precision the science does not have. `reconcileWeeklyEnergy()` is what turns
 * this estimate into a measurement.
 */
export function computeEnergyTarget(
  stats: BodyStats,
  goal: Goal,
  activity: WearableActivity,
): EnergyTarget {
  const palResult = selectPalCategory(stats, activity);
  const eer = estimatedEnergyRequirement(stats, palResult.value.category);
  const sepv = sepvKcal(stats.sex, stats.ageYears);

  const maintenance = eer.value;
  const notes: string[] = [];

  let targetRate = 0;
  if (goal.kind === 'fat_loss') {
    targetRate = goal.targetRateKgPerWeek ?? DEFAULT_RATES.fat_loss;
    if (targetRate > 0) targetRate = -targetRate; // normalise sign
    const maxLoss = -0.01 * stats.weightKg; // 1% body weight per week
    if (targetRate < maxLoss) {
      notes.push(
        `Requested loss rate ${targetRate} kg/wk exceeds 1% of body weight per week; limited to ${round(maxLoss, 2)} kg/wk to protect lean mass.`,
      );
      targetRate = maxLoss;
    }
  } else if (goal.kind === 'muscle_gain') {
    targetRate = goal.targetRateKgPerWeek ?? DEFAULT_RATES.muscle_gain;
    if (targetRate < 0) targetRate = Math.abs(targetRate);
    const maxGain = 0.005 * stats.weightKg; // 0.5% body weight per week
    if (targetRate > maxGain) {
      notes.push(
        `Requested gain rate ${targetRate} kg/wk exceeds 0.5% of body weight per week; limited to ${round(maxGain, 2)} kg/wk because surplus beyond this is stored mostly as fat.`,
      );
      targetRate = maxGain;
    }
  }

  let delta = (targetRate * ENERGY_PER_KG_BODY_MASS) / 7;

  // Cap the deficit/surplus as a fraction of maintenance.
  const maxDeficit = -0.25 * maintenance;
  const maxSurplus = 0.2 * maintenance;
  if (delta < maxDeficit) {
    notes.push(
      `Deficit capped at 25% of maintenance (${Math.round(-maxDeficit)} kcal/d) rather than ${Math.round(-delta)} kcal/d.`,
    );
    delta = maxDeficit;
  }
  if (delta > maxSurplus) {
    notes.push(`Surplus capped at 20% of maintenance (${Math.round(maxSurplus)} kcal/d).`);
    delta = maxSurplus;
  }

  let target = Math.round(maintenance + delta);
  const floor = ENERGY_FLOOR_KCAL[stats.sex];
  if (stats.ageYears >= 19 && target < floor) {
    notes.push(
      `Computed target ${target} kcal/d is below the ${floor} kcal/d floor for ${stats.sex} adults; raised to the floor. A deficit this large should be supervised (REDs / micronutrient adequacy risk).`,
    );
    target = floor;
  }

  const goalDerivation: Derivation = {
    what: 'Goal adjustment applied to maintenance energy',
    equation:
      'targetKcal = EER + (targetRateKgPerWeek x 7700 kcal/kg / 7 d), bounded to [-25%, +20%] of maintenance and to the adult energy floor',
    inputs: {
      goal: goal.kind,
      maintenance_kcal: maintenance,
      targetRate_kg_per_week: round(targetRate, 3),
      energyPerKg_kcal: ENERGY_PER_KG_BODY_MASS,
      delta_kcal_per_day: Math.round(delta),
      floor_kcal: floor,
    },
    result: target,
    citations: GOAL_CITATIONS,
    notes: [
      'The 7,700 kcal/kg constant is a first approximation (Wishnofsky) and is known to over-predict long-run loss; it is used here only to size an initial offset and to scale bounded feedback corrections, never as a prediction of future weight.',
      ...notes,
    ],
  };

  const intervalDerivation: Derivation = {
    what: 'Energy target interval',
    equation: 'targetLow = target - SEPV; targetHigh = target + SEPV',
    inputs: {
      target_kcal: target,
      sepv_kcal: sepv,
      sepvBasis: stats.ageYears >= 19 ? `${stats.sex} 19+ y` : `${stats.sex} 3-18 y`,
    },
    result: `${target - sepv}-${target + sepv} kcal/d`,
    citations: [NASEM_2023],
    notes: [
      'NASEM publishes a standard error of the predicted value of 221-342 kcal/d for these life stages (96-342 kcal/d across all life stages including infants). A point estimate would overstate the precision of any prediction equation; the weekly reconciliation narrows it with the individual client\'s own data.',
    ],
  };

  return {
    maintenanceKcal: maintenance,
    targetKcal: target,
    targetLowKcal: target - sepv,
    targetHighKcal: target + sepv,
    sepvKcal: sepv,
    palCategory: palResult.value.category,
    estimatedPal: palResult.value.estimatedPal,
    derivations: [palResult.derivation, eer.derivation, goalDerivation, intervalDerivation],
  };
}

// ---------------------------------------------------------------------------
// Guards & helpers
// ---------------------------------------------------------------------------

export function assertSupportedLifeStage(stats: BodyStats): void {
  if (stats.pregnancyStatus && stats.pregnancyStatus !== 'none') {
    throw new UnsupportedClientError(
      `Pregnancy status "${stats.pregnancyStatus}" requires the NASEM pregnancy/lactation EER equations, which need gestational week and pre-pregnancy BMI and are not implemented here`,
      'refer to a registered dietitian or the client\'s prenatal care team',
    );
  }
  if (stats.ageYears < 3) {
    throw new UnsupportedClientError(
      'Clients under 3 years use the infant/toddler EER equations, which are not implemented here',
      'refer to a paediatric dietitian',
    );
  }
  if (!Number.isFinite(stats.heightCm) || stats.heightCm <= 0) {
    throw new UnsupportedClientError('Height must be a positive number of centimetres', 'check intake data');
  }
  if (!Number.isFinite(stats.weightKg) || stats.weightKg <= 0) {
    throw new UnsupportedClientError('Weight must be a positive number of kilograms', 'check intake data');
  }
}

export function round(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

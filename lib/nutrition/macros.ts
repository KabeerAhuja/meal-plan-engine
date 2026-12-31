/**
 * Macronutrients: protein, fat, carbohydrate, fiber.
 *
 * Allocation order, and why:
 *   1. PROTEIN first. It is the macro with the strongest goal-dependent
 *      evidence and the one that determines whether a client keeps lean mass.
 *   2. FAT second, to its evidence-based floor or the default share.
 *   3. CARBOHYDRATE as the remainder, then checked against the ACSM/Academy
 *      g/kg band for the client's training load. If the remainder falls below
 *      the band, fat is walked back toward its floor before the shortfall is
 *      reported — a low-carb prescription for a high-training-load client is a
 *      performance problem, not a preference.
 *   4. FIBER from energy, 14 g per 1,000 kcal.
 */

import { ACSM_AND_2016, round } from './energy';
import {
  BodyStats,
  CarbTarget,
  Citation,
  Derivation,
  FatTarget,
  FiberTarget,
  Goal,
  MacroTargets,
  ProteinTarget,
  TrainingLoad,
} from './types';

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

export const ISSN_PROTEIN_2017: Citation = {
  source: 'ISSN',
  reference:
    'Jäger R, et al. International Society of Sports Nutrition Position Stand: protein and exercise. J Int Soc Sports Nutr. 2017;14:20. Positions: 1.4-2.0 g/kg/d for most exercising individuals; 0.25 g/kg/meal (or 20-40 g absolute) to maximise the anabolic response; higher intakes (2-3x the RDA) during hypocaloric periods to preserve lean mass; intakes >3.0 g/kg/d have not shown harm in healthy resistance-trained adults.',
  url: 'https://doi.org/10.1186/s12970-017-0177-8',
};

export const IOM_MACRO_2005: Citation = {
  source: 'IOM',
  reference:
    'Institute of Medicine. 2005. DRIs for Energy, Carbohydrate, Fiber, Fat, Fatty Acids, Cholesterol, Protein, and Amino Acids. Protein RDA 0.8 g/kg/d; AMDR protein 10-35%, fat 20-35%, carbohydrate 45-65% of energy; carbohydrate RDA 130 g/d (brain glucose requirement); total fiber AI 14 g per 1,000 kcal.',
  url: 'https://doi.org/10.17226/10490',
};

export const PROT_AGE_2013: Citation = {
  source: 'PROT-AGE / ESPEN',
  reference:
    'Bauer J, et al. Evidence-based recommendations for optimal dietary protein intake in older people: a position paper from the PROT-AGE Study Group. J Am Med Dir Assoc. 2013;14(8):542-559 — 1.0-1.2 g/kg/d for healthy older adults, ~25-30 g protein (about 0.4 g/kg) per meal to overcome anabolic resistance.',
};

export const HELMS_2014: Citation = {
  source: 'Helms et al.',
  reference:
    'Helms ER, Zinn C, Rowlands DS, Brown SR. A systematic review of dietary protein during caloric restriction in resistance-trained lean athletes. Int J Sport Nutr Exerc Metab. 2014;24(2):127-138 — 2.3-3.1 g/kg fat-free mass during energy restriction.',
};

// ---------------------------------------------------------------------------
// Protein
// ---------------------------------------------------------------------------

/** g/kg/day bands by goal: [low, target, high]. */
export const PROTEIN_BANDS: Record<Goal['kind'], [number, number, number]> = {
  // Energy restriction: preserving lean mass requires the top of the range.
  fat_loss: [1.6, 2.0, 2.4],
  muscle_gain: [1.6, 1.8, 2.2],
  body_recomposition: [1.8, 2.2, 2.7],
  // Endurance athletes need less per kg than strength athletes but more than RDA.
  endurance_performance: [1.2, 1.4, 1.6],
  maintenance: [1.4, 1.6, 2.0],
  general_health: [0.8, 1.2, 1.6],
};

/** Per-meal g/kg floor. This is what differentiates clients in batch cooking. */
export const PER_MEAL_FLOOR_G_PER_KG = 0.3;
export const PER_MEAL_FLOOR_G_PER_KG_OLDER_ADULT = 0.4;
export const OLDER_ADULT_AGE = 65;
export const OLDER_ADULT_MIN_G_PER_KG = 1.2;
export const PROTEIN_HARD_CAP_G_PER_KG = 3.0;

/**
 * Reference weight for g/kg prescriptions.
 *
 * At BMI >= 30, prescribing 2 g/kg of total body weight produces protein
 * targets that no one eats and that no evidence supports — the g/kg
 * relationships were derived in lean and overweight populations and scale with
 * fat-free mass, not fat mass. Standard clinical practice is adjusted body
 * weight: IBW + 0.25 x (actual - IBW), with IBW taken at the top of the normal
 * BMI range.
 */
export function referenceWeightKg(stats: BodyStats): {
  weightKg: number;
  adjusted: boolean;
  bmi: number;
  ibwKg: number;
} {
  const heightM = stats.heightCm / 100;
  const bmi = stats.weightKg / (heightM * heightM);
  const ibwKg = 25 * heightM * heightM;
  if (bmi < 30) return { weightKg: stats.weightKg, adjusted: false, bmi, ibwKg };
  const adjustedWeight = ibwKg + 0.25 * (stats.weightKg - ibwKg);
  return { weightKg: adjustedWeight, adjusted: true, bmi, ibwKg };
}

export function computeProtein(
  stats: BodyStats,
  goal: Goal,
  trainingLoad: TrainingLoad,
  energyKcal: number,
  mealsPerDay = 3,
): ProteinTarget {
  const notes: string[] = [];
  const ref = referenceWeightKg(stats);
  if (ref.adjusted) {
    notes.push(
      `BMI ${round(ref.bmi, 1)} >= 30, so g/kg figures are applied to adjusted body weight ${round(ref.weightKg, 1)} kg (IBW ${round(ref.ibwKg, 1)} kg + 25% of the excess), not total body weight ${stats.weightKg} kg. Protein requirements scale with fat-free mass.`,
    );
  }

  const band = PROTEIN_BANDS[goal.kind];
  let low = band[0];
  let gPerKg = band[1];
  let high = band[2];

  if (trainingLoad === 'high' || trainingLoad === 'very_high') {
    if (gPerKg < 1.6) {
      notes.push(
        `Training load "${trainingLoad}" raises the target to 1.6 g/kg (ACSM/Academy 1.2-2.0 g/kg for athletes).`,
      );
      gPerKg = 1.6;
      low = Math.max(low, 1.4);
      high = Math.max(high, 2.0);
    }
  }

  const isOlderAdult = stats.ageYears >= OLDER_ADULT_AGE;
  if (isOlderAdult && gPerKg < OLDER_ADULT_MIN_G_PER_KG) {
    notes.push(
      `Age ${stats.ageYears} >= ${OLDER_ADULT_AGE}: floor raised to ${OLDER_ADULT_MIN_G_PER_KG} g/kg/d (PROT-AGE) because the 0.8 g/kg RDA does not protect older adults from sarcopenia.`,
    );
    gPerKg = OLDER_ADULT_MIN_G_PER_KG;
    low = Math.max(low, 1.0);
  }

  if (gPerKg > PROTEIN_HARD_CAP_G_PER_KG) gPerKg = PROTEIN_HARD_CAP_G_PER_KG;

  let grams = Math.round(gPerKg * ref.weightKg);

  // Sanity bound: protein should not swallow the energy budget.
  const maxProteinKcal = 0.45 * energyKcal;
  if (grams * 4 > maxProteinKcal) {
    const capped = Math.floor(maxProteinKcal / 4);
    notes.push(
      `Protein capped at 45% of the energy target (${capped} g instead of ${grams} g). This usually means the energy target is very low relative to body size — check the deficit.`,
    );
    grams = capped;
    gPerKg = round(grams / ref.weightKg, 2);
  }

  const perMealFloorGPerKg = isOlderAdult
    ? PER_MEAL_FLOOR_G_PER_KG_OLDER_ADULT
    : PER_MEAL_FLOOR_G_PER_KG;
  const perMealFloorGrams = Math.round(perMealFloorGPerKg * ref.weightKg);

  if (perMealFloorGrams * mealsPerDay > grams) {
    notes.push(
      `The per-meal floor (${perMealFloorGrams} g x ${mealsPerDay} meals = ${perMealFloorGrams * mealsPerDay} g) exceeds the daily target (${grams} g). Serve the floor per meal and let the daily total land above target, or reduce meals per day — a sub-floor meal contributes little to muscle protein synthesis regardless of the daily total.`,
    );
  }

  return {
    gramsPerKgPerDay: round(gPerKg, 2),
    gramsPerDay: grams,
    rangeGramsPerDay: [Math.round(low * ref.weightKg), Math.round(high * ref.weightKg)],
    perMealFloorGramsPerKg: perMealFloorGPerKg,
    perMealFloorGrams,
    referenceWeightKg: round(ref.weightKg, 1),
    derivation: {
      what: 'Daily protein target and per-meal floor',
      equation:
        'protein_g = gPerKg x referenceWeightKg; perMealFloor_g = perMealFloorGPerKg x referenceWeightKg',
      inputs: {
        goal: goal.kind,
        goalBand_g_per_kg: `${band[0]}-${band[2]} (target ${band[1]})`,
        appliedGPerKg_g_per_kg: round(gPerKg, 2),
        trainingLoad,
        age_y: stats.ageYears,
        totalBodyWeight_kg: stats.weightKg,
        referenceWeight_kg: round(ref.weightKg, 1),
        usedAdjustedBodyWeight: ref.adjusted,
        mealsPerDay,
        perMealFloor_g_per_kg: perMealFloorGPerKg,
      },
      result: grams,
      citations: [ISSN_PROTEIN_2017, ACSM_AND_2016, IOM_MACRO_2005, PROT_AGE_2013, HELMS_2014],
      notes: [
        'Per-meal floor: the ACSM/Academy position stand recommends 0.3 g/kg after key sessions and every 3-5 hours; ISSN gives 0.25 g/kg (20-40 g absolute). 0.3 g/kg is used as the floor. Older adults get 0.4 g/kg per meal (PROT-AGE) because of anabolic resistance.',
        'A daily total hit with one large and two token protein meals is not equivalent to the same total distributed above the per-meal floor. In a batch-cooking model the floor, not the daily total, is what has to differ between a 55 kg and a 110 kg client.',
        ...notes,
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Fat
// ---------------------------------------------------------------------------

export const FAT_FLOOR_PERCENT_OF_ENERGY = 0.2;
export const FAT_FLOOR_G_PER_KG = 0.5;
export const FAT_DEFAULT_PERCENT_OF_ENERGY = 0.28;

export function computeFat(
  stats: BodyStats,
  energyKcal: number,
  options: { percentOfEnergy?: number; saturatedFatCapPercentOfEnergy?: number } = {},
): FatTarget {
  const notes: string[] = [];
  const percentFloorGrams = (FAT_FLOOR_PERCENT_OF_ENERGY * energyKcal) / 9;
  const perKgFloorGrams = FAT_FLOOR_G_PER_KG * stats.weightKg;
  const floorGrams = Math.max(percentFloorGrams, perKgFloorGrams);
  notes.push(
    percentFloorGrams >= perKgFloorGrams
      ? `Floor set by the 20%-of-energy rule (${round(percentFloorGrams, 1)} g) rather than 0.5 g/kg (${round(perKgFloorGrams, 1)} g).`
      : `Floor set by 0.5 g/kg (${round(perKgFloorGrams, 1)} g) rather than 20% of energy (${round(percentFloorGrams, 1)} g) — this happens for large clients on an aggressive deficit, where a percentage floor would leave too little fat for fat-soluble vitamin absorption and essential fatty acids.`,
  );

  const targetPercent = options.percentOfEnergy ?? FAT_DEFAULT_PERCENT_OF_ENERGY;
  const grams = Math.round(Math.max(floorGrams, (targetPercent * energyKcal) / 9));

  let satCapGrams: number | undefined;
  if (options.saturatedFatCapPercentOfEnergy !== undefined) {
    satCapGrams = Math.round((options.saturatedFatCapPercentOfEnergy * energyKcal) / 9);
    notes.push(
      `Saturated fat capped at ${round(options.saturatedFatCapPercentOfEnergy * 100, 1)}% of energy = ${satCapGrams} g/d (lab-driven).`,
    );
  }

  return {
    gramsPerDay: grams,
    floorGramsPerDay: Math.round(floorGrams),
    percentOfEnergy: round((grams * 9) / energyKcal, 3),
    saturatedFatCapGramsPerDay: satCapGrams,
    derivation: {
      what: 'Daily fat target and floor',
      equation:
        'floor_g = max(0.20 x energyKcal / 9, 0.5 g/kg x weightKg); fat_g = max(floor_g, targetPercent x energyKcal / 9)',
      inputs: {
        energy_kcal: energyKcal,
        weight_kg: stats.weightKg,
        percentFloor_g: round(percentFloorGrams, 1),
        perKgFloor_g: round(perKgFloorGrams, 1),
        targetPercentOfEnergy: targetPercent,
        saturatedFatCapPercentOfEnergy: options.saturatedFatCapPercentOfEnergy ?? null,
      },
      result: grams,
      citations: [IOM_MACRO_2005, ACSM_AND_2016],
      notes: [
        'AMDR for fat is 20-35% of energy (IOM 2005). The ACSM/Academy position stand states athletes should be discouraged from chronic fat intakes below 20% of energy.',
        ...notes,
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Carbohydrate
// ---------------------------------------------------------------------------

/** ACSM/Academy 2016 carbohydrate bands, g/kg/day. */
export const CARB_BANDS: Record<TrainingLoad, [number, number]> = {
  light: [3, 5], // low intensity or skill-based activity
  moderate: [5, 7], // ~1 h/day moderate intensity
  high: [6, 10], // 1-3 h/day moderate-to-high intensity
  very_high: [8, 12], // 4-5 h/day moderate-to-high intensity
};

export const CARB_RDA_GRAMS = 130;

// ---------------------------------------------------------------------------
// Fiber
// ---------------------------------------------------------------------------

export const FIBER_G_PER_1000_KCAL = 14;

/**
 * Fiber-hold clamp for energy-deficit goals (fat_loss / body_recomposition).
 * Floor 25 g: Reynolds 2019 (Lancet, WHO-commissioned) is where the mortality/
 * CHD benefit begins, and 14 g/1,000 cal on a deficit drops below it. Cap 40 g:
 * an unbounded absolute hold stops being achievable at very low intakes.
 */
export const FIBER_HOLD_MIN_G = 25;
export const FIBER_HOLD_MAX_G = 40;

export function computeFiber(
  energyKcal: number,
  options: {
    minGramsPerDay?: number;
    solubleGramsPerDay?: number;
    reason?: string;
    /**
     * The client's MAINTENANCE fiber grams. Present only for deficit goals: fiber
     * is held at clamp(maintenance, 25, 40) rather than dropping with calories, so
     * density rises as intake falls. A lab minimum still wins if higher.
     */
    holdMaintenanceGramsPerDay?: number;
  } = {},
): FiberTarget {
  const base = (FIBER_G_PER_1000_KCAL * energyKcal) / 1000;
  const labMin = options.minGramsPerDay ?? 0;
  const holdFloor =
    options.holdMaintenanceGramsPerDay !== undefined
      ? Math.min(FIBER_HOLD_MAX_G, Math.max(FIBER_HOLD_MIN_G, options.holdMaintenanceGramsPerDay))
      : 0;
  const grams = Math.round(Math.max(base, labMin, holdFloor));
  const notes: string[] = [];
  const heldApplied = holdFloor > base && holdFloor >= labMin;
  if (labMin > base && labMin >= holdFloor) {
    notes.push(
      `Raised from ${round(base, 1)} g to ${grams} g by a lab adjustment${options.reason ? `: ${options.reason}` : ''}.`,
    );
  } else if (heldApplied) {
    notes.push(
      `Held at ${grams} g as calories fell: 14 g/1,000 cal on this deficit would give ${round(base, 1)} g, below the 25 g Reynolds-2019 benefit floor. Held at the maintenance figure (${Math.round(options.holdMaintenanceGramsPerDay ?? 0)} g), clamped to ${FIBER_HOLD_MIN_G}-${FIBER_HOLD_MAX_G} g, so fiber density rises rather than dropping.`,
    );
  }
  if (options.solubleGramsPerDay !== undefined) {
    notes.push(
      `Of which >= ${options.solubleGramsPerDay} g/d should be viscous/soluble fiber (oats and barley beta-glucan, psyllium, legumes, citrus pectin).`,
    );
  }
  return {
    gramsPerDay: grams,
    solubleFiberGramsPerDay: options.solubleGramsPerDay,
    derivation: {
      what: 'Daily total fiber target',
      equation:
        'fiber_g = max(14 g per 1,000 kcal x energyKcal / 1000, labMinimum, clamp(maintenanceFiber, 25, 40) for a deficit goal)',
      inputs: {
        energy_kcal: energyKcal,
        gPer1000Kcal: FIBER_G_PER_1000_KCAL,
        baseTarget_g: round(base, 1),
        labMinimum_g: options.minGramsPerDay ?? null,
        maintenanceHoldFloor_g: options.holdMaintenanceGramsPerDay !== undefined ? holdFloor : null,
        solubleComponent_g: options.solubleGramsPerDay ?? null,
      },
      result: grams,
      citations: [
        IOM_MACRO_2005,
        {
          source: 'Lancet',
          reference:
            'Reynolds A, et al. Carbohydrate quality and human health: a series of systematic reviews and meta-analyses. Lancet. 2019;393(10170):434-445 — greatest risk reduction at 25-30 g/d of dietary fiber, with continued benefit above that.',
        },
      ],
      notes: [
        'The 14 g/1,000 kcal AI is energy-scaled by design: it falls out of the observed relationship between fiber density and CHD risk, so a small client on 1,600 kcal gets ~22 g and a large athlete on 4,000 kcal gets ~56 g.',
        ...notes,
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

export interface MacroOptions {
  mealsPerDay?: number;
  fatPercentOfEnergy?: number;
  saturatedFatCapPercentOfEnergy?: number;
  fiberMinGramsPerDay?: number;
  fiberReason?: string;
  solubleFiberGramsPerDay?: number;
  /**
   * The client's MAINTENANCE fiber grams. Supply it for deficit goals (fat_loss /
   * body_recomposition) so fiber is HELD at clamp(maintenance, 25, 40) instead of
   * dropping with calories. computeMacros cannot derive it (it has no maintenance
   * energy), so the caller (computeTargets) passes it from the maintenance pass.
   */
  maintenanceFiberGramsPerDay?: number;
}

/** Goals that hold fiber against a deficit rather than letting it drop with calories. */
const FIBER_HOLD_GOALS: ReadonlySet<Goal['kind']> = new Set(['fat_loss', 'body_recomposition']);

export function computeMacros(
  stats: BodyStats,
  goal: Goal,
  trainingLoad: TrainingLoad,
  energyKcal: number,
  options: MacroOptions = {},
): MacroTargets {
  const protein = computeProtein(stats, goal, trainingLoad, energyKcal, options.mealsPerDay ?? 3);
  let fat = computeFat(stats, energyKcal, {
    percentOfEnergy: options.fatPercentOfEnergy,
    saturatedFatCapPercentOfEnergy: options.saturatedFatCapPercentOfEnergy,
  });

  const band = CARB_BANDS[trainingLoad];
  const carbNotes: string[] = [];

  const remainderGrams = (kcal: number, proteinG: number, fatG: number) =>
    Math.round((kcal - proteinG * 4 - fatG * 9) / 4);

  let carbGrams = remainderGrams(energyKcal, protein.gramsPerDay, fat.gramsPerDay);
  const bandLowGrams = band[0] * stats.weightKg;

  // If the remainder undershoots the training-load band, walk fat back to its floor.
  if (carbGrams < bandLowGrams && fat.gramsPerDay > fat.floorGramsPerDay) {
    const fatAtFloor = computeFat(stats, energyKcal, {
      percentOfEnergy: (fat.floorGramsPerDay * 9) / energyKcal,
      saturatedFatCapPercentOfEnergy: options.saturatedFatCapPercentOfEnergy,
    });
    const carbsAtFatFloor = remainderGrams(energyKcal, protein.gramsPerDay, fatAtFloor.gramsPerDay);
    carbNotes.push(
      `Carbohydrate remainder (${carbGrams} g) fell below the ${trainingLoad} training-load band (${band[0]}-${band[1]} g/kg = ${Math.round(bandLowGrams)}-${Math.round(band[1] * stats.weightKg)} g); fat reduced from ${fat.gramsPerDay} g to its floor ${fatAtFloor.gramsPerDay} g to free up carbohydrate.`,
    );
    fat = fatAtFloor;
    carbGrams = carbsAtFatFloor;
  }

  let belowBand = carbGrams < bandLowGrams;
  if (belowBand) {
    carbNotes.push(
      `Carbohydrate still below the ${trainingLoad} band at ${carbGrams} g (${round(carbGrams / stats.weightKg, 2)} g/kg vs ${band[0]} g/kg). The energy target cannot support this training load alongside the protein and fat floors — either reduce training volume, accept impaired session quality, or raise energy.`,
    );
  }
  if (carbGrams < CARB_RDA_GRAMS) {
    carbNotes.push(
      `Carbohydrate is below the 130 g/d RDA (the brain's glucose requirement, IOM 2005). Acceptable only as a deliberate, monitored low-carbohydrate approach.`,
    );
  }
  if (carbGrams < 0) {
    carbNotes.push(
      'Protein and fat floors alone exceed the energy target; carbohydrate clamped to 0. The energy target is not achievable with these floors — revisit the deficit.',
    );
    carbGrams = 0;
    belowBand = true;
  }

  const carbohydrate: CarbTarget = {
    gramsPerDay: carbGrams,
    gramsPerKgPerDay: round(carbGrams / stats.weightKg, 2),
    trainingLoadBandGramsPerKg: band,
    trainingLoad,
    belowTrainingLoadBand: belowBand,
    derivation: {
      what: 'Daily carbohydrate target (energy remainder, checked against training load)',
      equation: 'carb_g = (energyKcal - protein_g x 4 - fat_g x 9) / 4',
      inputs: {
        energy_kcal: energyKcal,
        protein_g: protein.gramsPerDay,
        fat_g: fat.gramsPerDay,
        trainingLoad,
        band_g_per_kg: `${band[0]}-${band[1]}`,
        bandLow_g: Math.round(bandLowGrams),
        bandHigh_g: Math.round(band[1] * stats.weightKg),
        weight_kg: stats.weightKg,
      },
      result: carbGrams,
      citations: [ACSM_AND_2016, IOM_MACRO_2005],
      notes: [
        'Carbohydrate is remainder-based on purpose: protein and fat have floors driven by physiology, while carbohydrate is the fuel that flexes with training load. The band check catches the case where the remainder is too small to fuel the training the wearable says the client is doing.',
        ...carbNotes,
      ],
    },
  };

  const fiber = computeFiber(energyKcal, {
    minGramsPerDay: options.fiberMinGramsPerDay,
    reason: options.fiberReason,
    solubleGramsPerDay: options.solubleFiberGramsPerDay,
    // Hold fiber against a deficit only for deficit goals, and only when the
    // caller supplied the maintenance figure to hold at.
    holdMaintenanceGramsPerDay: FIBER_HOLD_GOALS.has(goal.kind)
      ? options.maintenanceFiberGramsPerDay
      : undefined,
  });

  const macroKcal = protein.gramsPerDay * 4 + fat.gramsPerDay * 9 + carbohydrate.gramsPerDay * 4;

  return {
    protein,
    fat,
    carbohydrate,
    fiber,
    macroKcal,
    energyReconciliationDeltaKcal: macroKcal - energyKcal,
  };
}

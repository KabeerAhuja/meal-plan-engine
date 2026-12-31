/**
 * Typed citation registry.
 *
 * Nothing anywhere else in the codebase may construct a citation inline. If a
 * claim — a goal delta, a "not doing" line, or a micronutrient claim — cannot
 * name an `EvidenceKey` in this file, the claim does not ship. Consumers look an
 * entry up by key (`EVIDENCE[key]`); the map key IS the identity, so there is no
 * redundant `key` field on the entry (that would also make `EvidenceKey`, which
 * is `keyof typeof EVIDENCE`, a circular type reference).
 *
 * WORDING. `source` is the short label, `citation.reference` the full reference,
 * and `caveats` the limits of the finding. Do not soften, shorten, or upgrade any grade
 * to make a finding read more favourably. Quoted study figures keep the units
 * the paper used (so `kcal` stays `kcal` inside a reference, even though
 * client-facing copy elsewhere says "cal").
 *
 * GRADING NULLS. The grade describes confidence in the FINDING, not whether the
 * finding helps us sell. A well-powered null is graded HIGH: DIETFITS (the
 * macro-ratio null) is `strong`, and the vitamin-D and multivitamin nulls are
 * `strong` too.
 *
 * SCOPE. Every entry is referenced by a consumer (a framework or a claim); the
 * "no dead citations" test enforces it.
 */

import type { Citation } from './types';

/** Confidence in a finding. `weak` renders as "Limited evidence" in the drawer. */
export type EvidenceGrade = 'strong' | 'moderate' | 'weak';

export interface EvidenceEntry {
  /** Confidence in the finding — never a measure of how favourable it is. */
  readonly grade: EvidenceGrade;
  /**
   * Full citation for the "show sources" drawer. `source` is the short display
   * label (e.g. "Garthe 2011"); `reference` is the full study line.
   */
  readonly citation: Citation;
  /** Anything that would embarrass us if a journalist read it. */
  readonly caveats: readonly string[];
}

export const EVIDENCE = {
  loss_rate_garthe_2011: {
    grade: 'moderate',
    citation: {
      source: 'Garthe 2011',
      reference:
        'Garthe I, et al. Effect of two different weight-loss rates on body composition and strength. Int J Sport Nutr Exerc Metab. 2011;21(2):97-104.',
    },
    caveats: ['Elite athletes; the rate band generalises better than the absolute numbers.'],
  },

  protein_deficit_lean_mass_longland_2016: {
    grade: 'strong',
    citation: {
      source: 'Longland 2016',
      reference:
        'Longland TM, et al. Higher compared with lower dietary protein during an energy deficit combined with intense exercise. Am J Clin Nutr. 2016;103(3):738-46. 2.4 vs 1.2 g/kg produced +1.2 kg vs +0.1 kg lean mass.',
    },
    caveats: ['4 weeks, young men, supervised training and feeding. Short and highly controlled.'],
  },

  macro_ratio_null_dietfits_2018: {
    grade: 'strong',
    citation: {
      source: 'DIETFITS 2018',
      reference:
        'Gardner CD, et al. Effect of low-fat vs low-carbohydrate diet on 12-month weight loss. JAMA. 2018;319(7):667-679. n=609; between-group difference 0.7 kg, not significant.',
    },
    caveats: ['A null result, graded high because the trial was well powered and pre-registered.'],
  },

  upf_energy_intake_hall_2019: {
    grade: 'moderate',
    citation: {
      source: 'Hall 2019',
      reference:
        'Hall KD, et al. Ultra-processed diets cause excess calorie intake and weight gain. Cell Metab. 2019;30(1):67-77. Metabolic ward; +508 kcal/day on the ultra-processed arm.',
    },
    caveats: ['n=20, 2 weeks, inpatient. Causal but small.'],
  },

  fiber_mortality_reynolds_2019: {
    grade: 'strong',
    citation: {
      source: 'Reynolds 2019',
      reference:
        'Reynolds A, et al. Carbohydrate quality and human health. Lancet. 2019;393(10170):434-445. WHO-commissioned; 25-29 g/day fiber associated with all-cause mortality RR 0.85.',
    },
    caveats: [
      'Observational for the mortality endpoint; the randomised evidence covers weight and lipids.',
    ],
  },

  vitamin_d_causal_direction: {
    grade: 'strong',
    citation: {
      source: 'Vitamin D and body weight',
      reference:
        'Mendelian randomization consistently shows higher BMI lowers 25(OH)D (p=0.005) with no effect in the reverse direction (p>=0.57). Supplementation trials show a fat-mass effect of -0.31% (95% CI -1.07 to +0.44).',
    },
    caveats: [
      'Low vitamin D in higher body weight is largely volumetric dilution, not a cause of weight gain.',
    ],
  },

  surplus_size_garthe_2013: {
    grade: 'moderate',
    citation: {
      source: 'Garthe 2013',
      reference:
        'Garthe I, et al. Effect of nutritional intervention on body composition and performance in elite athletes. Eur J Sport Sci. 2013;13(3):295-303. A +621 kcal/day surplus produced no extra lean mass and ~15% more fat mass.',
    },
    caveats: ['Elite athletes, small sample.'],
  },

  protein_breakpoint_morton_2018: {
    grade: 'strong',
    citation: {
      source: 'Morton 2018',
      reference:
        'Morton RW, et al. A systematic review, meta-analysis and meta-regression of protein supplementation on resistance-trained individuals. Br J Sports Med. 2018;52(6):376-384. 49 RCTs, n=1,863; breakpoint 1.62 g/kg/day (CI 1.03-2.20).',
    },
    caveats: ['The confidence interval is wide. 1.6 is a sensible target, not a proven optimum.'],
  },

  carb_hypertrophy_null_henselmans_2026: {
    grade: 'moderate',
    citation: {
      source: 'Henselmans 2026',
      reference:
        'Meta-analysis of carbohydrate intake and resistance-training hypertrophy: SMD 0.15, not significant.',
    },
    caveats: [
      "A null. Carbohydrate still fuels the training; it just isn't an independent hypertrophy lever.",
    ],
  },

  magnesium_null_wang_2017: {
    grade: 'moderate',
    citation: {
      source: 'Wang 2017',
      reference:
        'Wang R, et al. The effect of magnesium supplementation on muscle fitness: a meta-analysis and systematic review. 14 RCTs; no effect on strength or power.',
    },
    caveats: ['Heterogeneous salt forms and populations.'],
  },

  carb_bands_acsm_2016: {
    grade: 'strong',
    citation: {
      source: 'ACSM / AND / DC 2016',
      reference:
        'Thomas DT, Erdman KA, Burke LM. Position of the Academy of Nutrition and Dietetics, Dietitians of Canada, and the American College of Sports Medicine: Nutrition and Athletic Performance. J Acad Nutr Diet. 2016;116(3):501-528. Carbohydrate 3-5 / 5-7 / 6-10 / 8-12 g/kg/day by training volume.',
    },
    caveats: [
      'A consensus band, not a single trial. It is nonetheless the best-evidenced numeric prescription in sports nutrition.',
    ],
  },

  protein_endurance_kato_2016: {
    grade: 'moderate',
    citation: {
      source: 'Kato 2016',
      reference:
        'Kato H, et al. Protein requirements are elevated in endurance athletes after exercise as determined by the indicator amino acid oxidation method. PLoS One. 2016;11(6):e0157406. Requirement 1.65-1.83 g/kg/day.',
    },
    caveats: ['Indicator amino acid oxidation, small n. Surprisingly high, and worth saying so.'],
  },

  energy_availability_ioc_reds_2023: {
    grade: 'moderate',
    citation: {
      source: 'IOC REDs 2023',
      reference:
        'Mountjoy M, et al. 2023 International Olympic Committee consensus statement on Relative Energy Deficiency in Sport (REDs). Br J Sports Med. 2023;57(17):1073-1097.',
    },
    caveats: [
      'The consensus explicitly declines to endorse 30 kcal/kg FFM as a diagnostic cut-off. Treat it as a review trigger.',
    ],
  },

  keto_endurance_burke_2020: {
    grade: 'moderate',
    citation: {
      source: 'Burke 2020',
      reference:
        'Burke LM, et al. Ketogenic low-carbohydrate high-fat diet impairs economy and performance in elite race walkers. PLoS One. 2020;15(6):e0234027. ~2.3% slower with ~7% higher oxygen cost.',
    },
    caveats: [
      'Elite race walkers. A replication of the 2017 finding, which is what makes it count.',
    ],
  },

  salt_substitute_ssass_2021: {
    grade: 'strong',
    citation: {
      source: 'SSaSS 2021',
      reference:
        'Neal B, et al. Effect of salt substitution on cardiovascular events and death. N Engl J Med. 2021;385(12):1067-1077. n=20,995; stroke RR 0.86, all-cause mortality RR 0.88.',
    },
    caveats: [
      'One country, cluster-randomised, open-label, high-stroke-risk population. Contraindicated with reduced kidney function or ACE-inhibitor / ARB use.',
    ],
  },

  plant_protein_naghshi_2020: {
    grade: 'moderate',
    citation: {
      source: 'Naghshi 2020',
      reference:
        'Naghshi S, et al. Dietary intake of total, animal, and plant proteins and risk of all cause, cardiovascular, and cancer mortality. BMJ. 2020;370:m2412. Plant protein RR 0.92; animal protein RR 1.00.',
    },
    caveats: ['Observational. Plant-protein intake tracks overall diet quality closely.'],
  },

  sfa_substitution_cochrane: {
    grade: 'moderate',
    citation: {
      source: 'Cochrane, saturated fat',
      reference:
        'Hooper L, et al. Reduction in saturated fat intake for cardiovascular disease. Cochrane Database Syst Rev. Cardiovascular events RR 0.79 across 53,300 participants; all-cause mortality RR 0.96, not significant.',
    },
    caveats: ['Events yes, mortality no. Do not let this drift into a longevity claim.'],
  },

  no_diet_reduces_acm: {
    grade: 'strong',
    citation: {
      source: 'No replicated mortality benefit',
      reference:
        'PREDIMED (republished, N Engl J Med 2018) total mortality HR 1.00 (0.81-1.24); WHI Dietary Modification n=48,835 null; Look AHEAD stopped for futility.',
    },
    caveats: [
      'PREDIMED reduced cardiovascular events. It was retracted and republished after 21% of participants were found to be improperly randomised.',
    ],
  },

  multivitamin_loftfield_2024: {
    grade: 'strong',
    citation: {
      source: 'Loftfield 2024',
      reference:
        'Loftfield E, et al. Multivitamin use and mortality risk in 3 prospective US cohorts. JAMA Netw Open. 2024;7(6):e2418729. n=390,124 over two decades; daily use hazard ratio 1.04.',
    },
    caveats: ['Observational. The point is the absence of benefit, not that vitamins cause harm.'],
  },

  // --- cited by claims.ts --------------------------------------------------

  ferritin_who_2020_thresholds: {
    grade: 'strong',
    citation: {
      source: 'WHO 2020',
      reference:
        'WHO guideline on use of ferritin concentrations to assess iron status. 2020. Ferritin below 15 µg/L indicates depleted iron stores in adults; hs-CRP must be measured alongside it.',
    },
    caveats: ['Ferritin is an acute-phase reactant. Without a CRP it is uninterpretable.'],
  },

  magnesium_assay_invalid: {
    grade: 'strong',
    citation: {
      source: 'Magnesium assay validity',
      reference:
        'Arnaud MJ. Update on the assessment of magnesium status. Br J Nutr. 2008;99(S3):S24-S36. Serum magnesium represents roughly 0.3% of total body magnesium and is homeostatically defended. Red-cell magnesium has no validated cut-point and is described in the assessment literature as suitable only for research settings.',
    },
    caveats: ['This is why Baseline does not display a magnesium lab result at all.'],
  },

  omega3_index_harris_zones: {
    // `weak` renders as "Limited evidence".
    grade: 'weak',
    citation: {
      source: 'Omega-3 Index zones',
      reference:
        'Harris WS, von Schacky C. The Omega-3 Index: a new risk factor for death from coronary heart disease? Prev Med. 2004;39(1):212-220.',
    },
    caveats: ['The target zones are observational, not causal, and are method-specific.'],
  },

  // From the BOND B12 review (Allen 2018).
  b12_reflex_mma: {
    grade: 'moderate',
    citation: {
      source: 'Allen 2018 (BOND B12)',
      reference:
        'Allen LH, et al. Biomarkers of Nutrition for Development (BOND) — Vitamin B12 review. J Nutr. 2018;148(suppl 4):1995S-2027S. Total serum B12 has low sensitivity/specificity (most is inert haptocorrin-bound); confirm a borderline value with reflex methylmalonic acid. B12 occurs naturally only in animal foods, so vegans/vegetarians, adults >60, long-term metformin or PPI users and post-bariatric clients are the identifiable at-risk groups.',
    },
    caveats: [
      'A screen for an at-risk group, not a verdict that any given plant-based client is deficient. Exclude reflex MMA if kidney function is reduced (it raises MMA independently).',
    ],
  },

  // Supports the omega-3 diet_pattern claim specifically — the CONVERSION rate,
  // which the Harris index-zone entry does not address.
  ala_conversion_brenna_2009: {
    grade: 'moderate',
    citation: {
      source: 'Brenna 2009',
      reference:
        'Brenna JT, Salem N, Sinclair AJ, Cunnane SC. α-Linolenic acid supplementation and conversion to n-3 long-chain polyunsaturated fatty acids in humans. Prostaglandins Leukot Essent Fatty Acids. 2009;80(2-3):85-91. Fractional conversion of ALA to EPA is roughly 5-8% and to DHA under 1% in adults.',
    },
    caveats: [
      'Conversion is low and variable (lower in men). This is why a plant-based pattern is advised to use a preformed EPA/DHA (algal-oil) source rather than rely on ALA from flax or chia.',
    ],
  },
} as const satisfies Record<string, EvidenceEntry>;

export type EvidenceKey = keyof typeof EVIDENCE;

import { describe, expect, it } from 'vitest';
import {
  assessUpperLimit,
  computeMicronutrientTarget,
  computeMicronutrientTargets,
} from './micros';
import { DRI_TABLE, ALL_MICRONUTRIENTS, findDriRow } from './dri-tables';
import { BodyStats } from './types';

const man30: BodyStats = { sex: 'male', ageYears: 30, heightCm: 180, weightKg: 82 };
const woman30: BodyStats = { sex: 'female', ageYears: 30, heightCm: 165, weightKg: 63 };
const woman60: BodyStats = { sex: 'female', ageYears: 60, heightCm: 162, weightKg: 68 };
const man75: BodyStats = { sex: 'male', ageYears: 75, heightCm: 172, weightKg: 74 };

describe('DRI table', () => {
  it('covers every required nutrient with a citation on every row', () => {
    for (const nutrient of ALL_MICRONUTRIENTS) {
      expect(DRI_TABLE.some((r) => r.nutrient === nutrient)).toBe(true);
    }
    for (const row of DRI_TABLE) {
      expect(row.citation.length).toBeGreaterThan(20);
      // A UL value and its scope must travel together.
      expect(row.ulValue === null).toBe(row.ulAppliesTo === null);
    }
  });

  it('returns known DRI values by age and sex', () => {
    expect(findDriRow('iron', 'female', 30)!.value).toBe(18);
    expect(findDriRow('iron', 'female', 55)!.value).toBe(8);
    expect(findDriRow('iron', 'male', 30)!.value).toBe(8);
    expect(findDriRow('magnesium', 'male', 25)!.value).toBe(400);
    expect(findDriRow('magnesium', 'male', 45)!.value).toBe(420);
    expect(findDriRow('vitamin_d', 'female', 40)!.value).toBe(15);
    expect(findDriRow('vitamin_d', 'female', 80)!.value).toBe(20);
    expect(findDriRow('vitamin_b12', 'male', 30)!.value).toBe(2.4);
    expect(findDriRow('zinc', 'male', 30)!.value).toBe(11);
    expect(findDriRow('zinc', 'female', 30)!.value).toBe(8);
    expect(findDriRow('calcium', 'female', 60)!.value).toBe(1200);
    expect(findDriRow('calcium', 'male', 60)!.value).toBe(1000);
    expect(findDriRow('folate', 'male', 30)!.value).toBe(400);
    expect(findDriRow('potassium', 'male', 30)!.value).toBe(3400);
    expect(findDriRow('potassium', 'female', 30)!.value).toBe(2600);
  });

  it('records that B12 and potassium have no UL', () => {
    expect(findDriRow('vitamin_b12', 'male', 30)!.ulValue).toBeNull();
    expect(findDriRow('potassium', 'female', 30)!.ulValue).toBeNull();
  });

  it('steps the calcium UL down with age', () => {
    expect(findDriRow('calcium', 'female', 30)!.ulValue).toBe(2500);
    expect(findDriRow('calcium', 'female', 60)!.ulValue).toBe(2000);
  });
});

describe('targets', () => {
  it('produces a target with a derivation for every nutrient', () => {
    const targets = computeMicronutrientTargets(man30);
    expect(targets).toHaveLength(ALL_MICRONUTRIENTS.length);
    for (const t of targets) {
      expect(t.derivation.citations.length).toBeGreaterThan(0);
      expect(t.derivation.result).toContain(String(t.targetValue));
    }
  });

  it('raises iron 1.8x and zinc 1.5x for plant-based patterns (IOM bioavailability)', () => {
    const omnivore = computeMicronutrientTarget('iron', woman30, 'omnivore');
    const vegan = computeMicronutrientTarget('iron', woman30, 'vegan');
    expect(omnivore.targetValue).toBe(18);
    expect(vegan.targetValue).toBe(32.4);
    expect(computeMicronutrientTarget('zinc', woman30, 'vegetarian').targetValue).toBe(12);
  });

  it('flags that the 18 mg iron value assumes menstruation', () => {
    const t = computeMicronutrientTarget('iron', woman30);
    expect(t.derivation.notes?.join(' ')).toContain('assumes menstruation');
  });

  it('tells a vegan that EPA/DHA needs an algal source', () => {
    const t = computeMicronutrientTarget('omega3_epa_dha', woman30, 'vegan');
    expect(t.basis).toBe('expert_guidance_no_DRI');
    expect(t.derivation.notes?.join(' ')).toContain('algal');
  });

  it('raises vitamin D at 71+', () => {
    expect(computeMicronutrientTarget('vitamin_d', man75).targetValue).toBe(20);
    expect(computeMicronutrientTarget('vitamin_d', man30).targetValue).toBe(15);
  });

  it('applies a lab-driven override and records why', () => {
    const t = computeMicronutrientTarget('iron', woman30, 'omnivore', {
      value: 27,
      reason: 'ferritin 12 ng/mL with hs-CRP 0.8 mg/L',
    });
    expect(t.targetValue).toBe(27);
    expect(t.derivation.notes?.join(' ')).toContain('ferritin 12');
  });
});

// ---------------------------------------------------------------------------
// THE TWO UL TRAPS
// ---------------------------------------------------------------------------

describe('UL trap 1 — magnesium UL applies to SUPPLEMENTS ONLY', () => {
  it('is recorded as supplemental_only, below the RDA, in the table', () => {
    const row = findDriRow('magnesium', 'male', 45)!;
    expect(row.ulAppliesTo).toBe('supplemental_only');
    expect(row.ulValue).toBe(350);
    expect(row.ulValue).toBeLessThan(row.value); // 350 < 420 — deliberately
  });

  it('does NOT fire on a high-magnesium diet from food alone', () => {
    // 520 mg/day from food (nuts, greens, legumes, whole grains) is high but
    // entirely normal. A naive total-intake check would flag it.
    const a = assessUpperLimit('magnesium', man30, { fromFood: 520 });
    expect(a.comparedIntake).toBe(0);
    expect(a.status).toBe('within_ul');
    expect(a.derivation.notes?.join(' ')).toContain('deliberately excluded');
  });

  it('does NOT fire when food plus a modest supplement exceeds 350 mg in total', () => {
    const a = assessUpperLimit('magnesium', man30, { fromFood: 400, fromSupplements: 200 });
    expect(a.comparedIntake).toBe(200); // supplements only
    expect(a.status).toBe('within_ul'); // even though total is 600 mg
  });

  it('DOES fire on a supplement above 350 mg', () => {
    const a = assessUpperLimit('magnesium', man30, { fromFood: 300, fromSupplements: 400 });
    expect(a.comparedIntake).toBe(400);
    expect(a.status).toBe('exceeds_ul');
  });
});

describe('UL trap 2 — folate UL applies to SYNTHETIC folic acid only', () => {
  it('is recorded as synthetic_only in the table', () => {
    const row = findDriRow('folate', 'female', 30)!;
    expect(row.ulAppliesTo).toBe('synthetic_only');
    expect(row.ulValue).toBe(1000);
    expect(row.unit).toBe('mcg_DFE');
  });

  it('does NOT fire on a legume- and greens-heavy diet', () => {
    // 1,200 µg DFE of naturally occurring food folate: high, harmless, no UL.
    const a = assessUpperLimit('folate', woman30, { fromFood: 1200 });
    expect(a.comparedIntake).toBe(0);
    expect(a.status).toBe('within_ul');
    expect(a.derivation.notes?.join(' ')).toContain('naturally occurring food folate');
  });

  it('counts fortification and supplements together against the UL', () => {
    const within = assessUpperLimit('folate', woman30, {
      fromFood: 900,
      fromFortification: 400,
      fromSupplements: 400,
    });
    expect(within.comparedIntake).toBe(800); // 400 + 400, food excluded
    expect(within.status).toBe('within_ul');

    const over = assessUpperLimit('folate', woman30, {
      fromFood: 200,
      fromFortification: 600,
      fromSupplements: 600,
    });
    expect(over.comparedIntake).toBe(1200);
    expect(over.status).toBe('exceeds_ul');
  });

  it('uses the lower adolescent UL of 800 µg', () => {
    const teen: BodyStats = { sex: 'female', ageYears: 16, heightCm: 163, weightKg: 55 };
    const a = assessUpperLimit('folate', teen, { fromSupplements: 900 });
    expect(a.ulValue).toBe(800);
    expect(a.status).toBe('exceeds_ul');
  });
});

describe('UL scope — total and none', () => {
  it('compares all sources for iron, zinc, calcium and vitamin D', () => {
    const iron = assessUpperLimit('iron', woman30, {
      fromFood: 20,
      fromFortification: 10,
      fromSupplements: 20,
    });
    expect(iron.comparedIntake).toBe(50);
    expect(iron.status).toBe('exceeds_ul');

    const vitD = assessUpperLimit('vitamin_d', man30, { fromFood: 10, fromSupplements: 125 });
    expect(vitD.comparedIntake).toBe(135); // µg; UL 100 µg = 4,000 IU
    expect(vitD.status).toBe('exceeds_ul');

    const calcium = assessUpperLimit('calcium', woman60, { fromFood: 1100, fromSupplements: 600 });
    expect(calcium.ulValue).toBe(2000); // 51+ band
    expect(calcium.status).toBe('within_ul');
  });

  it('reports no_ul_established for B12 and potassium at any intake', () => {
    expect(assessUpperLimit('vitamin_b12', man30, { fromSupplements: 2000 }).status).toBe(
      'no_ul_established',
    );
    expect(assessUpperLimit('potassium', woman30, { fromFood: 6000 }).status).toBe(
      'no_ul_established',
    );
  });
});

describe('iron and menstruation status', () => {
  it('keeps 18 mg for a menstruating-age female by default and on yes/not_sure; drops to 8 mg on an explicit no', () => {
    expect(computeMicronutrientTarget('iron', woman30).targetValue).toBe(18);
    expect(computeMicronutrientTarget('iron', woman30, 'omnivore', undefined, 'yes').targetValue).toBe(18);
    expect(computeMicronutrientTarget('iron', woman30, 'omnivore', undefined, 'not_sure').targetValue).toBe(18);
    const no = computeMicronutrientTarget('iron', woman30, 'omnivore', undefined, 'no');
    expect(no.targetValue).toBe(8);
    expect(no.derivation.notes?.join(' ').toLowerCase()).toContain('not menstruating');
  });

  it('applies the plant-pattern multiplier to the menstruation-adjusted base', () => {
    // non-menstruating vegan: 8 mg x 1.8 = 14.4; menstruating vegan: 18 x 1.8 = 32.4.
    expect(computeMicronutrientTarget('iron', woman30, 'vegan', undefined, 'no').targetValue).toBeCloseTo(14.4, 5);
    expect(computeMicronutrientTarget('iron', woman30, 'vegan').targetValue).toBeCloseTo(32.4, 5);
  });

  it('never adjusts iron for a male or a post-menopausal female (already 8 mg)', () => {
    expect(computeMicronutrientTarget('iron', man30, 'omnivore', undefined, 'no').targetValue).toBe(8);
    expect(computeMicronutrientTarget('iron', woman60, 'omnivore', undefined, 'no').targetValue).toBe(8);
    // No menstruation note is attached outside the 19-50 female band.
    expect(computeMicronutrientTarget('iron', man30).derivation.notes?.join(' ')).not.toContain('menstruat');
  });

  it('threads the menstruation answer through computeMicronutrientTargets', () => {
    const targets = computeMicronutrientTargets(woman30, { menstruates: 'no' });
    expect(targets.find((t) => t.nutrient === 'iron')!.targetValue).toBe(8);
  });
});

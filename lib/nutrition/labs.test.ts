import { describe, expect, it } from 'vitest';
import { applyLabAdjustments, labDrivenOptions, LabContext, hba1cToPercent, b12ToPgMl, ldlToMgDl } from './labs';
import { LabMarker } from './types';

const ctx: LabContext = {
  stats: { sex: 'female', ageYears: 42, heightCm: 166, weightKg: 74 },
  dietPattern: 'omnivore',
  energyKcal: 2000,
  currentIronTargetMg: 18,
  currentFiberTargetG: 28,
};

const confirmed = <T extends Partial<LabMarker>>(m: T) => ({ confirmed: true, ...m }) as LabMarker;

describe('unit conversions', () => {
  it('converts IFCC HbA1c, mmol/L lipids and pmol/L B12', () => {
    expect(hba1cToPercent(42, 'mmol_per_mol')).toBeCloseTo(6.0, 1);
    expect(hba1cToPercent(6.1, 'percent')).toBe(6.1);
    expect(ldlToMgDl(3.5, 'mmol_per_L')).toBeCloseTo(135.3, 0);
    expect(b12ToPgMl(140, 'pmol_per_L')).toBeCloseTo(189.8, 0);
  });
});

describe('gatekeeping', () => {
  it('ignores unconfirmed markers entirely', () => {
    const r = applyLabAdjustments(
      [{ marker: 'hba1c', value: 6.4, unit: 'percent', confirmed: false }],
      ctx,
    );
    expect(r.adjustments).toHaveLength(0);
    expect(r.ignoredUnconfirmed).toEqual(['hba1c']);
  });

  it('does nothing when there are no labs', () => {
    const r = applyLabAdjustments(undefined, ctx);
    expect(r.adjustments).toHaveLength(0);
    expect(r.referrals).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// RULE 1
// ---------------------------------------------------------------------------

describe('rule 1 — elevated HbA1c', () => {
  it('raises fiber and prefers low-GI bases at 5.7%', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'hba1c', value: 6.0, unit: 'percent' })],
      ctx,
    );
    const kinds = r.adjustments.map((a) => a.kind);
    expect(kinds).toContain('raise_fiber');
    expect(kinds).toContain('prefer_low_gi_bases');
    const fiber = r.adjustments.find((a) => a.kind === 'raise_fiber')!;
    expect(fiber.effect?.fiberGramsPerDay).toBe(30);
    expect(fiber.derivation.citations.map((c) => c.source)).toContain('American Diabetes Association');
  });

  it('raises fiber further and refers in the diabetes range', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'hba1c', value: 7.2, unit: 'percent' })],
      ctx,
    );
    expect(r.adjustments.find((a) => a.kind === 'raise_fiber')!.effect?.fiberGramsPerDay).toBe(35);
    expect(r.referrals.some((x) => x.marker === 'hba1c')).toBe(true);
  });

  it('never lowers a fiber target that is already higher', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'hba1c', value: 6.0, unit: 'percent' })],
      { ...ctx, currentFiberTargetG: 48 },
    );
    expect(r.adjustments.find((a) => a.kind === 'raise_fiber')!.effect?.fiberGramsPerDay).toBe(48);
  });

  it('does nothing below 5.7%', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'hba1c', value: 5.2, unit: 'percent' })],
      ctx,
    );
    expect(r.adjustments).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// RULE 2
// ---------------------------------------------------------------------------

describe('rule 2 — elevated LDL-C or triglycerides', () => {
  it('raises soluble fiber, shifts fat quality and caps saturated fat under 10% of energy', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'ldl_c', value: 165, unit: 'mg_per_dL', labFlag: 'high' })],
      ctx,
    );
    const kinds = r.adjustments.map((a) => a.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['raise_soluble_fiber', 'shift_fat_quality', 'cap_saturated_fat']),
    );
    const cap = r.adjustments.find((a) => a.kind === 'cap_saturated_fat')!;
    expect(cap.effect?.saturatedFatCapPercentOfEnergy).toBe(0.1);
    expect(cap.effect?.saturatedFatCapGrams).toBe(22); // 0.10 x 2000 / 9
  });

  it('fires on triglycerides alone', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'triglycerides', value: 210, unit: 'mg_per_dL' })],
      ctx,
    );
    expect(r.adjustments.map((a) => a.kind)).toContain('raise_soluble_fiber');
  });

  it('refers rather than prescribing when triglycerides exceed 500 mg/dL', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'triglycerides', value: 620, unit: 'mg_per_dL' })],
      ctx,
    );
    expect(r.referrals.some((x) => x.reason.includes('pancreatitis'))).toBe(true);
  });

  it('handles mmol/L reporting', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'ldl_c', value: 4.2, unit: 'mmol_per_L' })],
      ctx,
    );
    expect(r.adjustments.map((a) => a.kind)).toContain('cap_saturated_fat');
  });

  it('refers, without a dietary rule, for above-optimal-but-not-elevated LDL-C', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'ldl_c', value: 118, unit: 'mg_per_dL' })],
      ctx,
    );
    expect(r.adjustments).toHaveLength(0);
    expect(r.referrals.some((x) => x.marker === 'ldl_c')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// RULE 3 — the ferritin / hs-CRP branch
// ---------------------------------------------------------------------------

describe('rule 3 — ferritin, gated on hs-CRP', () => {
  it('raises iron and adds absorption pairing when ferritin is low and hs-CRP is normal', () => {
    const r = applyLabAdjustments(
      [
        confirmed({ marker: 'ferritin', value: 12, unit: 'ng_per_mL', labFlag: 'low' }),
        confirmed({ marker: 'hs_crp', value: 0.8, unit: 'mg_per_L' }),
      ],
      ctx,
    );
    const kinds = r.adjustments.map((a) => a.kind);
    expect(kinds).toContain('raise_iron');
    expect(kinds).toContain('iron_absorption_pairing');
    const iron = r.adjustments.find((a) => a.kind === 'raise_iron')!;
    expect(iron.effect?.ironTargetMg).toBe(27); // 18 x 1.5, still under the 45 mg UL
    const pairing = r.adjustments.find((a) => a.kind === 'iron_absorption_pairing')!;
    expect(pairing.effect?.vitaminCPerIronMealMg).toBe(50);
    expect(pairing.effect?.separateCalciumHours).toBe(2);
    expect(pairing.message).toMatch(/tea|coffee/);
    expect(r.referrals.some((x) => x.marker === 'ferritin')).toBe(true);
  });

  it('REFUSES to read ferritin as iron status when hs-CRP is elevated', () => {
    const r = applyLabAdjustments(
      [
        confirmed({ marker: 'ferritin', value: 22, unit: 'ng_per_mL', labFlag: 'low' }),
        confirmed({ marker: 'hs_crp', value: 8.4, unit: 'mg_per_L', labFlag: 'high' }),
      ],
      ctx,
    );
    expect(r.adjustments.map((a) => a.kind)).not.toContain('raise_iron');
    const withheld = r.adjustments.find((a) => a.kind === 'no_dietary_rule')!;
    expect(withheld.marker).toBe('ferritin');
    expect(withheld.message).toContain('acute-phase reactant');
    expect(withheld.effect?.ironTargetChanged).toBe(false);
    expect(labDrivenOptions(r).micronutrientOverrides.iron).toBeUndefined();
    expect(r.referrals.some((x) => x.reason.includes('re-testing'))).toBe(true);
  });

  it('refuses to act when ferritin is low but no hs-CRP was drawn', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'ferritin', value: 14, unit: 'ug_per_L', labFlag: 'low' })],
      ctx,
    );
    expect(r.adjustments.map((a) => a.kind)).not.toContain('raise_iron');
    expect(r.referrals.some((x) => x.reason.includes('hs-CRP'))).toBe(true);
  });

  it('does not act on normal or high ferritin', () => {
    const normal = applyLabAdjustments(
      [
        confirmed({ marker: 'ferritin', value: 90, unit: 'ng_per_mL' }),
        confirmed({ marker: 'hs_crp', value: 0.5, unit: 'mg_per_L' }),
      ],
      ctx,
    );
    expect(normal.adjustments).toHaveLength(0);

    const high = applyLabAdjustments(
      [
        confirmed({ marker: 'ferritin', value: 800, unit: 'ng_per_mL', labFlag: 'high' }),
        confirmed({ marker: 'hs_crp', value: 0.5, unit: 'mg_per_L' }),
      ],
      ctx,
    );
    expect(high.adjustments).toHaveLength(0);
    expect(high.referrals.some((x) => x.marker === 'ferritin')).toBe(true);
  });

  it('refers, without acting, in the 15-30 ng/mL band (action threshold is 15, not 30)', () => {
    // The whole 30->15 change in one assertion: a client at ferritin 25 with a
    // normal hs-CRP now produces ZERO adjustments and ONE referral.
    const r = applyLabAdjustments(
      [
        confirmed({ marker: 'ferritin', value: 25, unit: 'ng_per_mL', labFlag: 'low' }),
        confirmed({ marker: 'hs_crp', value: 0.8, unit: 'mg_per_L' }),
      ],
      ctx,
    );
    expect(r.adjustments).toHaveLength(0);
    expect(r.referrals.filter((x) => x.marker === 'ferritin')).toHaveLength(1);
    // Wording must not imply deficiency.
    const reason = r.referrals.find((x) => x.marker === 'ferritin')!.reason.toLowerCase();
    expect(reason).not.toContain('depleted iron stores');
    expect(reason).toContain('clinician');
  });

  it('treats hs-CRP on its own as a referral, never as a dietary rule', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'hs_crp', value: 6, unit: 'mg_per_L', labFlag: 'high' })],
      ctx,
    );
    expect(r.adjustments).toHaveLength(0);
    expect(r.referrals.some((x) => x.marker === 'hs_crp')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// RULE 4
// ---------------------------------------------------------------------------

describe('rule 4 — low B12 in a vegetarian or vegan', () => {
  it('raises the B12 target and refers', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'vitamin_b12', value: 150, unit: 'pg_per_mL', labFlag: 'low' })],
      { ...ctx, dietPattern: 'vegan' },
    );
    const b12 = r.adjustments.find((a) => a.kind === 'raise_b12')!;
    expect(b12.effect?.b12TargetMcg).toBe(4);
    expect(labDrivenOptions(r).micronutrientOverrides.vitamin_b12?.value).toBe(4);
    expect(r.referrals.some((x) => x.marker === 'vitamin_b12')).toBe(true);
  });

  it('accepts pmol/L reporting', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'vitamin_b12', value: 110, unit: 'pmol_per_L' })],
      { ...ctx, dietPattern: 'vegetarian' },
    );
    expect(r.adjustments.map((a) => a.kind)).toContain('raise_b12');
  });

  it('does NOT apply the dietary rule to an omnivore — that is a malabsorption question', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'vitamin_b12', value: 150, unit: 'pg_per_mL', labFlag: 'low' })],
      ctx,
    );
    expect(r.adjustments.map((a) => a.kind)).not.toContain('raise_b12');
    expect(r.adjustments[0].kind).toBe('no_dietary_rule');
    expect(r.adjustments[0].message).toContain('malabsorption');
    expect(r.referrals.some((x) => x.reason.includes('malabsorption'))).toBe(true);
  });

  it('refers without acting on a borderline value', () => {
    const r = applyLabAdjustments(
      [confirmed({ marker: 'vitamin_b12', value: 260, unit: 'pg_per_mL' })],
      { ...ctx, dietPattern: 'vegan' },
    );
    expect(r.adjustments).toHaveLength(0);
    expect(r.referrals.some((x) => x.reason.includes('methylmalonic acid'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Everything else
// ---------------------------------------------------------------------------

describe('every other marker', () => {
  it('passes the lab flag through and refers, with no dietary rule', () => {
    const r = applyLabAdjustments(
      [
        confirmed({ marker: 'other', name: 'TSH', value: 5.9, unit: 'mIU/L', labFlag: 'high' }),
        confirmed({ marker: 'other', name: 'Vitamin D 25-OH', value: 18, unit: 'ng/mL', labFlag: 'low' }),
        confirmed({ marker: 'other', name: 'Testosterone, total', value: 290, unit: 'ng/dL', labFlag: 'low' }),
      ],
      ctx,
    );
    expect(r.adjustments.every((a) => a.kind === 'no_dietary_rule')).toBe(true);
    expect(r.referrals).toHaveLength(3);
    expect(r.referrals.map((x) => x.labFlag)).toEqual(['high', 'low', 'low']);
    // No macro or micro target may move as a result.
    const opts = labDrivenOptions(r);
    expect(opts.fiberMinGramsPerDay).toBeUndefined();
    expect(opts.saturatedFatCapPercentOfEnergy).toBeUndefined();
    expect(Object.keys(opts.micronutrientOverrides)).toHaveLength(0);
  });
});

describe('folding adjustments into engine options', () => {
  it('takes the most protective value when rules overlap', () => {
    const r = applyLabAdjustments(
      [
        confirmed({ marker: 'hba1c', value: 6.8, unit: 'percent' }),
        confirmed({ marker: 'ldl_c', value: 175, unit: 'mg_per_dL' }),
        confirmed({ marker: 'ferritin', value: 11, unit: 'ng_per_mL' }),
        confirmed({ marker: 'hs_crp', value: 1.1, unit: 'mg_per_L' }),
      ],
      ctx,
    );
    const opts = labDrivenOptions(r);
    expect(opts.fiberMinGramsPerDay).toBe(35);
    expect(opts.solubleFiberGramsPerDay).toBe(10);
    expect(opts.saturatedFatCapPercentOfEnergy).toBe(0.1);
    expect(opts.preferLowGiBases).toBe(true);
    expect(opts.micronutrientOverrides.iron?.value).toBe(27);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildMicroClaims,
  resolveClaimCopy,
  FORBIDDEN_PHRASES,
  type ClaimCopyContext,
  type ClaimTrigger,
  type MicroClaim,
} from './claims';
import { applyLabAdjustments } from './labs';
import { computeMicronutrientTargets, PLANT_PATTERN_NOTES } from './micros';
import type { BodyStats, DietPattern, LabAdjustmentResult, LabMarker } from './types';

const female: BodyStats = { sex: 'female', ageYears: 31, heightCm: 167.6, weightKg: 65.8 };
const micronutrients = computeMicronutrientTargets(female, { dietPattern: 'omnivore' });
const emptyLabs: LabAdjustmentResult = { adjustments: [], referrals: [], ignoredUnconfirmed: [] };
const ctx: ClaimCopyContext = { mealCount: 'two', fishMealsPerWeek: 'two' };

function labResultFor(markers: LabMarker[], dietPattern: DietPattern = 'omnivore') {
  return applyLabAdjustments(markers, {
    stats: female,
    dietPattern,
    energyKcal: 1900,
    currentIronTargetMg: 18,
    currentFiberTargetG: 25,
  });
}

const ferritinLow: LabMarker = { marker: 'ferritin', value: 12, unit: 'ng_per_mL', confirmed: true, labFlag: 'low' };
const crpNormal: LabMarker = { marker: 'hs_crp', value: 0.8, unit: 'mg_per_L', confirmed: true };
const lowFerritinResult = labResultFor([ferritinLow, crpNormal]);

const isLabFlag = (c: MicroClaim): c is Extract<MicroClaim, { trigger: { kind: 'lab_flag' } }> =>
  c.trigger.kind === 'lab_flag';

describe('lab_flag claims', () => {
  it('emits a ferritin claim from the raise_iron adjustment, with a mandatory physician referral', () => {
    const claims = buildMicroClaims({ labs: lowFerritinResult, micronutrients, dietPattern: 'omnivore' });
    const iron = claims.find(isLabFlag);
    expect(iron).toBeDefined();
    expect(iron!.trigger.marker).toBe('ferritin');
    expect(iron!.referral.toLowerCase()).toContain('physician');
    // Four safe shapes: reports the value, attributes the guideline.
    expect(iron!.text).toContain('12 ng/mL');
    expect(iron!.text).toContain('World Health Organization');
  });

  it('emits nothing for an unflagged marker', () => {
    const normal: LabMarker = { marker: 'ferritin', value: 100, unit: 'ng_per_mL', confirmed: true, labFlag: 'normal' };
    const claims = buildMicroClaims({ labs: labResultFor([normal, crpNormal]), micronutrients, dietPattern: 'omnivore' });
    expect(claims).toHaveLength(0);
  });

  it('emits nothing from an unconfirmed lab (labs.ts ignores it upstream)', () => {
    const unconfirmed: LabMarker = { marker: 'ferritin', value: 12, unit: 'ng_per_mL', confirmed: false };
    const claims = buildMicroClaims({ labs: labResultFor([unconfirmed, crpNormal]), micronutrients, dietPattern: 'omnivore' });
    expect(claims).toHaveLength(0);
  });

  it('stays coupled to the labs action threshold — no ferritin claim in the 15-30 band', () => {
    // buildFerritinClaim's attribute cites the WHO <15 threshold. That is only
    // honest if labs.ts raises iron ONLY below 15. A client at ferritin 25 with
    // a normal hs-CRP must produce no raise_iron adjustment and therefore no
    // ferritin claim. If the threshold reverts to 30, this breaks — loudly —
    // instead of the copy quietly citing a threshold the value is above.
    const midBand: LabMarker = { marker: 'ferritin', value: 25, unit: 'ng_per_mL', confirmed: true, labFlag: 'low' };
    const lr = labResultFor([midBand, crpNormal]);
    expect(lr.adjustments.some((a) => a.kind === 'raise_iron')).toBe(false);
    expect(buildMicroClaims({ labs: lr, micronutrients, dietPattern: 'omnivore' }).some(isLabFlag)).toBe(false);
  });

  it('makes a lab_flag claim without a referral a compile error', () => {
    const build = (c: MicroClaim): MicroClaim => c;
    // prettier-ignore
    // @ts-expect-error a lab_flag claim must carry a referral string
    const bad = build({ trigger: { kind: 'lab_flag', marker: 'ferritin', flag: 'low', assayNote: '' }, text: 'x', evidence: 'ferritin_who_2020_thresholds', ingredients: [] });
    expect(bad).toBeDefined();
  });
});

describe('trigger union', () => {
  it('has no goal variant — a goal alone cannot make a claim', () => {
    // @ts-expect-error there is deliberately no goal-kind ClaimTrigger
    const t: ClaimTrigger = { kind: 'goal', goal: 'fat_loss' };
    expect(t).toBeDefined();
  });
});

describe('composition claims', () => {
  it('emits NONE when planComposition is absent (rule 1)', () => {
    const claims = buildMicroClaims({ labs: lowFerritinResult, micronutrients, dietPattern: 'omnivore' });
    expect(claims.some((c) => c.trigger.kind === 'composition')).toBe(false);
  });

  it('emits magnesium + omega-3 only when planComposition supplies the value', () => {
    const claims = buildMicroClaims({
      labs: emptyLabs,
      micronutrients,
      dietPattern: 'omnivore',
      planComposition: { magnesium: 390, omega3_epa_dha: 1.9 },
    });
    const comp = claims.filter((c) => c.trigger.kind === 'composition');
    expect(comp).toHaveLength(2);
  });

  it('scopes every composition claim to the meals we send — never "your plan averages" / "your daily intake"', () => {
    const claims = buildMicroClaims({
      labs: emptyLabs,
      micronutrients,
      dietPattern: 'omnivore',
      planComposition: { magnesium: 390, omega3_epa_dha: 1.9 },
    });
    for (const c of claims.filter((cl) => cl.trigger.kind === 'composition')) {
      const raw = c.text.toLowerCase();
      const resolved = resolveClaimCopy(c, ctx).text;
      expect(raw).not.toContain('your plan averages');
      expect(raw).not.toContain('your daily intake');
      expect(resolved).toContain('meals we send you'); // scope is explicit
      expect(resolved).not.toContain('{{'); // fully resolved
    }
  });

  it('leads the magnesium card with why we work from food (no valid blood test)', () => {
    const claims = buildMicroClaims({
      labs: emptyLabs,
      micronutrients,
      dietPattern: 'omnivore',
      planComposition: { magnesium: 390 },
    });
    const mg = claims.find((c) => c.trigger.kind === 'composition' && c.trigger.nutrient === 'magnesium');
    // Otherwise the card is a bare milligram total and the assay citation is orphaned.
    expect(mg!.text).toContain('no blood test that reliably measures magnesium status');
  });

  it('never emits a composition claim with a fabricated targetValue of 0 (rule 1)', () => {
    const claims = buildMicroClaims({
      labs: emptyLabs,
      micronutrients,
      dietPattern: 'omnivore',
      planComposition: { magnesium: 390, omega3_epa_dha: 1.9 },
    });
    for (const c of claims) {
      if (c.trigger.kind === 'composition') expect(c.trigger.targetValue).toBeGreaterThan(0);
    }
  });

  it('never produces a lab_flag claim for magnesium under any input', () => {
    const claims = buildMicroClaims({
      labs: lowFerritinResult,
      micronutrients,
      dietPattern: 'omnivore',
      planComposition: { magnesium: 390 },
    });
    // Magnesium is only ever a composition claim; the sole lab_flag builder is ferritin.
    expect(claims.filter(isLabFlag).every((c) => c.trigger.marker === 'ferritin')).toBe(true);
    const mg = claims.filter((c) => c.trigger.kind === 'composition' && c.trigger.nutrient === 'magnesium');
    expect(mg).toHaveLength(1);
  });
});

describe('diet_pattern claims reuse the micros.ts notes (single source, no drift)', () => {
  it('emits the B12 and omega-3 notes verbatim for a vegan', () => {
    const claims = buildMicroClaims({ labs: emptyLabs, micronutrients, dietPattern: 'vegan' });
    const dp = claims.filter((c) => c.trigger.kind === 'diet_pattern');
    expect(dp).toHaveLength(2);
    const b12 = dp.find((c) => c.trigger.kind === 'diet_pattern' && c.trigger.nutrient === 'vitamin_b12');
    const o3 = dp.find((c) => c.trigger.kind === 'diet_pattern' && c.trigger.nutrient === 'omega3_epa_dha');
    expect(b12!.text).toBe(PLANT_PATTERN_NOTES.vitamin_b12);
    expect(o3!.text).toBe(PLANT_PATTERN_NOTES.omega3_epa_dha);
  });
});

describe('forbidden phrases never appear in a RESOLVED claim', () => {
  it('checks emitted text after token resolution, plus referral lines', () => {
    const veganMicros = computeMicronutrientTargets(female, { dietPattern: 'vegan' });
    const sets = [
      buildMicroClaims({
        labs: lowFerritinResult,
        micronutrients,
        dietPattern: 'omnivore',
        planComposition: { magnesium: 390, omega3_epa_dha: 1.9 },
      }),
      buildMicroClaims({ labs: emptyLabs, micronutrients: veganMicros, dietPattern: 'vegan' }),
    ];
    for (const set of sets) {
      for (const c of set) {
        const text = resolveClaimCopy(c, ctx).text.toLowerCase();
        for (const phrase of FORBIDDEN_PHRASES) {
          expect(text, `claim text contains "${phrase}"`).not.toContain(phrase);
        }
        if (isLabFlag(c)) {
          const ref = c.referral.toLowerCase();
          for (const phrase of FORBIDDEN_PHRASES) {
            expect(ref, `referral contains "${phrase}"`).not.toContain(phrase);
          }
        }
      }
    }
  });
});

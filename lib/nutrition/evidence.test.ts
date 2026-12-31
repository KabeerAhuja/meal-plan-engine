import { describe, expect, it } from 'vitest';
import { EVIDENCE, type EvidenceEntry, type EvidenceGrade } from './evidence';

const GRADES: EvidenceGrade[] = ['strong', 'moderate', 'weak'];
const entries = Object.entries(EVIDENCE) as [string, EvidenceEntry][];

describe('EVIDENCE registry', () => {
  it('gives every entry a valid grade, a full citation, and at least one caveat', () => {
    for (const [key, e] of entries) {
      expect(GRADES, `${key} grade`).toContain(e.grade);
      expect(e.citation.source, `${key} source`).toBeTruthy();
      expect(e.citation.reference, `${key} reference`).toBeTruthy();
      expect(e.caveats.length, `${key} caveats`).toBeGreaterThan(0);
    }
  });

  it('grades well-powered null findings on confidence, not on how favourable they are', () => {
    // The grade describes confidence in the finding. DIETFITS is a null and is
    // graded strong because it was well powered and pre-registered.
    expect(EVIDENCE.macro_ratio_null_dietfits_2018.grade).toBe('strong');
    expect(EVIDENCE.no_diet_reduces_acm.grade).toBe('strong');
    expect(EVIDENCE.multivitamin_loftfield_2024.grade).toBe('strong');
    expect(EVIDENCE.vitamin_d_causal_direction.grade).toBe('strong');
  });
});

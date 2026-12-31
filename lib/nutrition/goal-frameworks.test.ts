import { describe, expect, it } from 'vitest';
import { EVIDENCE, type EvidenceKey } from './evidence';
import { CLAIM_EVIDENCE_KEYS } from './claims';
import {
  GOAL_FRAMEWORKS,
  resolveDeltaCopy,
  type DeltaCopyContext,
  type GoalFramework,
} from './goal-frameworks';
import type { GoalKind } from './types';

const frameworks = Object.values(GOAL_FRAMEWORKS);

/** Every evidence key a framework cites, from both its deltas and its notDoing list. */
function evidenceKeysOf(f: GoalFramework): EvidenceKey[] {
  return [...f.deltas.map((d) => d.evidence), ...f.notDoing.map((n) => n.evidence)];
}

describe('GOAL_FRAMEWORKS structure', () => {
  it('defines a framework for every GoalKind, keyed to itself', () => {
    const kinds: GoalKind[] = [
      'maintenance',
      'fat_loss',
      'muscle_gain',
      'body_recomposition',
      'endurance_performance',
      'general_health',
    ];
    for (const kind of kinds) {
      expect(GOAL_FRAMEWORKS[kind]).toBeDefined();
      expect(GOAL_FRAMEWORKS[kind].goal).toBe(kind);
    }
  });

  it('keeps maintenance a baseline — zero deltas and zero notDoing', () => {
    // If maintenance ever gets a delta, everything that diffs against it breaks.
    expect(GOAL_FRAMEWORKS.maintenance.deltas).toHaveLength(0);
    expect(GOAL_FRAMEWORKS.maintenance.notDoing).toHaveLength(0);
  });

  it('gives every goal except maintenance at least one notDoing item', () => {
    // Section 4 must never render an empty "what we're not doing" list.
    for (const f of frameworks) {
      if (f.goal === 'maintenance') continue;
      expect(f.notDoing.length, `${f.goal} has no notDoing item`).toBeGreaterThan(0);
    }
  });
});

describe('evidence wiring', () => {
  it('resolves every cited evidence key to a real registry entry', () => {
    for (const f of frameworks) {
      for (const key of evidenceKeysOf(f)) {
        expect(EVIDENCE[key], `${f.goal} cites ${key}`).toBeDefined();
      }
    }
  });

  it('has no dead citations — every EvidenceKey is referenced by a framework or a claim', () => {
    // Strict, no allowlist: every
    // entry must have a live consumer. Consumers so far: the goal frameworks
    // and the claim builders (claims.ts).
    const referenced = new Set<string>([
      ...frameworks.flatMap(evidenceKeysOf),
      ...CLAIM_EVIDENCE_KEYS,
    ]);
    for (const key of Object.keys(EVIDENCE)) {
      expect(referenced.has(key), `${key} is defined but never referenced`).toBe(true);
    }
  });

  it('body_recomposition introduces no evidence key of its own', () => {
    // It is a scheduling of fat_loss and muscle_gain; every key it uses must
    // already be used by one of them.
    const parents = new Set<string>([
      ...evidenceKeysOf(GOAL_FRAMEWORKS.fat_loss),
      ...evidenceKeysOf(GOAL_FRAMEWORKS.muscle_gain),
    ]);
    for (const key of evidenceKeysOf(GOAL_FRAMEWORKS.body_recomposition)) {
      expect(parents.has(key), `body_recomposition introduces ${key}`).toBe(true);
    }
  });
});

describe('delta copy templates', () => {
  // A representative client's resolved context. Typed DeltaCopyContext, so a
  // missing token is a compile error and Object.keys() is exactly the token set.
  const SAMPLE_CTX: DeltaCopyContext = {
    baseCal: '2,401',
    targetCal: '1,920',
    energyDeltaPct: 20,
    lossRatePctBwPerWeek: 0.65,
    baseProtein: 105,
    targetProtein: 132,
    proteinGPerKg: '2.0',
    targetFiber: 34,
    perMealProteinFloorG: 20,
    baseCarb: 375,
    targetCarb: 395,
    carbGPerKg: 6,
    carbBandLow: 6,
    carbBandHigh: 10,
    eaKcalPerKgFfm: 40,
  };

  it('leaves no unresolved {{token}} in any delta of any goal', () => {
    for (const f of frameworks) {
      for (const delta of f.deltas) {
        const { change, why } = resolveDeltaCopy(delta, SAMPLE_CTX);
        expect(change, `${f.goal} / ${delta.axis} change`).not.toContain('{{');
        expect(why, `${f.goal} / ${delta.axis} why`).not.toContain('{{');
      }
    }
  });

  it('uses only placeholders that exist in the DeltaCopyContext type', () => {
    const ctxKeys = new Set(Object.keys(SAMPLE_CTX));
    const tokenRe = /\{\{(\w+)\}\}/g;
    for (const f of frameworks) {
      for (const delta of f.deltas) {
        for (const field of [delta.change, delta.why]) {
          for (const [, token] of field.matchAll(tokenRe)) {
            expect(ctxKeys.has(token), `${f.goal} / ${delta.axis} uses {{${token}}}`).toBe(true);
          }
        }
      }
    }
  });

  it('never describes a derivation order in any framework prose', () => {
    // computeEnergyTarget runs first (NASEM EER via the activity-driven PAL
    // category) and carbohydrate is the remainder after protein and the fat
    // floor. No client-facing string may invent an architecture where macros
    // are "set first" and summed into energy. This covers headline, note,
    // deltas and notDoing — the endurance note escaped an earlier version only
    // because of where it lives, which is the wrong reason to escape a check.
    const forbidden = ['set first', 'add up to'];
    for (const f of frameworks) {
      const prose = [
        f.headline,
        f.note ?? '',
        ...f.deltas.flatMap((d) => [d.change, d.why]),
        ...f.notDoing.flatMap((n) => [n.claim, n.why]),
      ];
      for (const text of prose) {
        for (const phrase of forbidden) {
          expect(text.toLowerCase(), `${f.goal}: "${text}"`).not.toContain(phrase);
        }
      }
    }
  });

  it('does not tokenise the client-independent copy (notDoing, headlines, notes)', () => {
    for (const f of frameworks) {
      expect(f.headline).not.toContain('{{');
      if (f.note) expect(f.note).not.toContain('{{');
      for (const n of f.notDoing) {
        expect(n.claim).not.toContain('{{');
        expect(n.why).not.toContain('{{');
      }
    }
  });
});

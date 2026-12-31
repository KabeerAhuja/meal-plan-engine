import { describe, it, expect } from 'vitest';
import type { BodyStats } from '@/lib/nutrition';
import { snapshotToFoodRecords } from '@/lib/foods/snapshot';
import type { FoodRecord } from '@/lib/foods/types';
import { planWeek } from './plan';
import { FakeMealGenerator } from './generator.fake';
import type { ClientPlanRequest, ClientTargets, ClientValidationContext, WeeklyPlanRequest } from './types';

/**
 * Cross-boundary integration: the SHIPPED foods fixtures (lib/foods) must
 * produce plates that pass the real validation layer (lib/meals + lib/nutrition
 * UL logic). This catches a fixture that is nutritionally unusable — e.g. a
 * "protein" food too lean to clear the per-meal protein floor, or a food whose
 * micronutrients would trip a UL — which unit tests with hand-made foods miss.
 */
const foods = snapshotToFoodRecords();
const foodsById = new Map<string, FoodRecord>(foods.map((f) => [f.id, f]));
const proteins = foods.filter((f) => f.isProtein);
const bases = foods.filter((f) => f.isBase);

const bodyStats: BodyStats = { sex: 'male', ageYears: 40, heightCm: 180, weightKg: 82 };
const targets: ClientTargets = {
  kcalLow: 2000,
  kcalHigh: 2400,
  proteinG: 140,
  fatG: 70,
  carbG: 240,
  fiberG: 32,
  perMealProteinFloorGrams: Math.round(0.3 * 82),
  mealsPerDay: 2,
};

function request(client: ClientPlanRequest): WeeklyPlanRequest {
  return {
    weeklyRunId: 'run-int',
    weekStart: '2026-08-17',
    proteinFoodIds: proteins.slice(0, 2).map((f) => f.id),
    baseFoodIds: bases.slice(0, 2).map((f) => f.id),
    clients: [client],
  };
}

describe('foods fixtures × meal validation (integration)', () => {
  it('has enough protein and base foods to plan a week', () => {
    expect(proteins.length).toBeGreaterThanOrEqual(2);
    expect(bases.length).toBeGreaterThanOrEqual(2);
  });

  it('produces plates that PASS validation for a normal client', async () => {
    const client: ClientPlanRequest = {
      clientId: 'c-int',
      targets,
      allergens: [],
      dislikes: [],
      bodyStats,
      serveDates: ['2026-08-17', '2026-08-20'],
      slots: ['lunch', 'dinner'],
    };
    const contexts = new Map<string, ClientValidationContext>([
      ['c-int', { clientId: 'c-int', bodyStats, allergens: [], dislikes: [], targets }],
    ]);
    const { report } = await planWeek(request(client), {
      generator: new FakeMealGenerator(),
      foodsById,
      contexts,
      now: '2026-08-15T00:00:00Z',
    });
    if (!report.passed) {
      // surface the first failing issue to make a fixture regression debuggable
      const bad = report.plates.find((p) => !p.passed);
      throw new Error(`fixtures produced an invalid plate: ${JSON.stringify(bad?.issues)}`);
    }
    expect(report.passed).toBe(true);
    expect(report.escalated).toBe(false);
  });

  it('never serves a fish-allergic client any fish-containing fixture food', async () => {
    const fishProtein = proteins.find((f) => f.allergens.includes('fish'));
    // Only meaningful if the fixture set actually contains a fish protein.
    if (!fishProtein) return;

    const allergicTargets = { ...targets };
    const client: ClientPlanRequest = {
      clientId: 'c-fish',
      targets: allergicTargets,
      allergens: ['fish'],
      dislikes: [],
      bodyStats,
      serveDates: ['2026-08-17', '2026-08-20'],
      slots: ['lunch', 'dinner'],
    };
    // Force the fish protein into the week's selection to prove the generator skips it.
    const req: WeeklyPlanRequest = {
      ...request(client),
      proteinFoodIds: [fishProtein.id, ...proteins.filter((p) => p.id !== fishProtein.id).slice(0, 1).map((p) => p.id)],
    };
    const contexts = new Map<string, ClientValidationContext>([
      ['c-fish', { clientId: 'c-fish', bodyStats, allergens: ['fish'], dislikes: [], targets: allergicTargets }],
    ]);
    const { report, plates } = await planWeek(req, {
      generator: new FakeMealGenerator(),
      foodsById,
      contexts,
      now: '2026-08-15T00:00:00Z',
    });
    // No plate may contain the fish food, and the run must still validate.
    for (const plate of plates) {
      for (const item of plate.items) {
        expect(foodsById.get(item.foodId)?.allergens.includes('fish')).not.toBe(true);
      }
    }
    expect(report.passed).toBe(true);
  });
});

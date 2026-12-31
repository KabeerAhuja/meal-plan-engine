import { describe, it, expect } from 'vitest';
import type { BodyStats } from '@/lib/nutrition';
import type { FoodNutrients, FoodRecord } from '@/lib/foods/types';
import { planWeek } from './plan';
import { FakeMealGenerator } from './generator.fake';
import type {
  ClientTargets,
  ClientValidationContext,
  GeneratedPlate,
  MealGenerator,
  WeeklyPlanRequest,
} from './types';

function n(p: Partial<FoodNutrients>): FoodNutrients {
  return { kcal: 0, protein_g: 0, fat_g: 0, saturatedFat_g: 0, carb_g: 0, fiber_g: 0, micros: {}, ...p };
}

const FOODS: FoodRecord[] = [
  { id: 'chicken', fdcId: 1, name: 'Chicken', category: 'protein', isProtein: true, isBase: false, isTopper: false, allergens: [], nutrients: n({ kcal: 165, protein_g: 31, fat_g: 3.6, saturatedFat_g: 1, micros: { iron: 1 } }) },
  { id: 'beef', fdcId: 5, name: 'Lean beef', category: 'protein', isProtein: true, isBase: false, isTopper: false, allergens: [], nutrients: n({ kcal: 176, protein_g: 26, fat_g: 7, saturatedFat_g: 3, micros: { iron: 2.5, zinc: 4 } }) },
  { id: 'quinoa', fdcId: 2, name: 'Quinoa', category: 'base', isProtein: false, isBase: true, isTopper: false, allergens: [], nutrients: n({ kcal: 120, protein_g: 4.4, fat_g: 1.9, carb_g: 21, fiber_g: 2.8, micros: { magnesium: 64, iron: 1.5 } }) },
  { id: 'rice', fdcId: 6, name: 'Brown rice', category: 'base', isProtein: false, isBase: true, isTopper: false, allergens: [], nutrients: n({ kcal: 123, protein_g: 2.7, fat_g: 1, carb_g: 26, fiber_g: 1.8, micros: { magnesium: 44 } }) },
  { id: 'spinach', fdcId: 3, name: 'Spinach', category: 'vegetable', isProtein: false, isBase: false, isTopper: true, allergens: [], nutrients: n({ kcal: 23, protein_g: 2.9, carb_g: 3.6, fiber_g: 2.2, micros: { iron: 2.7, folate: 194, potassium: 558 } }) },
];
const foodsById = new Map(FOODS.map((f) => [f.id, f]));

const bodyStats: BodyStats = { sex: 'male', ageYears: 35, heightCm: 178, weightKg: 80 };
const targets: ClientTargets = { kcalLow: 1900, kcalHigh: 2300, proteinG: 130, fatG: 65, carbG: 230, fiberG: 30, perMealProteinFloorGrams: 20, mealsPerDay: 2 };
const ctx: ClientValidationContext = { clientId: 'c1', bodyStats, allergens: [], dislikes: [], targets };
const contexts = new Map([['c1', ctx]]);

const request: WeeklyPlanRequest = {
  weeklyRunId: 'run1',
  weekStart: '2026-08-17',
  proteinFoodIds: ['chicken', 'beef'],
  baseFoodIds: ['quinoa', 'rice'],
  clients: [
    { clientId: 'c1', targets, allergens: [], dislikes: [], bodyStats, serveDates: ['2026-08-17', '2026-08-20'], slots: ['lunch', 'dinner'] },
  ],
};

describe('planWeek', () => {
  it('the fake generator produces plates that pass validation', async () => {
    const { report } = await planWeek(request, {
      generator: new FakeMealGenerator(),
      foodsById,
      contexts,
      now: '2026-08-15T00:00:00Z',
    });
    expect(report.passed).toBe(true);
    expect(report.escalated).toBe(false);
    // 2 serve dates × 2 slots = 4 plates
    expect(report.totals.plates).toBe(4);
  });

  it('regenerates on failure, then succeeds', async () => {
    let calls = 0;
    const flaky: MealGenerator = {
      async generate(req): Promise<GeneratedPlate[]> {
        calls += 1;
        const good = { foodId: 'chicken', grams: 200, role: 'protein' as const };
        const empty: GeneratedPlate[] = req.clients.flatMap((c) =>
          c.serveDates.flatMap((d) => c.slots.map((s) => ({ clientId: c.clientId, serveDate: d, mealSlot: s, items: [] }))),
        );
        if (calls < 2) return empty; // attempt 1 fails (empty plates)
        return req.clients.flatMap((c) =>
          c.serveDates.flatMap((d) => c.slots.map((s) => ({ clientId: c.clientId, serveDate: d, mealSlot: s, items: [good, { foodId: 'quinoa', grams: 220, role: 'base' as const }] }))),
        );
      },
    };
    const { report } = await planWeek(request, { generator: flaky, foodsById, contexts, now: '2026-08-15T00:00:00Z' });
    expect(calls).toBe(2);
    expect(report.passed).toBe(true);
    expect(report.attempt).toBe(2);
  });

  it('escalates after exhausting max attempts', async () => {
    const alwaysBad: MealGenerator = {
      async generate(req): Promise<GeneratedPlate[]> {
        return req.clients.flatMap((c) =>
          c.serveDates.flatMap((d) => c.slots.map((s) => ({ clientId: c.clientId, serveDate: d, mealSlot: s, items: [] }))),
        );
      },
    };
    const { report } = await planWeek(request, { generator: alwaysBad, foodsById, contexts, now: '2026-08-15T00:00:00Z', maxAttempts: 3 });
    expect(report.passed).toBe(false);
    expect(report.escalated).toBe(true);
    expect(report.attempt).toBe(3);
  });
});

import { describe, it, expect } from 'vitest';
import type { BodyStats } from '@/lib/nutrition';
import type { FoodNutrients, FoodRecord } from '@/lib/foods/types';
import { validatePlate, validateWeeklyRun } from './validate';
import type {
  ClientTargets,
  ClientValidationContext,
  GeneratedPlate,
} from './types';

// --- self-contained foods fixture (no dependency on lib/foods snapshot) ------
function nutrients(p: Partial<FoodNutrients> & { micros?: FoodNutrients['micros'] }): FoodNutrients {
  return {
    kcal: p.kcal ?? 0,
    protein_g: p.protein_g ?? 0,
    fat_g: p.fat_g ?? 0,
    saturatedFat_g: p.saturatedFat_g ?? 0,
    carb_g: p.carb_g ?? 0,
    fiber_g: p.fiber_g ?? 0,
    micros: p.micros ?? {},
  };
}

const FOODS: FoodRecord[] = [
  {
    id: 'chicken',
    fdcId: 1,
    name: 'Chicken breast',
    category: 'protein',
    isProtein: true,
    isBase: false,
    isTopper: false,
    allergens: [],
    nutrients: nutrients({ kcal: 165, protein_g: 31, fat_g: 3.6, saturatedFat_g: 1, micros: { iron: 1, zinc: 1, vitamin_b12: 0.3, potassium: 256 } }),
  },
  {
    id: 'quinoa',
    fdcId: 2,
    name: 'Cooked quinoa',
    category: 'base',
    isProtein: false,
    isBase: true,
    isTopper: false,
    allergens: [],
    nutrients: nutrients({ kcal: 120, protein_g: 4.4, fat_g: 1.9, carb_g: 21, fiber_g: 2.8, micros: { magnesium: 64, iron: 1.5, potassium: 172, folate: 42 } }),
  },
  {
    id: 'spinach',
    fdcId: 3,
    name: 'Baby spinach',
    category: 'vegetable',
    isProtein: false,
    isBase: false,
    isTopper: true,
    allergens: [],
    nutrients: nutrients({ kcal: 23, protein_g: 2.9, carb_g: 3.6, fiber_g: 2.2, micros: { iron: 2.7, magnesium: 79, folate: 194, potassium: 558, calcium: 99 } }),
  },
  {
    id: 'salmon',
    fdcId: 4,
    name: 'Salmon',
    category: 'protein',
    isProtein: true,
    isBase: false,
    isTopper: false,
    allergens: ['fish'],
    nutrients: nutrients({ kcal: 208, protein_g: 20, fat_g: 13, saturatedFat_g: 3, micros: { omega3_epa_dha: 2000, vitamin_b12: 3, vitamin_d: 11 } }),
  },
  {
    // Synthetic high-iron food used only to force a UL breach in tests.
    id: 'iron_bomb',
    fdcId: null,
    name: 'Iron test concentrate',
    category: 'topper',
    isProtein: false,
    isBase: false,
    isTopper: true,
    allergens: [],
    nutrients: nutrients({ kcal: 50, protein_g: 1, micros: { iron: 500 } }),
  },
];

const foodsById = new Map(FOODS.map((f) => [f.id, f]));

const bodyStats: BodyStats = { sex: 'male', ageYears: 35, heightCm: 178, weightKg: 80 };
const targets: ClientTargets = {
  kcalLow: 1900,
  kcalHigh: 2300,
  proteinG: 130,
  fatG: 65,
  carbG: 230,
  fiberG: 30,
  perMealProteinFloorGrams: 20,
  mealsPerDay: 2,
};
const ctx: ClientValidationContext = { clientId: 'c1', bodyStats, allergens: [], dislikes: [], targets };

function plate(items: GeneratedPlate['items'], over: Partial<GeneratedPlate> = {}): GeneratedPlate {
  return { clientId: 'c1', serveDate: '2026-08-17', mealSlot: 'lunch', items, ...over };
}

describe('validatePlate', () => {
  it('passes a normal plate', () => {
    const v = validatePlate(
      plate([
        { foodId: 'chicken', grams: 200, role: 'protein' },
        { foodId: 'quinoa', grams: 220, role: 'base' },
        { foodId: 'spinach', grams: 90, role: 'vegetable' },
      ]),
      ctx,
      foodsById,
    );
    expect(v.issues.filter((i) => i.severity === 'fail')).toHaveLength(0);
    expect(v.passed).toBe(true);
    // recomputed, not model-supplied
    expect(v.proteinGrams).toBeGreaterThan(60);
  });

  it('POISON: rejects a plate that breaches the iron UL', () => {
    const v = validatePlate(
      plate([
        { foodId: 'chicken', grams: 180, role: 'protein' },
        { foodId: 'iron_bomb', grams: 80, role: 'topper' }, // 400 mg iron >> 45 mg UL
      ]),
      ctx,
      foodsById,
    );
    expect(v.passed).toBe(false);
    expect(v.issues.some((i) => i.code === 'ul_breach')).toBe(true);
    const ul = v.ulAssessments.find((a) => a.nutrient === 'iron');
    expect(ul?.status).toBe('exceeds_ul');
  });

  it('POISON: rejects a plate containing an excluded allergen', () => {
    const fishCtx: ClientValidationContext = { ...ctx, allergens: ['fish'] };
    const v = validatePlate(
      plate([
        { foodId: 'salmon', grams: 150, role: 'protein' },
        { foodId: 'quinoa', grams: 200, role: 'base' },
      ]),
      fishCtx,
      foodsById,
    );
    expect(v.passed).toBe(false);
    const allergen = v.issues.find((i) => i.code === 'allergen');
    expect(allergen).toBeDefined();
    expect((allergen?.data?.allergens as string[]) ?? []).toContain('fish');
  });

  it('does NOT false-alarm on magnesium from food (UL is supplemental-only)', () => {
    // 500 g spinach = 395 mg magnesium, well over the 350 mg UL — but the UL is
    // supplemental-only, so food magnesium must NOT trip it.
    const v = validatePlate(
      plate([
        { foodId: 'chicken', grams: 200, role: 'protein' },
        { foodId: 'spinach', grams: 500, role: 'vegetable' },
      ]),
      ctx,
      foodsById,
    );
    expect(v.issues.some((i) => i.code === 'ul_breach')).toBe(false);
    const mg = v.ulAssessments.find((a) => a.nutrient === 'magnesium');
    expect(mg?.status).not.toBe('exceeds_ul');
  });

  it('fails a plate below the per-meal protein floor', () => {
    const v = validatePlate(plate([{ foodId: 'spinach', grams: 80, role: 'vegetable' }]), ctx, foodsById);
    expect(v.passed).toBe(false);
    expect(v.issues.some((i) => i.code === 'protein_floor')).toBe(true);
  });

  it('fails an empty plate and an unknown food', () => {
    expect(validatePlate(plate([]), ctx, foodsById).issues.some((i) => i.code === 'empty_plate')).toBe(true);
    const v = validatePlate(plate([{ foodId: 'ghost', grams: 100, role: 'protein' }]), ctx, foodsById);
    expect(v.issues.some((i) => i.code === 'unknown_food')).toBe(true);
  });

  it('flags a dislike as a warning, not a failure', () => {
    const dctx: ClientValidationContext = { ...ctx, dislikes: ['quinoa'] };
    const v = validatePlate(
      plate([
        { foodId: 'chicken', grams: 200, role: 'protein' },
        { foodId: 'quinoa', grams: 220, role: 'base' },
      ]),
      dctx,
      foodsById,
    );
    const dislike = v.issues.find((i) => i.code === 'dislike');
    expect(dislike?.severity).toBe('warn');
  });
});

describe('validateWeeklyRun', () => {
  const contexts = new Map([['c1', ctx]]);

  it('reports passed when every plate is valid', () => {
    const plates = [
      plate([
        { foodId: 'chicken', grams: 200, role: 'protein' },
        { foodId: 'quinoa', grams: 220, role: 'base' },
      ]),
    ];
    const report = validateWeeklyRun('run1', plates, contexts, foodsById, { attempt: 1, generatedAt: '2026-08-15T00:00:00Z' });
    expect(report.passed).toBe(true);
    expect(report.totals.failed).toBe(0);
  });

  it('fails the run and counts a failure when a plate breaches a UL', () => {
    const plates = [
      plate([
        { foodId: 'chicken', grams: 180, role: 'protein' },
        { foodId: 'iron_bomb', grams: 80, role: 'topper' },
      ]),
    ];
    const report = validateWeeklyRun('run1', plates, contexts, foodsById, { attempt: 1, generatedAt: '2026-08-15T00:00:00Z' });
    expect(report.passed).toBe(false);
    expect(report.totals.failed).toBe(1);
  });

  it('hard-fails a plate for a client with no validation context', () => {
    const plates = [plate([{ foodId: 'chicken', grams: 200, role: 'protein' }], { clientId: 'unknown' })];
    const report = validateWeeklyRun('run1', plates, contexts, foodsById, { attempt: 1, generatedAt: '2026-08-15T00:00:00Z' });
    expect(report.passed).toBe(false);
  });
});

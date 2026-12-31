import { describe, expect, it } from 'vitest';

import type { FetchLike } from './usda';
import { UsdaFoodsSource, inferAllergens, inferCategory } from './usda';

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });

function makeSource(fetchImpl: FetchLike) {
  return new UsdaFoodsSource({ apiKey: 'test-key', fetchImpl, baseUrl: 'https://fdc.test/fdc/v1' });
}

// A Foundation-detail payload: nutrients in the { nutrient: { id }, amount } shape.
const SALMON_DETAIL = {
  fdcId: 175167,
  description: 'Fish, salmon, Atlantic, cooked',
  dataType: 'Foundation',
  foodCategory: { description: 'Finfish and Shellfish Products' },
  foodNutrients: [
    { nutrient: { id: 1008, unitName: 'KCAL' }, amount: 206 },
    { nutrient: { id: 1003 }, amount: 22 },
    { nutrient: { id: 1004 }, amount: 12 },
    { nutrient: { id: 1258 }, amount: 3 },
    { nutrient: { id: 1005 }, amount: 0 },
    { nutrient: { id: 1079 }, amount: 0 },
    { nutrient: { id: 1089 }, amount: 0.34 }, // iron mg
    { nutrient: { id: 1114 }, amount: 13 }, // vitamin D mcg
    { nutrient: { id: 1178 }, amount: 3.2 }, // B12 mcg
    { nutrient: { id: 1278 }, amount: 0.69 }, // EPA g
    { nutrient: { id: 1272 }, amount: 1.46 }, // DHA g
    { nutrient: { id: 1087 }, amount: 15 }, // calcium mg
  ],
};

describe('UsdaFoodsSource.getByFdcId', () => {
  it('maps a Foundation detail payload (nutrient/amount shape) to FoodNutrients', async () => {
    const src = makeSource(async () => json(SALMON_DETAIL));
    const rec = await src.getByFdcId(175167);

    expect(rec).not.toBeNull();
    expect(rec!.fdcId).toBe(175167);
    expect(rec!.dataSource).toBe('foundation');
    expect(rec!.nutrients.kcal).toBe(206);
    expect(rec!.nutrients.protein_g).toBe(22);
    expect(rec!.nutrients.saturatedFat_g).toBe(3);
    expect(rec!.nutrients.micros.iron).toBe(0.34);
    expect(rec!.nutrients.micros.vitamin_d).toBe(13);
    expect(rec!.nutrients.micros.vitamin_b12).toBe(3.2);
    expect(rec!.nutrients.micros.calcium).toBe(15);
    // EPA + DHA summed and converted g -> mg: (0.69 + 1.46) * 1000 = 2150
    expect(rec!.nutrients.micros.omega3_epa_dha).toBe(2150);
    // fish inferred from the name; category inferred as protein
    expect(rec!.allergens).toEqual(['fish']);
    expect(rec!.category).toBe('protein');
    expect(rec!.isProtein).toBe(true);
  });

  it('returns null on a 404', async () => {
    const src = makeSource(async () => new Response('', { status: 404 }));
    expect(await src.getByFdcId(1)).toBeNull();
  });

  it('throws on a non-404 error status', async () => {
    const src = makeSource(async () => new Response('', { status: 500 }));
    await expect(src.getByFdcId(1)).rejects.toThrow(/500/);
  });
});

describe('UsdaFoodsSource.search', () => {
  it('reads the search shape (nutrientId/value) and converts vitamin D IU -> mcg', async () => {
    const searchBody = {
      foods: [
        {
          fdcId: 999001,
          description: 'Milk, whole, 3.25% milkfat',
          dataType: 'SR Legacy',
          foodNutrients: [
            { nutrientId: 1008, value: 61 },
            { nutrientId: 1110, value: 51 }, // vitamin D in IU -> 51/40 = 1.275 -> 1.28
            { nutrientId: 1087, value: 113 }, // calcium
          ],
        },
      ],
      totalHits: 1,
    };
    // Foundation returns nothing, so the SR Legacy fallback is used.
    const src = makeSource(async (url) =>
      /dataType=Foundation/.test(url) ? json({ foods: [] }) : json(searchBody),
    );

    const results = await src.search('milk', 5);
    expect(results).toHaveLength(1);
    expect(results[0].dataSource).toBe('sr_legacy');
    expect(results[0].nutrients.micros.vitamin_d).toBe(1.27); // 51 IU / 40 = 1.275, rounded
    expect(results[0].nutrients.micros.calcium).toBe(113);
    expect(results[0].allergens).toEqual(['milk']);
  });

  it('prefers Foundation and does not call the SR Legacy fallback when Foundation hits', async () => {
    const calls: string[] = [];
    const foundationBody = {
      foods: [
        {
          fdcId: 111,
          description: 'Broccoli, raw',
          dataType: 'Foundation',
          foodNutrients: [{ nutrientId: 1008, value: 34 }],
        },
      ],
    };
    const src = makeSource(async (url) => {
      calls.push(url);
      return json(foundationBody);
    });

    const results = await src.search('broccoli');
    expect(results).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/dataType=Foundation/);
  });
});

describe('inferAllergens (conservative heuristic)', () => {
  it('tags the obvious cases', () => {
    expect(inferAllergens('Grilled shrimp skewer')).toEqual(['shellfish']);
    expect(inferAllergens('Tahini dressing')).toEqual(['sesame']);
    expect(inferAllergens('Firm tofu')).toEqual(['soy']);
    expect(inferAllergens('Raw almonds')).toEqual(['tree_nuts']);
    expect(inferAllergens('Whole-wheat pasta')).toEqual(['wheat']);
  });

  it('returns nothing for an allergen-free name', () => {
    expect(inferAllergens('Steamed broccoli')).toEqual([]);
  });
});

describe('inferCategory', () => {
  it('classifies by keyword, defaulting to other', () => {
    expect(inferCategory('Chicken breast')).toBe('protein');
    expect(inferCategory('Brown rice, cooked')).toBe('base');
    expect(inferCategory('Baby spinach')).toBe('vegetable');
    expect(inferCategory('Extra-virgin olive oil')).toBe('fat');
    expect(inferCategory('Ground cinnamon')).toBe('seasoning');
  });
});

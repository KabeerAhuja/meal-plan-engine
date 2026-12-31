import { describe, expect, it } from 'vitest';

import { FakeFoodsSource } from './fake';
import { FOOD_FIXTURES } from './fixtures';

describe('FakeFoodsSource', () => {
  const src = new FakeFoodsSource();

  it('returns a fixture by fdc id', async () => {
    const chicken = FOOD_FIXTURES.find((f) => f.name.startsWith('Chicken'))!;
    const rec = await src.getByFdcId(chicken.fdcId!);
    expect(rec).not.toBeNull();
    expect(rec!.name).toBe(chicken.name);
    expect(rec!.nutrients.protein_g).toBe(chicken.nutrients.protein_g);
  });

  it('returns null for an unknown fdc id', async () => {
    expect(await src.getByFdcId(-1)).toBeNull();
  });

  it('searches by case-insensitive substring', async () => {
    const results = await src.search('SALMON');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((r) => r.name.toLowerCase().includes('salmon'))).toBe(true);
  });

  it('honours the limit and returns nothing for a blank query', async () => {
    expect(await src.search('')).toEqual([]);
    const two = await src.search('cooked', 2);
    expect(two.length).toBeLessThanOrEqual(2);
  });

  it('serves an overridden snapshot', async () => {
    const custom = new FakeFoodsSource({ snapshot: [FOOD_FIXTURES[0]] });
    expect(await custom.search('cooked')).toHaveLength(
      FOOD_FIXTURES[0].name.toLowerCase().includes('cooked') ? 1 : 0,
    );
  });

  it('every fixture is per-100g-plausible and carries a category', () => {
    for (const f of FOOD_FIXTURES) {
      expect(f.fdcId).toBeTypeOf('number');
      expect(f.nutrients.kcal).toBeGreaterThanOrEqual(0);
      expect(f.category).toBeTruthy();
      // role flags are consistent with category for batch foods
      if (f.category === 'protein') expect(f.isProtein).toBe(true);
      if (f.category === 'base') expect(f.isBase).toBe(true);
    }
    expect(FOOD_FIXTURES.length).toBeGreaterThanOrEqual(30);
  });
});

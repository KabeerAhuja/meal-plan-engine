import { describe, expect, it } from 'vitest';
import { dietAllows } from './diet';
import { snapshotToFoodRecords } from './snapshot';

const foods = snapshotToFoodRecords();
const allows = (name: string, diet: Parameters<typeof dietAllows>[1]) =>
  dietAllows(foods.find((f) => f.name.startsWith(name))!, diet);

describe('dietAllows', () => {
  it('applies each pattern', () => {
    expect(allows('Lean ground beef', 'omnivore')).toBe(true);
    expect(allows('Turkey breast', 'pescatarian')).toBe(false);
    expect(allows('Atlantic salmon', 'pescatarian')).toBe(true);
    expect(allows('Atlantic salmon', 'vegetarian')).toBe(false);
    expect(allows('Egg', 'vegetarian')).toBe(true);
    expect(allows('Egg', 'vegan')).toBe(false);
    expect(allows('Feta', 'vegan')).toBe(false);
    expect(allows('Lentils', 'vegan')).toBe(true);
  });
});

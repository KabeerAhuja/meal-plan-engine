import { FOOD_FIXTURES } from './fixtures';
import type { FoodRecord, NewFoodRecord } from './types';

/** The built-in food catalogue as full records, with ids that are stable across runs. */
export function snapshotToFoodRecords(
  snapshot: readonly NewFoodRecord[] = FOOD_FIXTURES,
): FoodRecord[] {
  return snapshot.map((rec) => ({
    ...rec,
    id:
      rec.fdcId !== null
        ? `fixture-fdc-${rec.fdcId}`
        : `fixture-${rec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`,
  }));
}

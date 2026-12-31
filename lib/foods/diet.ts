import type { DietPattern } from '@/lib/nutrition';
import type { FoodRecord } from './types';

/** Land-animal flesh, matched by name because the catalogue has no such field. */
const MEAT = /\b(chicken|turkey|beef|pork|lamb|bacon|ham|sausage|duck|veal|bison|venison)\b/i;

/** Whether a food fits a client's diet. Fish, dairy and egg come from allergen tags. */
export function dietAllows(food: FoodRecord, diet: DietPattern = 'omnivore'): boolean {
  if (diet === 'omnivore') return true;
  if (MEAT.test(food.name)) return false;
  if (diet === 'pescatarian') return true;
  const has = (...tags: string[]) => food.allergens.some((a) => tags.includes(a));
  if (has('fish', 'shellfish')) return false;
  return diet === 'vegetarian' || !has('milk', 'eggs');
}

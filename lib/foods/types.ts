/**
 * Canonical food + nutrient shapes. This file is the CONTRACT shared by:
 *   - lib/foods/*   (USDA ingest, the source adapter, the fixture snapshot)
 *   - lib/meals/*   (the validation layer that recomputes plate nutrients)
 *
 * ── The one invariant that matters ────────────────────────────────────────
 * `FoodNutrients` is stated PER 100 g of edible portion, and micronutrient
 * units are IDENTICAL to the DRI table units in lib/nutrition/dri-tables.ts so
 * that a recomputed intake can be compared against a target or a UL with no
 * conversion:
 *     iron mg · magnesium mg · vitamin_d mcg · vitamin_b12 mcg ·
 *     omega3_epa_dha mg · zinc mg · calcium mg · folate mcg_DFE · potassium mg
 * Store nothing per-serving. Every portioning calc multiplies by grams/100.
 *
 * Micronutrients are keyed by `MicronutrientKey` (the nutrition engine's own
 * enum) so a food total joins directly onto a target or `assessUpperLimit`.
 */
import type { MicronutrientKey } from '@/lib/nutrition';

/** The nine allergens US law requires a "Contains:" declaration for. Sesame
 * became the 9th major allergen under the FASTER Act (Jan 2023) — it is easy to
 * forget and its omission is the classic label-compliance failure, so it is a
 * first-class member of this union, not an afterthought. */
export type Allergen =
  | 'milk'
  | 'eggs'
  | 'fish'
  | 'shellfish'
  | 'tree_nuts'
  | 'peanuts'
  | 'wheat'
  | 'soy'
  | 'sesame';

export const ALL_ALLERGENS: readonly Allergen[] = [
  'milk',
  'eggs',
  'fish',
  'shellfish',
  'tree_nuts',
  'peanuts',
  'wheat',
  'soy',
  'sesame',
] as const;

/**
 * Primary role in the weekly batch model. The boolean role flags on
 * `FoodRecord` are DERIVED from it via `rolesFromCategory`.
 */
export type FoodCategory = 'protein' | 'base' | 'vegetable' | 'topper' | 'fat' | 'seasoning';

/** Derive the batch-model role flags from the stored category. Single source of
 * truth so ingest (write) and the meal adapter (read) never disagree. */
export function rolesFromCategory(category: FoodCategory): {
  isProtein: boolean;
  isBase: boolean;
  isTopper: boolean;
} {
  return {
    isProtein: category === 'protein',
    isBase: category === 'base',
    // Toppers and vegetables both finish a plate individually.
    isTopper: category === 'topper' || category === 'vegetable',
  };
}

/**
 * Macro + micro content PER 100 g edible portion. Micros are partial: a food
 * simply may not contain (or USDA may not report) a given nutrient. A missing
 * micro is treated as 0 by the validation layer — never as "unknown", because
 * for a UL breach the conservative assumption is the amount we can account for.
 */
export interface FoodNutrients {
  kcal: number;
  protein_g: number;
  fat_g: number;
  saturatedFat_g: number;
  carb_g: number;
  fiber_g: number;
  /** Per 100 g, keyed by MicronutrientKey, in DRI units (see file docblock). */
  micros: Partial<Record<MicronutrientKey, number>>;
}

/**
 * A row in the `foods` catalogue. `nutrients` is the jsonb column; the three
 * boolean role flags mirror the table and let the batch model pick the week's
 * proteins/bases without parsing `category`.
 */
export interface FoodRecord {
  id: string;
  /** USDA FoodData Central id. Null for hand-entered foods (e.g. house recipes). */
  fdcId: number | null;
  name: string;
  category: FoodCategory;
  nutrients: FoodNutrients;
  isProtein: boolean;
  isBase: boolean;
  isTopper: boolean;
  allergens: Allergen[];
  /** Which USDA dataset the row came from, for provenance/audit. */
  dataSource?: 'foundation' | 'sr_legacy' | 'house';
}

/** Insert-shape for a food before it has a DB id. */
export type NewFoodRecord = Omit<FoodRecord, 'id'>;

/**
 * A food source: the USDA FoodData Central API in production, a fixture snapshot
 * in tests / when FOODS_MODE=fake. Both satisfy this interface so the ingest
 * pipeline is identical either way.
 */
export interface FoodsSource {
  /** Look up one food by its FDC id, or null if absent. */
  getByFdcId(fdcId: number): Promise<NewFoodRecord | null>;
  /**
   * Search by name. Foundation Foods first, SR Legacy as fallback — the ordering
   * that gives the most complete nutrient panels. Returns best matches first.
   */
  search(query: string, limit?: number): Promise<NewFoodRecord[]>;
}

/** Scale a per-100g nutrient panel to an actual gram weight. */
export function scaleNutrients(n: FoodNutrients, grams: number): FoodNutrients {
  const f = grams / 100;
  const micros: Partial<Record<MicronutrientKey, number>> = {};
  for (const [k, v] of Object.entries(n.micros) as [MicronutrientKey, number][]) {
    micros[k] = v * f;
  }
  return {
    kcal: n.kcal * f,
    protein_g: n.protein_g * f,
    fat_g: n.fat_g * f,
    saturatedFat_g: n.saturatedFat_g * f,
    carb_g: n.carb_g * f,
    fiber_g: n.fiber_g * f,
    micros,
  };
}

/** Sum any number of nutrient panels (already scaled to grams). */
export function sumNutrients(panels: FoodNutrients[]): FoodNutrients {
  const acc: FoodNutrients = {
    kcal: 0,
    protein_g: 0,
    fat_g: 0,
    saturatedFat_g: 0,
    carb_g: 0,
    fiber_g: 0,
    micros: {},
  };
  for (const p of panels) {
    acc.kcal += p.kcal;
    acc.protein_g += p.protein_g;
    acc.fat_g += p.fat_g;
    acc.saturatedFat_g += p.saturatedFat_g;
    acc.carb_g += p.carb_g;
    acc.fiber_g += p.fiber_g;
    for (const [k, v] of Object.entries(p.micros) as [MicronutrientKey, number][]) {
      acc.micros[k] = (acc.micros[k] ?? 0) + v;
    }
  }
  return acc;
}

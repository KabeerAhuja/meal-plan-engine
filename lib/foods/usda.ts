/**
 * USDA FoodData Central (FDC) adapter — the REAL {@link FoodsSource}.
 *
 * Data licence: FDC is CC0 / U.S. public domain. Results may be cached
 * locally, which is better than hitting the API on every request. The published rate limit is 1000 requests/hour per API key, so an
 * app should import a curated list once and read its own copy at request time.
 *
 * Two FDC quirks this file exists to absorb:
 *
 *  1. FDC returns nutrients in TWO different shapes depending on the endpoint:
 *       - GET /food/{id}      (Foundation detail):  { nutrient: { id }, amount }
 *       - POST/GET /foods/search (list):            { nutrientId, value }
 *     {@link readNutrientEntry} normalises both.
 *
 *  2. Data-type coverage differs. Foundation Foods carry the fullest, lab-measured
 *     nutrient panels but cover fewer items; SR Legacy is broader but older. We
 *     request Foundation first and fall back to SR Legacy only when Foundation
 *     returns nothing — the ordering that yields the most complete micronutrient
 *     panels (see {@link FoodsSource.search}).
 *
 * The adapter takes an injected `fetch` so it is testable with no network.
 */
import { z } from 'zod';
import type { MicronutrientKey } from '@/lib/nutrition';
import { rolesFromCategory } from './types';
import type {
  Allergen,
  FoodCategory,
  FoodNutrients,
  FoodsSource,
  NewFoodRecord,
} from './types';

/** Injectable transport. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const FDC_BASE_URL = 'https://api.nal.usda.gov/fdc/v1';

// ---------------------------------------------------------------------------
// Nutrient id map
// ---------------------------------------------------------------------------

/**
 * FDC nutrient number -> FoodNutrients macro field. FDC "nutrient ids"/"numbers"
 * are stable identifiers; using the number rather than the display name avoids
 * breaking when USDA tweaks a label.
 */
const MACRO_BY_FDC_ID: Record<number, keyof Omit<FoodNutrients, 'micros'>> = {
  1008: 'kcal', // Energy (kcal)
  1003: 'protein_g', // Protein
  1004: 'fat_g', // Total lipid (fat)
  1258: 'saturatedFat_g', // Fatty acids, total saturated
  1005: 'carb_g', // Carbohydrate, by difference
  1079: 'fiber_g', // Fiber, total dietary
};

/**
 * FDC nutrient number -> MicronutrientKey. Units already match the DRI table
 * units the contract requires, EXCEPT vitamin D, which FDC also reports in IU
 * (1110) — handled specially in {@link mapFdcFoodToNewFoodRecord}. EPA (1278) and
 * DHA (1272) are summed into `omega3_epa_dha`, so they are handled specially too
 * and are intentionally absent from this direct map.
 */
const MICRO_BY_FDC_ID: Record<number, MicronutrientKey> = {
  1089: 'iron', // Iron, Fe (mg)
  1090: 'magnesium', // Magnesium, Mg (mg)
  1114: 'vitamin_d', // Vitamin D (D2 + D3) (mcg)
  1178: 'vitamin_b12', // Vitamin B-12 (mcg)
  1095: 'zinc', // Zinc, Zn (mg)
  1087: 'calcium', // Calcium, Ca (mg)
  1190: 'folate', // Folate, DFE (mcg_DFE)
  1092: 'potassium', // Potassium, K (mg)
};

const FDC_ID_VITAMIN_D_IU = 1110; // Vitamin D (D2 + D3), International Units
const FDC_ID_EPA = 1278; // PUFA 20:5 n-3 (EPA), mg-basis after g->mg conversion
const FDC_ID_DHA = 1272; // PUFA 22:6 n-3 (DHA)

/** IU -> mcg for vitamin D. 1 mcg cholecalciferol = 40 IU, so mcg = IU / 40. */
const VITAMIN_D_IU_PER_MCG = 40;

// ---------------------------------------------------------------------------
// Allergen inference
// ---------------------------------------------------------------------------

/**
 * Keyword -> allergen. SAFETY-CONSERVATIVE HEURISTIC: this infers the presence of
 * an allergen from a food's name/category only. It errs toward tagging (a false
 * positive is a missed sale; a false negative is an allergic reaction), but it is
 * still a heuristic and can miss compound ingredients. House recipes and any
 * plated dish MUST set `allergens` explicitly rather than trust inference.
 */
const ALLERGEN_KEYWORDS: ReadonlyArray<readonly [RegExp, Allergen]> = [
  // Trailing `s?` so plurals ("almonds", "eggs") still match; the classes stay
  // narrow enough that a false positive is at worst an over-cautious exclusion.
  [/\b(salmon|tuna|cod|tilapia|halibut|sardines?|anchov(?:y|ies)|trout|mackerel|fish)\b/i, 'fish'],
  [/\b(shrimps?|prawns?|crab|lobster|clams?|mussels?|oysters?|scallops?|shellfish|crayfish)\b/i, 'shellfish'],
  [/\b(milk|yogurt|yoghurt|cheese|feta|butter|cream|whey|casein|dairy|ghee)\b/i, 'milk'],
  [/\b(eggs?|albumen)\b/i, 'eggs'],
  [/\b(tofu|tempeh|soya?|soybeans?|edamame|miso)\b/i, 'soy'],
  [/\b(almonds?|walnuts?|cashews?|pecans?|pistachios?|hazelnuts?|macadamias?|brazil nuts?|tree nuts?)\b/i, 'tree_nuts'],
  [/\b(peanuts?|groundnuts?)\b/i, 'peanuts'],
  [/\b(wheat|pasta|bread|couscous|farro|bulgur|semolina|flour|seitan|barley|rye)\b/i, 'wheat'],
  [/\b(sesame|tahini)\b/i, 'sesame'],
];

/**
 * Infer allergens from a food name (and optional category label). Conservative:
 * see {@link ALLERGEN_KEYWORDS}. Returns a de-duplicated list.
 */
export function inferAllergens(name: string, categoryLabel?: string | null): Allergen[] {
  const haystack = `${name} ${categoryLabel ?? ''}`;
  const found = new Set<Allergen>();
  for (const [pattern, allergen] of ALLERGEN_KEYWORDS) {
    if (pattern.test(haystack)) found.add(allergen);
  }
  return [...found];
}

// ---------------------------------------------------------------------------
// Category inference
// ---------------------------------------------------------------------------

const CATEGORY_KEYWORDS: ReadonlyArray<readonly [RegExp, FoodCategory]> = [
  [
    /\b(chicken|turkey|beef|pork|salmon|tuna|cod|fish|shrimp|tofu|tempeh|egg|lentil|chickpea|bean|yogurt|yoghurt)\b/i,
    'protein',
  ],
  [/\b(rice|quinoa|oat|potato|pasta|farro|couscous|bread|barley|bulgur|noodle)\b/i, 'base'],
  [/\b(spinach|broccoli|kale|pepper|tomato|carrot|zucchini|cabbage|lettuce|cucumber)\b/i, 'vegetable'],
  [/\b(oil|avocado|butter|ghee|tahini)\b/i, 'fat'],
  [/\b(seed|nut|almond|walnut|pecan|cashew|pistachio)\b/i, 'topper'],
];

/**
 * Best-effort category from a food name. Defaults to 'seasoning' (the enum's
 * catch-all). USDA imports rarely carry a clean role signal, so curated ingest and
 * house recipes should override `category` explicitly.
 */
export function inferCategory(name: string, categoryLabel?: string | null): FoodCategory {
  const haystack = `${name} ${categoryLabel ?? ''}`;
  for (const [pattern, category] of CATEGORY_KEYWORDS) {
    if (pattern.test(haystack)) return category;
  }
  return 'seasoning';
}

// ---------------------------------------------------------------------------
// FDC response validation (Zod at the boundary)
// ---------------------------------------------------------------------------

/**
 * A single nutrient row. Permissive because FDC uses two shapes:
 *   Foundation detail: { nutrient: { id, unitName }, amount }
 *   search list:       { nutrientId, unitName, value }
 * We validate loosely and reconcile in {@link readNutrientEntry}.
 */
const FdcNutrientEntrySchema = z
  .object({
    nutrient: z
      .object({ id: z.number().optional(), unitName: z.string().optional() })
      .optional(),
    nutrientId: z.number().optional(),
    unitName: z.string().optional(),
    amount: z.number().optional(),
    value: z.number().optional(),
  })
  .passthrough();

type FdcNutrientEntry = z.infer<typeof FdcNutrientEntrySchema>;

/** foodCategory may be a string or an object with a `description`. */
const FdcFoodCategorySchema = z.union([
  z.string(),
  z.object({ description: z.string().optional() }).passthrough(),
]);

const FdcFoodSchema = z
  .object({
    fdcId: z.number(),
    description: z.string(),
    dataType: z.string().optional(),
    foodCategory: FdcFoodCategorySchema.optional(),
    foodNutrients: z.array(FdcNutrientEntrySchema).default([]),
  })
  .passthrough();

type FdcFood = z.infer<typeof FdcFoodSchema>;

const FdcSearchResponseSchema = z
  .object({
    foods: z.array(FdcFoodSchema).default([]),
    totalHits: z.number().optional(),
  })
  .passthrough();

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

/** Extract a `{ id, amount, unitName }` triple from either nutrient shape. */
function readNutrientEntry(
  entry: FdcNutrientEntry,
): { id: number; amount: number; unitName: string | null } | null {
  // QUIRK: Foundation nests the id under `nutrient.id`; search puts it flat as
  // `nutrientId`. Same for the value: `amount` vs `value`.
  const id = entry.nutrient?.id ?? entry.nutrientId;
  const amount = entry.amount ?? entry.value;
  if (typeof id !== 'number' || typeof amount !== 'number' || !Number.isFinite(amount)) {
    return null;
  }
  const unitName = entry.nutrient?.unitName ?? entry.unitName ?? null;
  return { id, amount, unitName };
}

/** Round to 2 dp, dropping float noise like 88.30000000000001. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Pull a human-readable category label out of the `foodCategory` union. */
function categoryLabel(food: FdcFood): string | null {
  const fc = food.foodCategory;
  if (fc === undefined) return null;
  return typeof fc === 'string' ? fc : (fc.description ?? null);
}

/**
 * Map one validated FDC food to a {@link NewFoodRecord}.
 *
 * Foundation and SR Legacy both report per 100 g of edible portion, which is
 * exactly the contract's invariant, so amounts are copied through with no
 * per-serving scaling.
 *
 * @param food     A Zod-validated FDC food object.
 * @param dataType Which dataset it came from, for provenance.
 */
export function mapFdcFoodToNewFoodRecord(
  food: FdcFood,
  dataType?: string,
): NewFoodRecord {
  const nutrients: FoodNutrients = {
    kcal: 0,
    protein_g: 0,
    fat_g: 0,
    saturatedFat_g: 0,
    carb_g: 0,
    fiber_g: 0,
    micros: {},
  };

  let epaMg = 0;
  let dhaMg = 0;
  let sawEpaOrDha = false;
  let vitaminDMcg: number | null = null;
  let vitaminDIu: number | null = null;

  for (const raw of food.foodNutrients) {
    const entry = readNutrientEntry(raw);
    if (!entry) continue;
    const { id, amount } = entry;

    const macroField = MACRO_BY_FDC_ID[id];
    if (macroField) {
      nutrients[macroField] = round2(amount);
      continue;
    }

    if (id === FDC_ID_EPA) {
      epaMg += amount;
      sawEpaOrDha = true;
      continue;
    }
    if (id === FDC_ID_DHA) {
      dhaMg += amount;
      sawEpaOrDha = true;
      continue;
    }
    if (id === 1114) {
      vitaminDMcg = amount;
      continue;
    }
    if (id === FDC_ID_VITAMIN_D_IU) {
      vitaminDIu = amount;
      continue;
    }

    const microKey = MICRO_BY_FDC_ID[id];
    if (microKey && microKey !== 'vitamin_d') {
      nutrients.micros[microKey] = round2(amount);
    }
  }

  // Vitamin D: prefer the mcg figure (1114); fall back to IU (1110) / 40 when only
  // IU is reported. QUIRK: FDC frequently supplies only one of the two.
  if (vitaminDMcg !== null) {
    nutrients.micros.vitamin_d = round2(vitaminDMcg);
  } else if (vitaminDIu !== null) {
    nutrients.micros.vitamin_d = round2(vitaminDIu / VITAMIN_D_IU_PER_MCG);
  }

  // omega3_epa_dha is the SUM of EPA + DHA, in mg. FDC reports both in grams per
  // 100 g; the DRI unit for this key is mg, so grams -> mg is x1000.
  if (sawEpaOrDha) {
    nutrients.micros.omega3_epa_dha = round2((epaMg + dhaMg) * 1000);
  }

  const label = categoryLabel(food);
  const category = inferCategory(food.description, label);

  return {
    fdcId: food.fdcId,
    name: food.description,
    category,
    nutrients,
    // Role flags are DERIVED from category (contract's single source of truth), so
    // ingest (write) and the meal adapter (read) can never disagree.
    ...rolesFromCategory(category),
    // Allergens are inferred from the NAME only, never the FDC foodCategory label:
    // group labels like "Finfish and Shellfish Products" would over-tag a plain
    // salmon with shellfish. Category inference above can use the label safely.
    allergens: inferAllergens(food.description),
    dataSource: normalizeDataSource(dataType),
  };
}

/** Map an FDC `dataType` string to the contract's provenance enum. */
function normalizeDataSource(dataType?: string): NewFoodRecord['dataSource'] {
  if (!dataType) return undefined;
  if (/foundation/i.test(dataType)) return 'foundation';
  if (/sr\s*legacy/i.test(dataType)) return 'sr_legacy';
  return undefined;
}

// ---------------------------------------------------------------------------
// The adapter
// ---------------------------------------------------------------------------

export interface UsdaFoodsSourceOptions {
  /** FDC API key (DEMO_KEY works for light testing but is heavily throttled). */
  apiKey: string;
  /** Injected transport. Defaults to global fetch (bound to avoid Illegal invocation). */
  fetchImpl?: FetchLike;
  /** Override the base URL (tests). */
  baseUrl?: string;
}

/**
 * The production {@link FoodsSource}, backed by USDA FoodData Central v1.
 */
export class UsdaFoodsSource implements FoodsSource {
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;

  constructor(options: UsdaFoodsSourceOptions) {
    this.apiKey = options.apiKey;
    // Bind: an unbound global fetch throws "Illegal invocation" in some runtimes.
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.baseUrl = options.baseUrl ?? FDC_BASE_URL;
  }

  /** GET /fdc/v1/food/{id}. Returns null on 404. */
  async getByFdcId(fdcId: number): Promise<NewFoodRecord | null> {
    const url = `${this.baseUrl}/food/${fdcId}?api_key=${encodeURIComponent(this.apiKey)}`;
    const res = await this.fetchImpl(url, { headers: { accept: 'application/json' } });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`FDC getByFdcId(${fdcId}) failed: ${res.status}`);
    }
    const json: unknown = await res.json();
    const food = FdcFoodSchema.parse(json);
    return mapFdcFoodToNewFoodRecord(food, food.dataType);
  }

  /**
   * GET /fdc/v1/foods/search. Foundation first; SR Legacy fallback only when
   * Foundation returns zero hits (the ordering that yields the fullest panels).
   */
  async search(query: string, limit = 10): Promise<NewFoodRecord[]> {
    const foundation = await this.searchByDataType(query, 'Foundation', limit);
    if (foundation.length > 0) return foundation;
    return this.searchByDataType(query, 'SR Legacy', limit);
  }

  private async searchByDataType(
    query: string,
    dataType: 'Foundation' | 'SR Legacy',
    limit: number,
  ): Promise<NewFoodRecord[]> {
    const params = new URLSearchParams({
      api_key: this.apiKey,
      query,
      dataType,
      pageSize: String(limit),
    });
    const url = `${this.baseUrl}/foods/search?${params.toString()}`;
    const res = await this.fetchImpl(url, { headers: { accept: 'application/json' } });
    if (!res.ok) {
      throw new Error(`FDC search(${query}, ${dataType}) failed: ${res.status}`);
    }
    const json: unknown = await res.json();
    const parsed = FdcSearchResponseSchema.parse(json);
    return parsed.foods
      .slice(0, limit)
      .map((food) => mapFdcFoodToNewFoodRecord(food, food.dataType ?? dataType));
  }
}

/**
 * Deterministic fake meal generator — stands in for the AI pipeline when
 * MEALS_MODE=fake and in tests. It only ever picks FOODS and GRAMS (exactly the
 * contract the real pipeline honours); the validation layer does the rest.
 *
 * It is built to produce plates that PASS validation under normal inputs: it
 * meets the per-meal protein floor, fills the per-meal energy share, and never
 * selects a food that carries an excluded allergen. Determinism (no RNG) makes
 * tests reproducible.
 */
import { dietAllows } from '@/lib/foods/diet';
import type { FoodRecord } from '@/lib/foods/types';
import type {
  ClientPlanRequest,
  GeneratedItem,
  GeneratedPlate,
  MealGenerator,
  MealSlot,
  WeeklyPlanRequest,
} from './types';

/** Tiny deterministic hash so selection varies by client/date without RNG. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function pick<T>(arr: T[], seed: number): T | undefined {
  if (arr.length === 0) return undefined;
  return arr[seed % arr.length];
}

/** Foods a client can eat. Dislikes are avoided unless that leaves nothing. */
function safe(foods: FoodRecord[], client: ClientPlanRequest): FoodRecord[] {
  const ok = foods.filter(
    (f) => !f.allergens.some((a) => client.allergens.includes(a)) && dietAllows(f, client.dietPattern),
  );
  const liked = ok.filter(
    (f) => !client.dislikes.some((d) => f.id === d || f.name.toLowerCase().includes(d.toLowerCase())),
  );
  return liked.length ? liked : ok;
}

/** This week's batch if the client can eat any of it, otherwise the whole catalogue. */
function batchOrAny(batch: FoodRecord[], any: FoodRecord[], client: ClientPlanRequest): FoodRecord[] {
  const fromBatch = safe(batch, client);
  return fromBatch.length ? fromBatch : safe(any, client);
}

function clamp(g: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, g));
}

function buildPlate(
  client: ClientPlanRequest,
  serveDate: string,
  slot: MealSlot,
  proteins: FoodRecord[],
  bases: FoodRecord[],
  toppers: FoodRecord[],
): GeneratedPlate {
  const seed = hash(`${client.clientId}:${serveDate}:${slot}`);
  const n = Math.max(1, client.targets.mealsPerDay);
  const kcalShare = (client.targets.kcalLow + client.targets.kcalHigh) / 2 / n;
  const proteinShare = Math.max(client.targets.perMealProteinFloorGrams, client.targets.proteinG / n);

  const items: GeneratedItem[] = [];

  const protein = pick(proteins, seed) ?? pick(bases, seed);
  if (protein) {
    // grams to reach the protein share; guard against near-zero protein foods.
    const density = protein.nutrients.protein_g / 100;
    const grams = clamp(density > 0 ? proteinShare / density : 150, 60, 320);
    items.push({ foodId: protein.id, grams: Math.round(grams), role: 'protein' });
  }

  const usedProteinKcal = protein
    ? (protein.nutrients.kcal / 100) * (items[0]?.grams ?? 0)
    : 0;

  const base = pick(bases, seed >> 3) ?? pick(proteins, seed >> 3);
  if (base) {
    const remaining = Math.max(120, kcalShare - usedProteinKcal - 60 /* reserve for topper */);
    const density = base.nutrients.kcal / 100;
    const grams = clamp(density > 0 ? remaining / density : 150, 60, 380);
    items.push({ foodId: base.id, grams: Math.round(grams), role: 'base' });
  }

  const topper = pick(toppers, seed >> 6);
  if (topper) {
    items.push({ foodId: topper.id, grams: topper.nutrients.kcal > 400 ? 20 : 80, role: topper.isTopper ? 'topper' : 'vegetable' });
  }

  return {
    clientId: client.clientId,
    serveDate,
    mealSlot: slot,
    items,
    recipeName: `${protein?.name ?? 'Chef'} with ${base?.name ?? 'grains'}`,
  };
}

export class FakeMealGenerator implements MealGenerator {
  async generate(
    request: WeeklyPlanRequest,
    foodsById: Map<string, FoodRecord>,
  ): Promise<GeneratedPlate[]> {
    const all = [...foodsById.values()];
    const weekProteins = request.proteinFoodIds
      .map((id) => foodsById.get(id))
      .filter((f): f is FoodRecord => !!f);
    const weekBases = request.baseFoodIds
      .map((id) => foodsById.get(id))
      .filter((f): f is FoodRecord => !!f);
    const toppers = all.filter((f) => f.isTopper || f.category === 'vegetable');

    const plates: GeneratedPlate[] = [];
    for (const client of request.clients) {
      const proteins = batchOrAny(weekProteins, all.filter((f) => f.isProtein), client);
      const bases = batchOrAny(weekBases, all.filter((f) => f.isBase), client);
      const safeToppers = safe(toppers, client);
      for (const serveDate of client.serveDates) {
        for (const slot of client.slots) {
          plates.push(buildPlate(client, serveDate, slot, proteins, bases, safeToppers));
        }
      }
    }
    return plates;
  }
}

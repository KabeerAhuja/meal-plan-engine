import type { FoodRecord } from '@/lib/foods/types';
import type { ClientPlanRequest, WeeklyPlanRequest, WeeklyValidationReport } from './types';

const r = Math.round;

function foodLine(f: FoodRecord): string {
  const n = f.nutrients;
  const allergens = f.allergens.length ? ` | contains ${f.allergens.join(', ')}` : '';
  return `${f.id} | ${f.name} | ${f.category} | per 100 g: ${r(n.kcal)} kcal, P${r(n.protein_g)} F${r(n.fat_g)} C${r(n.carb_g)} fiber ${r(n.fiber_g)}${allergens}`;
}

function clientBlock(c: ClientPlanRequest): string {
  const t = c.targets;
  const n = Math.max(1, t.mealsPerDay);
  return [
    `CLIENT ${c.clientId}`,
    `Per plate, aim for: ${r((t.kcalLow + t.kcalHigh) / 2 / n)} kcal, ${r(t.proteinG / n)} g protein (never below ${r(t.perMealProteinFloorGrams)} g), ${r(t.fatG / n)} g fat, ${r(t.carbG / n)} g carbohydrate, ${r(t.fiberG / n)} g fiber.`,
    `Never use foods containing: ${c.allergens.join(', ') || 'none'}.`,
    `Avoid (dislikes): ${c.dislikes.join(', ') || 'none'}.`,
    ...(c.guidance ?? []).map((g) => `- ${g}`),
    `Plates needed: ${c.serveDates.flatMap((d) => c.slots.map((s) => `${d} ${s}`)).join('; ')}`,
  ].join('\n');
}

/** Every hard failure from the last attempt, one per line, so the model can repair it. */
export function feedbackLines(report: WeeklyValidationReport): string[] {
  return report.plates.flatMap((p) =>
    p.issues
      .filter((i) => i.severity === 'fail')
      .map((i) => `${p.clientId} ${p.serveDate} ${p.mealSlot}: ${i.message}`),
  );
}

export function buildPrompt(
  request: WeeklyPlanRequest,
  foods: FoodRecord[],
  previous?: WeeklyValidationReport,
): string {
  const failures = previous ? feedbackLines(previous) : [];
  return [
    'You are a chef planning meals people will look forward to eating.',
    'Every client gets their own plates, built around a shared batch cook.',
    '',
    'RULES',
    '1. Use only food ids from the CATALOGUE. Never invent a food.',
    `2. Build plates from this week's batch where a client can eat it: proteins ${request.proteinFoodIds.join(', ')}; bases ${request.baseFoodIds.join(', ')}. Swap in another catalogue food when an allergy, diet or dislike rules one out.`,
    '3. Each plate needs a protein, a base, and at least one vegetable or topper.',
    '4. Vary flavours between plates. Give each a real recipe name and 3 to 5 short finishing steps.',
    '5. Choose foods and cooked grams only. Do not report nutrition numbers: they are recalculated from the catalogue.',
    '6. Make no medical claims in names or steps.',
    '',
    'CATALOGUE',
    ...foods.map(foodLine),
    '',
    ...request.clients.map(clientBlock),
    ...(failures.length
      ? ['', 'YOUR LAST PLAN WAS REJECTED. Fix every problem below and return the full plan again:', ...failures.map((f) => `- ${f}`)]
      : []),
    '',
    'Reply with JSON only, in this shape:',
    '{"plates":[{"clientId":"...","serveDate":"YYYY-MM-DD","mealSlot":"lunch","recipeName":"...","items":[{"foodId":"...","grams":120,"role":"protein"}],"recipeSteps":["..."]}]}',
    'role is one of: protein, base, vegetable, topper, sauce.',
  ].join('\n');
}

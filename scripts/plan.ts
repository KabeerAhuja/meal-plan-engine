/**
 * Plan meals for the sample clients.
 *   npm run plan             deterministic generator, no key needed
 *   npm run plan -- --live   Gemini; needs GEMINI_API_KEY
 */
import { CLIENTS } from '@/examples/clients';
import { snapshotToFoodRecords } from '@/lib/foods/snapshot';
import { prepareClient } from '@/lib/meals/client';
import { FakeMealGenerator } from '@/lib/meals/generator.fake';
import { gemini, LlmMealGenerator } from '@/lib/meals/generator.llm';
import { planWeek } from '@/lib/meals/plan';

const live = process.argv.includes('--live');
const apiKey = process.env.GEMINI_API_KEY;
if (live && !apiKey) {
  console.error('Set GEMINI_API_KEY to use --live.');
  process.exit(1);
}

const foods = snapshotToFoodRecords();
const foodsById = new Map(foods.map((f) => [f.id, f]));
const id = (name: string) => {
  const food = foods.find((f) => f.name.startsWith(name));
  if (!food) throw new Error(`No food named ${name}`);
  return food.id;
};
const prepared = CLIENTS.map(prepareClient);

for (const { request, targets } of prepared) {
  console.log(`\n${request.clientId}: ${Math.round(targets.energy.targetKcal)} kcal/day, ${Math.round(targets.macros.protein.gramsPerDay)} g protein`);
  for (const g of request.guidance ?? []) console.log(`  - ${g}`);
}

const { report, plates } = await planWeek(
  {
    weeklyRunId: 'demo',
    weekStart: '2026-01-05',
    proteinFoodIds: [id('Chicken breast'), id('Cod')],
    baseFoodIds: [id('Quinoa'), id('Sweet potato')],
    clients: prepared.map((p) => p.request),
  },
  {
    generator: live ? new LlmMealGenerator(gemini({ apiKey: apiKey!, model: process.env.GEMINI_MODEL })) : new FakeMealGenerator(),
    foodsById,
    contexts: new Map(prepared.map((p) => [p.context.clientId, p.context])),
    now: new Date().toISOString(),
    onAttempt: (a) => console.log(`\nAttempt ${a.attempt}: ${a.totals.passed}/${a.totals.plates} plates passed`),
  },
);

plates.forEach((plate, i) => {
  const check = report.plates[i]!;
  console.log(`\n${plate.clientId} | ${plate.serveDate} ${plate.mealSlot} | ${plate.recipeName ?? 'Untitled'}`);
  console.log(`  ${plate.items.map((x) => `${x.grams} g ${foodsById.get(x.foodId)?.name ?? x.foodId}`).join(', ')}`);
  console.log(`  ${Math.round(check.recomputed.kcal)} kcal, ${Math.round(check.proteinGrams)} g protein | ${check.passed ? 'PASS' : 'FAIL'}`);
  for (const issue of check.issues) console.log(`  ${issue.severity}: ${issue.message}`);
});
console.log(report.passed ? '\nAll plates passed.' : '\nSome plates failed. A person needs to review this plan.');

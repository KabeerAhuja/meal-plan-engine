import { describe, expect, it } from 'vitest';
import { CLIENTS } from '@/examples/clients';
import { snapshotToFoodRecords } from '@/lib/foods/snapshot';
import { prepareClient } from './client';
import { FakeMealGenerator } from './generator.fake';
import { gemini, LlmMealGenerator, parsePlates } from './generator.llm';
import { planWeek } from './plan';
import { buildPrompt } from './prompt';
import type { WeeklyPlanRequest } from './types';

const foods = snapshotToFoodRecords();
const foodsById = new Map(foods.map((f) => [f.id, f]));
const prepared = CLIENTS.map(prepareClient);
const contexts = new Map(prepared.map((p) => [p.context.clientId, p.context]));
const byName = (n: string) => foods.find((f) => f.name.startsWith(n))!;
const request: WeeklyPlanRequest = {
  weeklyRunId: 't',
  weekStart: '2026-01-05',
  proteinFoodIds: [byName('Chicken breast').id, byName('Turkey breast').id],
  baseFoodIds: [byName('Quinoa').id, byName('Brown rice').id],
  clients: prepared.map((p) => p.request),
};
const now = '2026-01-01T00:00:00Z';

async function goodPlan() {
  return new FakeMealGenerator().generate(request, foodsById);
}

describe('LlmMealGenerator', () => {
  it('accepts a valid plan, even when wrapped in a code fence', async () => {
    const reply = '```json\n' + JSON.stringify({ plates: await goodPlan() }) + '\n```';
    const { report } = await planWeek(request, { generator: new LlmMealGenerator(async () => reply), foodsById, contexts, now });
    expect(report.passed).toBe(true);
    expect(report.attempt).toBe(1);
  });

  it('rejects an allergen, tells the model why, and accepts the repaired plan', async () => {
    const good = await goodPlan();
    const salmon = byName('Atlantic salmon');
    const bad = good.map((p) =>
      p.clientId === 'sample-desk-worker'
        ? { ...p, items: [{ foodId: salmon.id, grams: 180, role: 'protein' as const }, ...p.items.slice(1)] }
        : p,
    );
    const prompts: string[] = [];
    const generator = new LlmMealGenerator(async (prompt) => {
      prompts.push(prompt);
      return JSON.stringify({ plates: prompts.length === 1 ? bad : good });
    });
    const { report } = await planWeek(request, { generator, foodsById, contexts, now });
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).not.toContain('REJECTED');
    expect(prompts[1]).toContain('contains excluded allergen(s): fish');
    expect(report.passed).toBe(true);
  });

  it('turns a missing plate into a failure and escalates to a person', async () => {
    const plates = (await goodPlan()).slice(1);
    const generator = new LlmMealGenerator(async () => JSON.stringify({ plates }));
    const { report } = await planWeek(request, { generator, foodsById, contexts, now });
    expect(report.escalated).toBe(true);
    expect(report.plates.some((p) => p.issues.some((i) => i.code === 'empty_plate'))).toBe(true);
  });

  it('fails a food the model invented', async () => {
    const plates = await goodPlan();
    plates[0] = { ...plates[0]!, items: [{ foodId: 'moon-cheese', grams: 100, role: 'protein' }] };
    const generator = new LlmMealGenerator(async () => JSON.stringify({ plates }));
    const { report } = await planWeek(request, { generator, foodsById, contexts, now, maxAttempts: 1 });
    expect(report.plates[0]!.issues.map((i) => i.code)).toContain('unknown_food');
  });

  it("fails a plate that breaks the client's diet", async () => {
    const plates = await goodPlan();
    const i = plates.findIndex((p) => p.clientId === 'sample-runner'); // pescatarian
    plates[i] = { ...plates[i]!, items: [{ foodId: byName('Chicken breast').id, grams: 150, role: 'protein' }] };
    const generator = new LlmMealGenerator(async () => JSON.stringify({ plates }));
    const { report } = await planWeek(request, { generator, foodsById, contexts, now, maxAttempts: 1 });
    expect(report.plates[i]!.issues.map((x) => x.code)).toContain('diet');
  });

  it('throws on a reply with no JSON', () => {
    expect(() => parsePlates('Sorry, I cannot help.')).toThrow(/no JSON/);
  });
});

describe('prompt', () => {
  it('gives each client their own targets, allergies, tastes and lab guidance', () => {
    const prompt = buildPrompt(request, foods);
    expect(prompt).toContain('CLIENT sample-runner');
    expect(prompt).toContain('Never use foods containing: fish, milk.');
    expect(prompt).toContain('Enjoys: smoky, Mexican.');
    for (const p of prepared) {
      expect(p.targets.labs.adjustments.length).toBeGreaterThan(0);
      for (const a of p.targets.labs.adjustments) expect(prompt).toContain(a.message);
    }
  });
});

describe('gemini', () => {
  it('sends the key in a header, never in the URL', async () => {
    let url = '';
    let init: RequestInit | undefined;
    const complete = gemini({
      apiKey: 'test-key',
      fetchImpl: (async (u: string, i?: RequestInit) => {
        url = u;
        init = i;
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"plates":[]}' }] } }] }));
      }) as unknown as typeof fetch,
    });
    expect(await complete('hi')).toBe('{"plates":[]}');
    expect(url).not.toContain('test-key');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
  });
});

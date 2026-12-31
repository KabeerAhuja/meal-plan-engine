/**
 * LLM meal generator.
 *
 * The model picks foods, grams and flavours. It is treated as an untrusted
 * source: the reply is schema-checked here, and lib/meals/validate.ts then
 * recomputes every nutrient from the food catalogue. When a plan is rejected,
 * planWeek() calls this again with the failures included in the prompt.
 */
import { z } from 'zod';
import type { FoodRecord } from '@/lib/foods/types';
import { buildPrompt } from './prompt';
import type { GeneratedPlate, MealGenerator, WeeklyPlanRequest, WeeklyValidationReport } from './types';

/** Takes a prompt, returns the model's text. Swap in any provider. */
export type Complete = (prompt: string) => Promise<string>;

const PlateSchema = z.object({
  clientId: z.string(),
  serveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mealSlot: z.enum(['lunch', 'dinner']),
  recipeName: z.string().optional(),
  recipeSteps: z.array(z.string()).optional(),
  items: z.array(
    z.object({
      foodId: z.string(),
      grams: z.number().positive(),
      role: z.enum(['protein', 'base', 'vegetable', 'topper', 'sauce']),
    }),
  ),
});
const ReplySchema = z.object({ plates: z.array(PlateSchema) });

const key = (p: { clientId: string; serveDate: string; mealSlot: string }) =>
  `${p.clientId}|${p.serveDate}|${p.mealSlot}`;

export function parsePlates(text: string): GeneratedPlate[] {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Model reply contained no JSON object.');
  return ReplySchema.parse(JSON.parse(text.slice(start, end + 1))).plates;
}

export class LlmMealGenerator implements MealGenerator {
  constructor(private readonly complete: Complete) {}

  async generate(
    request: WeeklyPlanRequest,
    foodsById: Map<string, FoodRecord>,
    previous?: WeeklyValidationReport,
  ): Promise<GeneratedPlate[]> {
    const plates = parsePlates(await this.complete(buildPrompt(request, [...foodsById.values()], previous)));

    // Keep exactly the plates that were asked for. A missing one becomes an
    // empty plate, which validation rejects, so a gap can never pass silently.
    const byKey = new Map(plates.map((p) => [key(p), p]));
    return request.clients.flatMap((c) =>
      c.serveDates.flatMap((serveDate) =>
        c.slots.map((mealSlot) => {
          const wanted = { clientId: c.clientId, serveDate, mealSlot };
          return byKey.get(key(wanted)) ?? { ...wanted, items: [] };
        }),
      ),
    );
  }
}

/** Gemini over its REST API, so there is no SDK to install. */
export function gemini(opts: { apiKey: string; model?: string; fetchImpl?: typeof fetch }): Complete {
  const model = opts.model ?? 'gemini-3.7-flash';
  const doFetch = opts.fetchImpl ?? fetch;
  return async (prompt) => {
    const res = await doFetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!res.ok) throw new Error(`Gemini returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text) throw new Error('Gemini returned an empty reply.');
    return text;
  };
}

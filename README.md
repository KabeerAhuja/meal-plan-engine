# Meal plan engine

**Turns someone's body stats, goals, activity and blood markers into meals made for them, and checks every plate in code before a chef cooks it.**

I'm Kabeer Ahuja. I ran Baseline, a small personalized meal-prep pilot for five people. Everyone needed different food, but one kitchen had to cook it. This is the planning engine behind that idea: it plans around a shared batch and portions each plate individually.

## What the pilot taught me

Over four delivery days in August 2026 I logged 14 meals and collected 12 notes from the people eating them.

- **The complaint was hunger.** After the tofu day, three of four people said the meal wasn't filling enough.
- **The numbers looked wrong too.** The plan listed the same protein for the tofu meals as for salmon. Recalculated with the food table in this repo, those plates come out 11 to 15 g short.
- **So nothing is taken on trust.** This engine recalculates every plate from its ingredients and rejects the ones that miss their targets.

Hunger also came up the next day with chicken, so protein wasn't the whole answer. Fullness still isn't something the engine measures.

## How it works

```
client profile -> nutrition engine -> targets + food guidance
                                             |
                                      language model picks foods, grams, flavours
                                             |
                                      validator recalculates every nutrient
                                        | pass            | fail
                                      chef          reasons go back to the model
                                                    (3 tries, then a person reviews)
```

**The model never does the nutrition math.** It chooses foods and portions. Code recalculates the nutrients from a food table and rejects any plate that:

- contains an allergen or breaks the client's diet
- exceeds a safe upper limit for a nutrient
- misses the minimum protein for that meal
- is far from the client's calorie target
- uses a food that isn't in the catalogue

For example, given a salmon and feta bowl for a sample client who is allergic to fish and milk, the validator returns:

```
REJECTED
fail: Atlantic salmon, cooked contains excluded allergen(s): fish.
fail: Feta cheese contains excluded allergen(s): milk.
warn: Composite macro deviation 31% exceeds the 25% outlier threshold.
```

Those reasons go back to the model for another try.

## Run it

Needs Node 20 or later.

```bash
npm install
npm test
npm run plan
```

`npm run plan` uses a simple built-in planner, so it needs no key. It prints each plate and whether it passed:

```
sample-lifter | 2026-01-05 dinner | Chicken breast, skinless, cooked with Sweet potato, baked
  189 g Chicken breast, skinless, cooked, 380 g Sweet potato, baked, 20 g Almonds, raw
  770 kcal, 70 g protein | PASS
```

To plan with Gemini:

```bash
export GEMINI_API_KEY=your-key
npm run plan -- --live
```

## Layout

| Path | What it holds |
|---|---|
| `lib/nutrition/` | Calorie, macro and micronutrient targets, blood-marker rules and safety checks |
| `lib/meals/` | Prompt, generators, validator and retry loop |
| `lib/foods/` | 34-food catalogue and a USDA FoodData Central adapter |
| `examples/clients.ts` | Three sample clients |

To use another model, pass `LlmMealGenerator` any function that takes a prompt and returns text.

## Privacy

All sample clients are invented. The pilot is described only in totals, and no one's personal or health data is in this repository. With `--live`, body-derived targets and lab-based guidance are sent to Google, so check your provider's data terms before using real information.

## About this release

This is a cleaned-up release of private work from 2026, so the commit history starts here. The nutrition rules come from the original Baseline code. The language model planner, diet checks and sample clients were written for this release.

## Limits

This is a demonstration, not medical advice. The Gemini option has been tested with stand-in responses, not yet with the live service. Only a few blood markers change the plan, and the rest are referred to a clinician. Have a qualified professional review plans for real people. The built-in food values are rounded, so use the USDA adapter for real work.

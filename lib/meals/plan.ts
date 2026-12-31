/**
 * The generate → validate → regenerate orchestrator.
 *
 * Runs the generator, validates, and on any hard failure regenerates — up to
 * `maxAttempts` (default 3). If it still fails, it returns the last report with
 * `escalated: true`, which is the signal for a human to intervene before the
 * chef cooks. Nothing here weakens a validation rule to make a plan pass — a
 * failing plate means the plate is wrong.
 *
 * Pure orchestration: the generator, the foods map, the contexts, and the clock
 * value are all injected, so it is fully testable without I/O.
 */
import type { FoodRecord } from '@/lib/foods/types';
import { validateWeeklyRun } from './validate';
import type {
  ClientValidationContext,
  GeneratedPlate,
  MealGenerator,
  WeeklyPlanRequest,
  WeeklyValidationReport,
} from './types';

export interface PlanWeekDeps {
  generator: MealGenerator;
  foodsById: Map<string, FoodRecord>;
  contexts: Map<string, ClientValidationContext>;
  /** ISO timestamp stamped into the report; injected, never read from the clock. */
  now: string;
  maxAttempts?: number;
  /** Optional hook for observability of each attempt. */
  onAttempt?: (report: WeeklyValidationReport) => void;
}

export interface PlanWeekResult {
  report: WeeklyValidationReport;
  plates: GeneratedPlate[];
}

export async function planWeek(
  request: WeeklyPlanRequest,
  deps: PlanWeekDeps,
): Promise<PlanWeekResult> {
  const maxAttempts = deps.maxAttempts ?? 3;
  let last: PlanWeekResult | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const plates = await deps.generator.generate(request, deps.foodsById, last?.report);
    const report = validateWeeklyRun(request.weeklyRunId, plates, deps.contexts, deps.foodsById, {
      attempt,
      generatedAt: deps.now,
    });
    deps.onAttempt?.(report);
    last = { report, plates };
    if (report.passed) return last;
  }

  // Exhausted attempts — escalate. `last` is always set (maxAttempts >= 1).
  const escalatedReport: WeeklyValidationReport = { ...last!.report, escalated: true };
  return { report: escalatedReport, plates: last!.plates };
}

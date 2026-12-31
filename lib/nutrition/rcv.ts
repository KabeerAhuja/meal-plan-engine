/**
 * Reference Change Value (RCV) gating.
 *
 * The single most common false claim in this category is reading measurement
 * noise as progress. Two draws of the same analyte in the same person differ by
 * analytical imprecision plus within-person biological variation even when
 * nothing has changed. A serial change smaller than the analyte's RCV is within
 * that noise and means nothing. Every progress or re-test surface must run
 * through this before it says a marker "improved" — there is no version of the
 * progress UI that ships without it.
 *
 *   RCV(95%) = 2.77 x sqrt(CV_analytical^2 + CV_within^2)
 *
 * The 2.77 factor is 1.96 (two-sided 95% z) x sqrt(2): each of the two
 * measurements carries the combined CV, so the variance of their difference is
 * doubled. We store the resulting RCV percent per marker rather than the raw
 * CVs, because the CVs only ever enter through this formula.
 */

import type { LabMarkerKind } from './types';

/**
 * Published RCV(95%), percent, per marker. A marker appears here ONLY when its
 * analytical and within-person CVs come from a recorded biological-variation
 * source — never a guess. Absence is deliberate and fail-closed: with no RCV we
 * refuse to call any change real.
 *
 * ferritin: ~42% (MICRONUTRIENT-MARKERS-BY-GOAL.md Part A — a ferritin change
 * must exceed 42% between draws to mean anything).
 */
export const RCV_PERCENT: Partial<Record<LabMarkerKind, number>> = {
  ferritin: 42,
  // add others only when the biological-variation source is recorded.
};

/** Display name + unit per marker, used only to phrase the client message. */
const MARKER_DISPLAY: Partial<Record<LabMarkerKind, { name: string; unit: string }>> = {
  ferritin: { name: 'Ferritin', unit: 'ng/mL' },
};

export interface RealChangeResult {
  /** True only when |change| EXCEEDS the marker's RCV. Fail-closed when no RCV. */
  real: boolean;
  /** Signed percent change from previous to current, rounded. */
  changePercent: number;
  /** The RCV(95%) threshold applied, percent. NaN when none is recorded. */
  rcvPercent: number;
  /** Client-facing sentence. Descriptive, never predictive about future values. */
  message: string;
}

/**
 * Decide whether the change from `previous` to `current` for `marker` exceeds
 * the reference change value, i.e. whether it is a real change rather than
 * measurement variation.
 *
 * @param marker    which analyte — selects the RCV and the display wording
 * @param previous  the earlier value, in the marker's usual unit
 * @param current   the later value, same unit
 * @returns whether the change is real, the percent change, the RCV used, and a
 *          client-facing message. When no RCV is recorded for the marker, fails
 *          closed: `real` is false and `rcvPercent` is NaN.
 */
export function isRealChange(
  marker: LabMarkerKind,
  previous: number,
  current: number,
): RealChangeResult {
  const rcv = RCV_PERCENT[marker];
  const display = MARKER_DISPLAY[marker];
  const name = display?.name ?? marker;
  const lower = name.toLowerCase();
  const unit = display ? ` ${display.unit}` : '';

  // A zero baseline makes a percent change undefined (division by zero). Never
  // call it real, and say so — otherwise it renders as an "Infinity% change".
  if (previous === 0) {
    return {
      real: false,
      changePercent: NaN,
      rcvPercent: rcv ?? NaN,
      message: `A previous ${lower} value of zero can't be compared with a later one, so we can't tell whether this is a real change.`,
    };
  }

  const rawChange = ((current - previous) / previous) * 100;
  const changePercent = Math.round(rawChange);

  // Fail closed: with no recorded RCV we cannot separate signal from noise, so
  // we never call a change real, and we say why.
  if (rcv === undefined) {
    return {
      real: false,
      changePercent,
      rcvPercent: NaN,
      message: `No validated reference-change value is recorded for ${lower}, so a difference between two draws can't be told apart from normal measurement variation.`,
    };
  }

  const real = Math.abs(rawChange) > rcv;
  // Round the threshold for prose ("about 40%") while returning the exact RCV.
  const approxRcv = Math.round(rcv / 10) * 10;
  const signed = `${changePercent > 0 ? '+' : ''}${changePercent}%`;

  const message = real
    ? `Your ${lower} was ${previous}${unit} and is now ${current}${unit}, a ${signed} change. ${name} varies about ${approxRcv}% between draws in the same person, and this is larger than that, so it is a real change.`
    : `Your ${lower} was ${previous}${unit} and is now ${current}${unit}. ${name} naturally varies about ${approxRcv}% between draws in the same person, so this difference is within normal measurement variation.`;

  return { real, changePercent, rcvPercent: rcv, message };
}

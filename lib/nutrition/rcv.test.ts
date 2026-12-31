import { describe, expect, it } from 'vitest';
import { isRealChange, RCV_PERCENT } from './rcv';

describe('isRealChange (ferritin, RCV 42%)', () => {
  it('reports ferritin 22 -> 30 (+36%) as NOT a real change — below the RCV', () => {
    const r = isRealChange('ferritin', 22, 30);
    expect(r.real).toBe(false);
    expect(r.changePercent).toBe(36);
    expect(r.rcvPercent).toBe(42);
    expect(r.message).toContain('within normal measurement variation');
  });

  it('reports ferritin 15 -> 30 (+100%) as a real change — above the RCV', () => {
    const r = isRealChange('ferritin', 15, 30);
    expect(r.real).toBe(true);
    expect(r.changePercent).toBe(100);
    expect(r.rcvPercent).toBe(42);
  });

  it('treats a large drop as real too — direction-independent', () => {
    const r = isRealChange('ferritin', 100, 40); // -60%
    expect(r.real).toBe(true);
    expect(r.changePercent).toBe(-60);
  });
});

describe('fail-closed for markers with no recorded RCV', () => {
  it('never calls a change real when no biological-variation source is recorded', () => {
    // hba1c has no RCV entry — we must not claim a real change.
    expect(RCV_PERCENT.hba1c).toBeUndefined();
    const r = isRealChange('hba1c', 5.2, 6.4);
    expect(r.real).toBe(false);
    expect(Number.isNaN(r.rcvPercent)).toBe(true);
    expect(r.message).toContain('No validated reference-change value');
  });
});

describe('divide-by-zero baseline', () => {
  it('does not render an Infinity% "real" change when the previous value is zero', () => {
    const r = isRealChange('ferritin', 0, 30);
    expect(r.real).toBe(false);
    expect(Number.isNaN(r.changePercent)).toBe(true);
    expect(r.message).not.toContain('Infinity');
    expect(r.message.toLowerCase()).toContain('zero');
  });
});

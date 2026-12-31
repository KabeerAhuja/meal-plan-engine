/**
 * Fixture-backed {@link FoodsSource}. Used in tests and whenever FOODS_MODE=fake
 * (the default), so the whole app runs end-to-end with no credentials.
 * It satisfies the same interface as {@link UsdaFoodsSource}, so the ingest
 * pipeline is byte-for-byte identical either way.
 */
import { FOOD_FIXTURES } from './fixtures';
import type { FoodsSource, NewFoodRecord } from './types';

export interface FakeFoodsSourceOptions {
  /** Override the backing snapshot (tests). Defaults to {@link FOOD_FIXTURES}. */
  snapshot?: readonly NewFoodRecord[];
}

/**
 * A {@link FoodsSource} that answers from the in-memory fixture snapshot. No I/O,
 * no network, deterministic.
 */
export class FakeFoodsSource implements FoodsSource {
  private readonly snapshot: readonly NewFoodRecord[];

  constructor(options: FakeFoodsSourceOptions = {}) {
    this.snapshot = options.snapshot ?? FOOD_FIXTURES;
  }

  /** Look up by FDC id, or null when the snapshot has no such food. */
  async getByFdcId(fdcId: number): Promise<NewFoodRecord | null> {
    return this.snapshot.find((f) => f.fdcId === fdcId) ?? null;
  }

  /**
   * Case-insensitive substring match on name, best (shortest-name, i.e. least
   * qualified) matches first. Mirrors the real source's "returns best matches
   * first" contract closely enough for planning and tests.
   */
  async search(query: string, limit = 10): Promise<NewFoodRecord[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return this.snapshot
      .filter((f) => f.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.length - b.name.length)
      .slice(0, limit);
  }
}

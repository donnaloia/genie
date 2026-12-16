import { describe, expect, it } from "vite-plus/test";

import {
  BACKGROUND_REFRESH_MS,
  refreshIntervalMs,
  WATCH_DURATION_MS,
  WATCH_REFRESH_MS,
} from "./useSprintBoard";

describe("refreshIntervalMs", () => {
  it("re-reads slowly when nothing is being watched", () => {
    expect(refreshIntervalMs(1_000, 0)).toBe(BACKGROUND_REFRESH_MS);
  });

  it("re-reads quickly until the watch ends, then slowly again", () => {
    const start = 50_000;
    const watchUntil = start + WATCH_DURATION_MS;
    expect(refreshIntervalMs(start, watchUntil)).toBe(WATCH_REFRESH_MS);
    expect(refreshIntervalMs(watchUntil - 1, watchUntil)).toBe(WATCH_REFRESH_MS);
    expect(refreshIntervalMs(watchUntil, watchUntil)).toBe(BACKGROUND_REFRESH_MS);
  });

  it("watches faster than the background rate, and long enough for an agent to start", () => {
    expect(WATCH_REFRESH_MS).toBeLessThan(BACKGROUND_REFRESH_MS);
    expect(WATCH_DURATION_MS).toBeGreaterThanOrEqual(120_000);
  });
});

import { useEffect, useRef, useState } from "react";

import { fetchSprintBoardApi } from "./sprintBoardFetch";
import {
  readSprintBoardResult,
  type SprintBoardData,
  type SprintBoardResult,
} from "./sprintBoard.logic";

/** How often the board re-reads ADO in the background while the window is visible. */
export const BACKGROUND_REFRESH_MS = 30_000;
/** How often it re-reads for a while after a review or feedback thread starts. */
export const WATCH_REFRESH_MS = 8_000;
/** How long that faster re-reading lasts. */
export const WATCH_DURATION_MS = 180_000;
/** How often the background loop checks whether a re-read is due. */
const TICK_MS = 4_000;

/** How long to leave the board before reading it again, given when any faster watch ends. */
export const refreshIntervalMs = (now: number, watchUntil: number): number =>
  now < watchUntil ? WATCH_REFRESH_MS : BACKGROUND_REFRESH_MS;

async function fetchSprintBoard(signal?: AbortSignal): Promise<SprintBoardResult> {
  try {
    const response = await fetchSprintBoardApi("/api/sprint-board", { signal: signal ?? null });
    return readSprintBoardResult(await response.json());
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : null };
  }
}

/**
 * Loads the Azure DevOps board through this environment's server. It reads again on `refresh`,
 * and quietly in the background so changes made elsewhere (a reviewer assigned by an agent, a
 * teammate moving a card) show up without a click. `watchSoon` speeds that up for a few minutes.
 */
export function useSprintBoard() {
  const [result, setResult] = useState<SprintBoardResult | null>(null);
  const [loading, setLoading] = useState(true);
  // A read that began before a newer read or an on-screen change must not overwrite it.
  const latestRead = useRef(0);
  const boardVersion = useRef(0);
  const lastReadAt = useRef(0);
  const watchUntil = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads external data once on mount
  useEffect(() => {
    const controller = new AbortController();
    void fetchSprintBoard(controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      lastReadAt.current = Date.now();
      setResult(next);
      setLoading(false);
    });
    return () => controller.abort();
  }, []);

  // Keeps the board in step with ADO. A failed read keeps the board already shown.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls external data
  useEffect(() => {
    let reading = false;
    const readQuietly = async () => {
      if (reading) return;
      reading = true;
      const read = ++latestRead.current;
      const version = boardVersion.current;
      try {
        const next = await fetchSprintBoard();
        lastReadAt.current = Date.now();
        if (read !== latestRead.current || version !== boardVersion.current) return;
        if (next.kind === "board") setResult(next);
      } finally {
        reading = false;
      }
    };
    const onTick = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastReadAt.current >= refreshIntervalMs(now, watchUntil.current)) {
        void readQuietly();
      }
    };
    const onVisible = () => {
      // Coming back to the window: read at once rather than wait for the next tick.
      if (document.visibilityState === "visible" && Date.now() - lastReadAt.current >= 10_000) {
        void readQuietly();
      }
    };
    const timer = window.setInterval(onTick, TICK_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  const refresh = () => {
    setLoading(true);
    const read = ++latestRead.current;
    void fetchSprintBoard().then((next) => {
      lastReadAt.current = Date.now();
      if (read === latestRead.current) setResult(next);
      setLoading(false);
    });
  };

  /** Re-reads often for a few minutes, as after an agent starts changing the ticket in ADO. */
  const watchSoon = () => {
    watchUntil.current = Date.now() + WATCH_DURATION_MS;
  };

  /** Changes the board on screen, as a drop does before ADO has answered. A refresh replaces it. */
  const updateBoard = (change: (board: SprintBoardData) => SprintBoardData) => {
    boardVersion.current += 1;
    setResult((current) =>
      current?.kind === "board" ? { kind: "board", board: change(current.board) } : current,
    );
  };

  return { result, loading, refresh, updateBoard, watchSoon };
}

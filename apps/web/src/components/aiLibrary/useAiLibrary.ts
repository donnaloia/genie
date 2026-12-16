import { useEffect, useState } from "react";

import { fetchSprintBoardApi } from "../sprintBoard/sprintBoardFetch";
import {
  readLibraryError,
  readLibraryFile,
  readLibraryList,
  readReplyText,
  readVersionContent,
  readVersions,
  type LibraryEntry,
  type LibraryFile,
} from "./aiLibrary.logic";

export type Loaded<T> =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly value: T };

const LOADING = { status: "loading" } as const;

const UNREADABLE = "The response was not in the expected shape.";

/** Reads one JSON answer from the library API, or the message the server gave for refusing. */
async function getJson<T>(
  path: string,
  read: (value: unknown) => T | null,
  signal?: AbortSignal,
  searchParams?: Record<string, string>,
): Promise<Loaded<T>> {
  try {
    const response = await fetchSprintBoardApi(path, { signal: signal ?? null }, searchParams);
    const body: unknown = await response.json();
    const value = response.ok ? read(body) : null;
    if (value !== null) return { status: "ready", value };
    return { status: "error", message: readLibraryError(body)?.message ?? UNREADABLE };
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : UNREADABLE };
  }
}

/**
 * Loads once per `key` and again whenever `reload` is called. The answer carries the key it was
 * asked for, so an old answer is never shown for a newer choice.
 */
function useLoaded<T>(key: string | null, load: (signal: AbortSignal) => Promise<Loaded<T>>) {
  const [answer, setAnswer] = useState<{
    readonly key: string | null;
    readonly revision: number;
    readonly result: Loaded<T>;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads external data for the chosen key
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    void load(controller.signal).then((result) => {
      if (!controller.signal.aborted) setAnswer({ key, revision, result });
    });
    return () => controller.abort();
    // `load` is rebuilt every render and only ever reads `key`.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the effect reads the latest `load` and only re-runs for a new key or a reload
  }, [key, revision]);
  const state: Loaded<T> = answer !== null && answer.key === key ? answer.result : LOADING;
  /** Shows `value` as the answer for the current key, as after a save that already returned the new file. */
  const setValue = (value: T) => setAnswer({ key, revision, result: { status: "ready", value } });
  return { state, reload: () => setRevision((current) => current + 1), setValue };
}

export function useLibraryList() {
  return useLoaded<ReadonlyArray<LibraryEntry>>("list", (signal) =>
    getJson("/api/ai-library", readLibraryList, signal),
  );
}

export function useLibraryFile(id: string | null) {
  return useLoaded<LibraryFile>(id, (signal) =>
    getJson("/api/ai-library/file", readLibraryFile, signal, { id: id ?? "" }),
  );
}

/** The saved versions of a file, newest first. `revision` changes after each save. */
export function useLibraryVersions(id: string | null, revision: string) {
  return useLoaded(id === null ? null : `${id}@${revision}`, (signal) =>
    getJson("/api/ai-library/history", readVersions, signal, { id: id ?? "" }),
  );
}

/** What the agent in an edit thread has said. Read again when `runStatus` changes, so it is whole once the run ends. */
export function useEditReply(threadId: string | null, runStatus: string | null) {
  return useLoaded<string>(
    threadId === null || runStatus === null ? null : `${threadId}@${runStatus}`,
    (signal) =>
      getJson("/api/ai-library/reply", readReplyText, signal, { threadId: threadId ?? "" }),
  );
}

export async function fetchLibraryVersion(id: string, version: string): Promise<Loaded<string>> {
  return getJson("/api/ai-library/history/version", readVersionContent, undefined, {
    id,
    version,
  });
}

export type SaveResult =
  | { readonly kind: "saved"; readonly file: LibraryFile }
  | { readonly kind: "failed"; readonly message: string; readonly changedOnDisk: boolean };

/** Writes the accepted text. The server keeps the old version first and refuses if the file moved on. */
export async function saveLibraryFile(input: {
  readonly id: string;
  readonly content: string;
  readonly baseHash: string;
}): Promise<SaveResult> {
  try {
    const response = await fetchSprintBoardApi("/api/ai-library/file", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    const body: unknown = await response.json();
    const file = response.ok ? readLibraryFile(body) : null;
    if (file !== null) return { kind: "saved", file };
    const error = readLibraryError(body);
    return {
      kind: "failed",
      message: error?.message ?? UNREADABLE,
      changedOnDisk: error?.code === "conflict",
    };
  } catch (error) {
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : UNREADABLE,
      changedOnDisk: false,
    };
  }
}

import * as NodeOS from "node:os";

import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import { authenticateRawRouteWithScope } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import {
  AiLibraryError,
  listLibrary,
  listVersions,
  readEntry,
  readVersion,
  saveEntry,
} from "./library.ts";

export const AI_LIBRARY_PATH = "/api/ai-library";

// Tests point this at a fixture folder.
const ROOT_CONFIG = Config.String("T3_AI_LIBRARY_ROOT").pipe(Config.option);

/** The folder the skills, subagents, commands and scripts live in: the Cursor config folder. */
const libraryRoot = Effect.fn("AiLibrary.root")(function* () {
  const path = yield* Path.Path;
  const configured = yield* ROOT_CONFIG.pipe(Effect.orElseSucceed(() => Option.none<string>()));
  return Option.isSome(configured) && configured.value.trim() !== ""
    ? configured.value.trim()
    : path.join(NodeOS.homedir(), ".cursor");
});

/** Where the text of each file is kept before a save replaces it. */
const historyRoot = Effect.fn("AiLibrary.historyRoot")(function* () {
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  return path.join(config.baseDir, "ai-library-history");
});

const SaveRequest = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300)),
  content: Schema.String,
  baseHash: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
});
const decodeSaveRequest = Schema.decodeUnknownEffect(SaveRequest);

const json = (body: unknown, status = 200) =>
  HttpServerResponse.text(JSON.stringify(body), {
    status,
    contentType: "application/json",
    headers: { "cache-control": "no-store" },
  });

const isAiLibraryError = Schema.is(AiLibraryError);

const STATUS_BY_CODE = { "not-found": 404, invalid: 400, conflict: 409 } as const;

/** Sends what a library step produced. A refusal becomes an `{ error, code }` body, never a crash. */
const respond = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.map((value) => json(value)),
    Effect.catch((error: E) =>
      Effect.succeed(
        isAiLibraryError(error)
          ? json({ error: error.message, code: error.code }, STATUS_BY_CODE[error.code])
          : json({ error: "The library could not be read.", code: "failed" }, 500),
      ),
    ),
  );

const param = Effect.fn("AiLibrary.param")(function* (name: string) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return Option.match(requestUrl(request), {
    onNone: () => "",
    onSome: (url) => url.searchParams.get(name) ?? "",
  });
});

/** Fork feature: every skill, subagent, command and script, for the AI library page. */
export const listLayer = HttpRouter.add(
  "GET",
  AI_LIBRARY_PATH,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const root = yield* libraryRoot();
    return yield* respond(listLibrary(root).pipe(Effect.map((entries) => ({ entries }))));
  }),
);

export const fileLayer = HttpRouter.add(
  "GET",
  `${AI_LIBRARY_PATH}/file`,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const id = yield* param("id");
    const root = yield* libraryRoot();
    return yield* respond(readEntry(root, id));
  }),
);

/**
 * Replaces one file. The old text goes to the history folder first, and the save is refused when
 * the file changed on disk since it was read.
 */
export const saveLayer = HttpRouter.add(
  "POST",
  `${AI_LIBRARY_PATH}/file`,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* request.json.pipe(Effect.flatMap(decodeSaveRequest), Effect.option);
    if (Option.isNone(body)) {
      return json({ error: "Expected { id, content, baseHash }.", code: "invalid" }, 400);
    }
    const root = yield* libraryRoot();
    const history = yield* historyRoot();
    return yield* respond(saveEntry(root, history, body.value));
  }),
);

export const historyLayer = HttpRouter.add(
  "GET",
  `${AI_LIBRARY_PATH}/history`,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const id = yield* param("id");
    const history = yield* historyRoot();
    return yield* respond(listVersions(history, id).pipe(Effect.map((versions) => ({ versions }))));
  }),
);

export const versionLayer = HttpRouter.add(
  "GET",
  `${AI_LIBRARY_PATH}/history/version`,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const id = yield* param("id");
    const version = yield* param("version");
    const history = yield* historyRoot();
    return yield* respond(
      readVersion(history, id, version).pipe(Effect.map((content) => ({ content }))),
    );
  }),
);

/**
 * What the agent in an edit thread has said so far: every settled assistant message, in order. The
 * page reads the proposed file out of it once the thread's run is done.
 */
export const replyLayer = HttpRouter.add(
  "GET",
  `${AI_LIBRARY_PATH}/reply`,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const threadId = yield* param("threadId");
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ text: string | null }>`
      SELECT json_extract(payload_json, '$.text') AS text
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${threadId} AND role = 'assistant' AND streaming = 0
      ORDER BY created_at, message_id
    `.pipe(Effect.orElseSucceed(() => []));
    return json({ text: rows.map((row) => row.text ?? "").join("\n") });
  }),
);

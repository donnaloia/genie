import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import { readSprintThreadLinks } from "./threadLinks.ts";

export const SPRINT_BOARD_PATH = "/api/sprint-board";
export const SPRINT_BOARD_MOVE_PATH = "/api/sprint-board/move";

export const threadLinksLayer = HttpRouter.add(
  "GET",
  "/api/sprint-board/threads",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const links = yield* readSprintThreadLinks().pipe(
      Effect.flatMap(Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))),
      Effect.option,
    );
    return HttpServerResponse.text(
      Option.getOrElse(links, () => "[]"),
      {
        status: Option.isSome(links) ? 200 : 503,
        contentType: "application/json",
        headers: { "cache-control": "no-store" },
      },
    );
  }),
);

// A bundle runs from a different folder than the source, so the scripts are not inside it. A
// packaged build sets T3_SPRINT_BOARD_SCRIPTS_DIR to the folder that holds them.
const SCRIPTS_DIR_CONFIG = Config.String("T3_SPRINT_BOARD_SCRIPTS_DIR").pipe(Config.option);

const scriptPath = Effect.fn("SprintBoard.scriptPath")(function* (name: string) {
  const path = yield* Path.Path;
  const configured = yield* SCRIPTS_DIR_CONFIG.pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  if (Option.isSome(configured) && configured.value.trim() !== "") {
    return path.join(configured.value.trim(), name);
  }
  return yield* path
    .fromFileUrl(new URL(`../../scripts/${name}`, import.meta.url))
    .pipe(Effect.orDie);
});

/** The ticket to move and the board column to move it to. */
const MoveRequest = Schema.Struct({
  id: Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)),
  column: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});
const decodeMoveRequest = Schema.decodeUnknownEffect(MoveRequest);

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const failure = (message: string) => JSON.stringify({ error: message });

const readBoardJson = Effect.fn("SprintBoard.read")(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const script = yield* scriptPath("ado-sprint-board.sh");
  const output = yield* spawner
    .string(ChildProcess.make("bash", [script], { stdin: "ignore", stderr: "ignore" }))
    .pipe(Effect.orElseSucceed(() => ""));
  return yield* decodeJson(output).pipe(
    Effect.as(output),
    Effect.orElseSucceed(() => failure("The sprint board script did not return JSON.")),
  );
});

/**
 * Fork feature: the Azure DevOps team board for the Sprint Board page. The script owns the
 * credentials, through the user's Cursor workflow loader; the server only relays its JSON.
 */
export const layer = HttpRouter.add(
  "GET",
  SPRINT_BOARD_PATH,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readBoardJson();
    return HttpServerResponse.text(body, {
      contentType: "application/json",
      headers: { "cache-control": "no-store" },
    });
  }),
);

const moveTicket = Effect.fn("SprintBoard.move")(function* (id: number, column: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const script = yield* scriptPath("ado-sprint-board-move.sh");
  // Arguments, not a shell line: the column name never reaches a shell.
  const output = yield* spawner
    .string(
      ChildProcess.make("bash", [script, String(id), column], {
        stdin: "ignore",
        stderr: "ignore",
      }),
    )
    .pipe(Effect.orElseSucceed(() => ""));
  return yield* decodeJson(output).pipe(
    Effect.as(output),
    Effect.orElseSucceed(() => failure("The move script did not return JSON.")),
  );
});

/**
 * Fork feature: writes one card move back to Azure DevOps (the ticket's state becomes the state
 * its new column maps to). Nothing else about the ticket is changed.
 */
export const moveLayer = HttpRouter.add(
  "POST",
  SPRINT_BOARD_MOVE_PATH,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* request.json.pipe(Effect.flatMap(decodeMoveRequest), Effect.option);
    if (body._tag === "None") {
      return HttpServerResponse.text(failure("Expected { id, column }."), {
        status: 400,
        contentType: "application/json",
      });
    }
    const result = yield* moveTicket(body.value.id, body.value.column);
    return HttpServerResponse.text(result, {
      contentType: "application/json",
      headers: { "cache-control": "no-store" },
    });
  }),
);

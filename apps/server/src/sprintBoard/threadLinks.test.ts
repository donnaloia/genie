import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";
import { layerMemory } from "../persistence/Sqlite.ts";
import { readSprintThreadLinks } from "./threadLinks.ts";

it.effect("links review and feedback threads, whose rules follow the skill line", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threads = {
      review: "$review-ticket 7\n\nRules for this thread:\n- Never post to the pull request.",
      feedback: "$analyze-pr-feedback 8\n\nRules for this thread:\n- Read only.",
      work: "$start-work 9",
      // Extra words on the skill line, or a different skill, are not a board start.
      words: "$review-ticket 10 and also rebase",
      other: "$analyze-pr-feedback ten",
    };
    for (const [id, text] of Object.entries(threads)) {
      yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES (${id},'fixture','Fake','cursor','approval-required','default','1','1','{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${id + "1"},${id},'user',0,'1','1',json_object('text',${text}))`;
    }
    const links = yield* readSprintThreadLinks();
    expect(links.map(({ threadId, ticketId }) => [threadId, ticketId]).toSorted()).toEqual([
      ["feedback", 8],
      ["review", 7],
      ["work", 9],
    ]);
  }).pipe(Effect.provide(layerMemory)),
);

it.effect("links only a board start and clears a completed questionnaire on reply", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const id of ["board", "other"]) {
      yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES (${id},'fixture','Same title','cursor','approval-required','default','1','1','{}')`;
    }
    const add = (thread: string, time: string, role: string, text: string, streaming = 0) =>
      sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${thread + time},${thread},${role},${streaming},${time},${time},json_object('text',${text}))`;
    yield* add("other", "1", "user", "Example");
    yield* add("other", "2", "user", "$start-work 42");
    yield* add("board", "1", "user", "$start-work 42");
    const question = "Finished.\n\n**Decision needed:** What next?\n\n1. Revise\n2. Stop";
    const idle = [{ threadId: "board", ticketId: 42, needsInput: false }];
    yield* add("board", "2", "assistant", question, 1);
    expect(yield* readSprintThreadLinks()).toEqual(idle);
    yield* add("board", "3", "assistant", question);
    expect(yield* readSprintThreadLinks()).toEqual([{ ...idle[0], needsInput: true }]);
    yield* add("board", "4", "user", "2");
    expect(yield* readSprintThreadLinks()).toEqual(idle);
    yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = '5'`;
    expect(yield* readSprintThreadLinks()).toEqual([]);
  }).pipe(Effect.provide(layerMemory)),
);

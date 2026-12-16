import { questionnaireChoices } from "@t3tools/shared/questionnaire";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The board starts threads whose first line is "$start-work <id>", "$review-ticket <id>" or
 * "$analyze-pr-feedback <id>". Use that stable association even after a rename, branch change or
 * desktop restart. Any lines after the first are rules for the agent. */
export const readSprintThreadLinks = Effect.fn("SprintBoard.threadLinks")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    threadId: string;
    command: string;
    decision: string | null;
  }>`
    SELECT t.thread_id AS threadId, json_extract(first.payload_json, '$.text') AS command,
      (SELECT CASE WHEN last.role = 'assistant' AND last.streaming = 0
              THEN substr(json_extract(last.payload_json, '$.text'), -2048) END
       FROM orchestration_v2_projection_messages AS last
       WHERE last.thread_id = t.thread_id AND last.role IN ('assistant', 'user')
       ORDER BY last.created_at DESC, last.message_id DESC LIMIT 1) AS decision
    FROM orchestration_v2_projection_threads AS t
    JOIN orchestration_v2_projection_messages AS first ON first.message_id = (
      SELECT m.message_id FROM orchestration_v2_projection_messages AS m
      WHERE m.thread_id = t.thread_id AND m.role = 'user'
      ORDER BY m.created_at, m.message_id LIMIT 1
    )
    WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
      AND (json_extract(first.payload_json, '$.text') GLOB '$start-work [0-9]*'
        OR json_extract(first.payload_json, '$.text') GLOB '$review-ticket [0-9]*'
        OR json_extract(first.payload_json, '$.text') GLOB '$analyze-pr-feedback [0-9]*')
  `;
  return rows.flatMap(({ threadId, command, decision }) => {
    const match = /^\$(?:start-work|review-ticket|analyze-pr-feedback) ([1-9]\d*)\s*(?:\n|$)/.exec(
      command.trim(),
    );
    if (!match) return [];
    return [
      {
        threadId,
        ticketId: Number(match[1]),
        needsInput: questionnaireChoices(decision ?? "").length > 0,
      },
    ];
  });
});

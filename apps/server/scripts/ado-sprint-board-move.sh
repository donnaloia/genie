#!/bin/bash
# Fork feature: moves one work item to a column of the team board by setting its state to the
# state that column maps to, then prints one JSON object. Usage: ado-sprint-board-move.sh <id> <column>
# Credentials come from the Cursor workflow loader in ~/.cursor/scripts/lib; this script never reads
# or prints them. On any failure it prints {"error": "..."} and exits 0. It writes only System.State.
# Settings (all optional): ADO_ORG, ADO_PROJECT, T3_SPRINT_BOARD_TEAM, T3_SPRINT_BOARD_NAME.
set -uo pipefail

fail() {
  jq -cn --arg message "$1" '{error: $message}'
  exit 0
}

command -v jq >/dev/null 2>&1 || { echo '{"error":"jq is not installed."}'; exit 0; }
command -v curl >/dev/null 2>&1 || fail "curl is not installed."

ID="${1:-}"
COLUMN="${2:-}"
[[ "$ID" =~ ^[0-9]+$ ]] || fail "The ticket id must be a number."
[ -n "$COLUMN" ] || fail "A target column is required."

[ -f "$HOME/.cursor/scripts/lib/load-env.sh" ] || fail "~/.cursor/scripts/lib/load-env.sh was not found."
# shellcheck disable=SC1091
source "$HOME/.cursor/scripts/lib/load-env.sh" >/dev/null 2>&1
[ -n "${ADO_ACCESS_TOKEN:-}" ] || fail "ADO_ACCESS_TOKEN is not set (see ~/.cursor/env)."

ORG="${ADO_ORG:-CSGDevOpsAutomation}"
PROJECT="${ADO_PROJECT:-CSG-Wk-Mgmt}"
TEAM="${T3_SPRINT_BOARD_TEAM:-Xponent-Engineering-JO-Dev-Brick}"
BOARD="${T3_SPRINT_BOARD_NAME:-Stories}"
BASE="https://dev.azure.com/$ORG/$PROJECT"
TEAM_BASE="$BASE/$TEAM"

is_json() { jq -e . >/dev/null 2>&1 <<<"$1"; }

item=$(curl -sS --max-time 30 -u ":${ADO_ACCESS_TOKEN}" -H "Accept: application/json" \
  "$BASE/_apis/wit/workitems/$ID?fields=System.WorkItemType,System.State&api-version=7.1")
is_json "$item" || fail "Azure DevOps did not return JSON for ticket $ID."
type=$(jq -r '.fields["System.WorkItemType"] // empty' <<<"$item")
current_state=$(jq -r '.fields["System.State"] // empty' <<<"$item")
[ -n "$type" ] || fail "Ticket $ID was not found: $(jq -r '.message // "unknown error"' <<<"$item")"

columns=$(curl -sS --max-time 30 -u ":${ADO_ACCESS_TOKEN}" -H "Accept: application/json" \
  "$TEAM_BASE/_apis/work/boards/$BOARD/columns?api-version=7.1")
is_json "$columns" || fail "Could not read the columns of the $BOARD board."

column_type=$(jq -r --arg c "$COLUMN" '[.value[]? | select(.name == $c)][0].columnType // empty' <<<"$columns")
[ -n "$column_type" ] || fail "The $BOARD board has no column named $COLUMN."
# Closing a ticket is not something a drop should do, and nothing moves back to New this way.
[ "$column_type" = "inProgress" ] || fail "Tickets can only be moved between the in-progress columns here."
target_state=$(jq -r --arg c "$COLUMN" --arg t "$type" '[.value[]? | select(.name == $c)][0].stateMappings[$t] // empty' <<<"$columns")
[ -n "$target_state" ] || fail "The $COLUMN column has no state for $type tickets."

if [ "$target_state" = "$current_state" ]; then
  jq -cn --argjson id "$ID" --arg state "$target_state" '{ok: true, id: $id, state: $state, previousState: $state, changed: false}'
  exit 0
fi

patch=$(jq -cn --arg v "$target_state" '[{op: "replace", path: "/fields/System.State", value: $v}]')
result=$(curl -sS --max-time 30 -u ":${ADO_ACCESS_TOKEN}" -X PATCH \
  -H "Content-Type: application/json-patch+json" -d "$patch" \
  "$BASE/_apis/wit/workitems/$ID?api-version=7.1")
is_json "$result" || fail "Azure DevOps did not return JSON when moving ticket $ID."
new_state=$(jq -r '.fields["System.State"] // empty' <<<"$result")
[ "$new_state" = "$target_state" ] || fail "Azure DevOps did not move ticket $ID: $(jq -r '.message // "unknown error"' <<<"$result")"

jq -cn --argjson id "$ID" --arg state "$new_state" --arg previous "$current_state" \
  '{ok: true, id: $id, state: $state, previousState: $previous, changed: true}'

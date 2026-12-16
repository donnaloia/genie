#!/bin/bash
# Fork feature: prints the team board (Stories) from Azure DevOps as one JSON object, for the
# sprint board page. Credentials come from the Cursor workflow loader in ~/.cursor/scripts/lib;
# this script never reads or prints them. On any failure it prints {"error": "..."} and exits 0.
# Settings (all optional): ADO_ORG, ADO_PROJECT, T3_SPRINT_BOARD_TEAM, T3_SPRINT_BOARD_NAME.
set -uo pipefail

fail() {
  jq -cn --arg message "$1" '{error: $message}'
  exit 0
}

command -v jq >/dev/null 2>&1 || { echo '{"error":"jq is not installed."}'; exit 0; }
command -v curl >/dev/null 2>&1 || fail "curl is not installed."
[ -f "$HOME/.cursor/scripts/lib/load-env.sh" ] || fail "~/.cursor/scripts/lib/load-env.sh was not found."

# Credentials come from the user's own Cursor workflow loader; nothing here reads or prints them.
# shellcheck disable=SC1091
source "$HOME/.cursor/scripts/lib/load-env.sh" >/dev/null 2>&1
[ -n "${ADO_ACCESS_TOKEN:-}" ] || fail "ADO_ACCESS_TOKEN is not set (see ~/.cursor/env)."

ORG="${ADO_ORG:-CSGDevOpsAutomation}"
PROJECT="${ADO_PROJECT:-CSG-Wk-Mgmt}"
TEAM="${T3_SPRINT_BOARD_TEAM:-Xponent-Engineering-JO-Dev-Brick}"
BOARD="${T3_SPRINT_BOARD_NAME:-Stories}"
BASE="https://dev.azure.com/$ORG/$PROJECT"
TEAM_BASE="$BASE/$TEAM"

get() {
  curl -sS --max-time 30 -u ":${ADO_ACCESS_TOKEN}" -H "Accept: application/json" "$1"
}
post() {
  curl -sS --max-time 30 -u ":${ADO_ACCESS_TOKEN}" -H "Content-Type: application/json" -d "$2" "$1"
}
is_json() { jq -e . >/dev/null 2>&1 <<<"$1"; }

iterations=$(get "$TEAM_BASE/_apis/work/teamsettings/iterations?\$timeframe=current&api-version=7.1")
is_json "$iterations" || fail "Azure DevOps did not return JSON for the current sprint. Is your ADO token valid?"
iteration_path=$(jq -r '.value[0].path // empty' <<<"$iterations")
[ -n "$iteration_path" ] || fail "Could not find the current sprint for team $TEAM."
sprint=$(jq -c '.value[0] | {name: .name, path: .path, startDate: (.attributes.startDate // null), finishDate: (.attributes.finishDate // null)}' <<<"$iterations")

columns_json=$(get "$TEAM_BASE/_apis/work/boards/$BOARD/columns?api-version=7.1")
is_json "$columns_json" || fail "Could not read the columns of the $BOARD board."
columns=$(jq -c '[.value[] | {name: .name, itemLimit: (.itemLimit // 0)}]' <<<"$columns_json")

backlog=$(get "$TEAM_BASE/_apis/work/backlogs/Microsoft.RequirementCategory/workItems?api-version=7.1")
is_json "$backlog" || fail "Could not read the $BOARD board's work items."
# The backlog lists the board's items in their rank order, which is the order the board shows.
ids=$(jq -r '[.workItems[]?.target.id] | join(",")' <<<"$backlog")

items='[]'
if [ -n "$ids" ]; then
  fields="System.Id,System.Title,System.State,System.WorkItemType,System.AssignedTo,System.IterationPath,System.BoardColumn,System.BoardColumnDone,System.Tags,Microsoft.VSTS.Common.StateChangeDate,Custom.DocumentationOwner,Microsoft.VSTS.Scheduling.StoryPoints"
  # Work item reads take 200 ids at a time.
  chunk=()
  flush() {
    [ "${#chunk[@]}" -gt 0 ] || return 0
    local list
    list=$(IFS=,; echo "${chunk[*]}")
    local page
    page=$(get "$BASE/_apis/wit/workitems?ids=$list&fields=$fields&api-version=7.1")
    is_json "$page" || fail "Could not read the sprint's work items."
    jq -e '.value | type == "array"' >/dev/null 2>&1 <<<"$page" || fail "Azure DevOps rejected the work item read: $(jq -r '.message // "unknown error"' <<<"$page")"
    items=$(jq -c --argjson page "$page" '. + [$page.value[]? | {
      id: .id,
      title: (.fields["System.Title"] // ""),
      type: (.fields["System.WorkItemType"] // ""),
      state: (.fields["System.State"] // ""),
      column: (.fields["System.BoardColumn"] // .fields["System.State"] // ""),
      columnDone: (.fields["System.BoardColumnDone"] // false),
      iterationPath: (.fields["System.IterationPath"] // ""),
      assignedTo: (.fields["System.AssignedTo"].displayName // null),
      reviewer: (.fields["Custom.DocumentationOwner"] | if type == "object" then .displayName else . end | if . == "" then null else . end),
      stateChangedAt: (.fields["Microsoft.VSTS.Common.StateChangeDate"] // null),
      storyPoints: (.fields["Microsoft.VSTS.Scheduling.StoryPoints"] // null),
      tags: ((.fields["System.Tags"] // "") | split(";") | map(gsub("^\\s+|\\s+$"; "")) | map(select(length > 0))),
      url: ("'"$BASE"'/_workitems/edit/" + (.id | tostring))
    }]' <<<"$items")
    chunk=()
  }
  IFS=',' read -r -a all_ids <<<"$ids"
  for id in "${all_ids[@]}"; do
    chunk+=("$id")
    [ "${#chunk[@]}" -ge 200 ] && flush
  done
  flush
  # Keep the board's own order (the WIQL stack rank), which a work item read does not.
  items=$(jq -c --arg ids "$ids" '($ids | split(",") | map(tonumber)) as $order | sort_by(.id as $id | $order | index($id))' <<<"$items")

  # Unresolved review feedback: threads that are still active or pending and hold a human comment,
  # on the open pull requests of every ticket that is not closed, whoever it is assigned to and
  # whichever lane it is in. Reviewer assignments and other system events are not feedback. A
  # ticket whose pull requests could not be read keeps unresolvedComments null, so no badge shows.
  review_ids=$(jq -r '[.[] | select(.column != "Closed") | .id][0:200] | join(",")' <<<"$items")
  # Who is looking: the board marks a ticket as needing dev approval only when the viewer is that
  # ticket's code reviewer. T3_SPRINT_BOARD_ME overrides the name. The approving group is the
  # required reviewer whose name ends in T3_SPRINT_BOARD_APPROVAL_GROUP (default "Dev Team").
  viewer="${T3_SPRINT_BOARD_ME:-}"
  approval_group="${T3_SPRINT_BOARD_APPROVAL_GROUP:-Dev Team}"
  if [ -z "$viewer" ]; then
    viewer=$(get "https://dev.azure.com/$ORG/_apis/connectionData" | jq -r '.authenticatedUser.providerDisplayName // empty' 2>/dev/null)
  fi
  if [ -n "$review_ids" ]; then
    scratch=$(mktemp -d)
    mkdir "$scratch/comments" "$scratch/votes"
    trap 'rm -rf "$scratch"' EXIT
    count_unresolved() {
      local ticket=$1 project=$2 repo=$3 pr=$4 pr_url info threads
      pr_url="https://dev.azure.com/$ORG/$project/_apis/git/repositories/$repo/pullRequests/$pr"
      info=$(get "$pr_url?api-version=7.1")
      threads=$(get "$pr_url/threads?api-version=7.1")
      is_json "$info" && is_json "$threads" || return 0
      jq -e '.status == "active"' >/dev/null 2>&1 <<<"$info" || return 0
      jq -r --arg ticket "$ticket" '[.value[]?
          | select((.isDeleted // false) | not)
          | select(.status == "active" or .status == "pending")
          | select(any(.comments[]?; .commentType != "system" and ((.isDeleted // false) | not)))]
        | "\($ticket) \(length)"' <<<"$threads" >"$scratch/comments/$ticket.$pr" 2>/dev/null
      # 1 when the approving group has not approved this pull request (its vote is under 5: 10 is
      # approved and 5 approved with suggestions). A rebase resets every vote, so a pull request
      # that was approved before the rebase counts again. A pull request that does not list the
      # group writes nothing.
      jq -r --arg ticket "$ticket" --arg group "$approval_group" '
        [.reviewers[]? | select(.displayName == $group or (.displayName | endswith("\\" + $group)))]
        | select(length > 0) | "\($ticket) \(if any(.[]; .vote >= 5) then 0 else 1 end)"' <<<"$info" >"$scratch/votes/$ticket.$pr" 2>/dev/null
    }
    relations=$(get "$BASE/_apis/wit/workitems?ids=$review_ids&\$expand=relations&api-version=7.1")
    if is_json "$relations"; then
      while read -r ticket project repo pr; do
        [ -n "$pr" ] || continue
        while [ "$(jobs -rp | wc -l)" -ge 8 ]; do sleep 0.1; done
        count_unresolved "$ticket" "$project" "$repo" "$pr" &
      done < <(jq -r '.value[]? | .id as $id | .relations[]? | select(.attributes.name == "Pull Request")
        | "\($id) \(.url | sub("^.*PullRequestId/"; "") | gsub("%2[Ff]"; " "))"' <<<"$relations")
      wait
    fi
    unresolved=$(find "$scratch/comments" -type f -exec cat {} + 2>/dev/null | jq -Rn '
      [inputs | split(" ") | select(length == 2) | {key: .[0], value: (.[1] | tonumber)}]
      | group_by(.key) | map({key: .[0].key, value: (map(.value) | add)}) | from_entries')
    is_json "${unresolved:-}" || unresolved='{}'
    items=$(jq -c --argjson counts "$unresolved" 'map(. + {unresolvedComments: ($counts[(.id | tostring)] // null)})' <<<"$items")
    missing=$(find "$scratch/votes" -type f -exec cat {} + 2>/dev/null | jq -Rn '
      [inputs | split(" ") | select(length == 2) | {key: .[0], value: (.[1] == "1")}]
      | group_by(.key) | map({key: .[0].key, value: (map(.value) | any)}) | from_entries')
    is_json "${missing:-}" || missing='{}'
    # needsApproval: true or false only on tickets the viewer reviews in Code Review and QA, else null.
    items=$(jq -c --argjson missing "$missing" --arg me "$viewer" 'map((.id | tostring) as $key | . + {needsApproval:
      (if $me != "" and .reviewer == $me and (.column == "In Code Review" or .column == "In QA")
        then (if ($missing | has($key)) then $missing[$key] else null end) else null end)})' <<<"$items")
  fi
fi

jq -cn --argjson sprint "$sprint" --argjson columns "$columns" --argjson items "$items" --arg team "$TEAM" --arg board "$BOARD" \
  '{team: $team, board: $board, sprint: $sprint, columns: $columns, items: $items, fetchedAt: (now | todate)}'

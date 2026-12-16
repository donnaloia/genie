import { createFileRoute } from "@tanstack/react-router";

import { SprintBoardPage } from "../components/sprintBoard/SprintBoardPage";

export const Route = createFileRoute("/_chat/sprint-board")({
  component: SprintBoardPage,
});

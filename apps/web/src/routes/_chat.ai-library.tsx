import { createFileRoute } from "@tanstack/react-router";

import { AiLibraryPage } from "../components/aiLibrary/AiLibraryPage";

export const Route = createFileRoute("/_chat/ai-library")({
  component: AiLibraryPage,
});

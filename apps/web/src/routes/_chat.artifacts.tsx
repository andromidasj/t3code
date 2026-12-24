import { createFileRoute } from "@tanstack/react-router";

import { ArtifactsPage } from "../fork/ArtifactsPage";
import { artifactsSearchFromUrl } from "../fork/artifactsView";

export const Route = createFileRoute("/_chat/artifacts")({
  validateSearch: artifactsSearchFromUrl,
  component: ArtifactsPage,
});

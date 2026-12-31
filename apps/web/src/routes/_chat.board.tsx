import { createFileRoute, redirect } from "@tanstack/react-router";

// Fork: the page is gone, but an open window or its history can still name it.
export const Route = createFileRoute("/_chat/board")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});

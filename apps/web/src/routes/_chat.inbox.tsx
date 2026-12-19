import { createFileRoute } from "@tanstack/react-router";

import { InboxPage } from "../fork/InboxPage";
import { inboxPageSearchFromUrl } from "../fork/inboxView";

export const Route = createFileRoute("/_chat/inbox")({
  validateSearch: inboxPageSearchFromUrl,
  component: InboxPage,
});

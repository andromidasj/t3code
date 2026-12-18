import { createFileRoute } from "@tanstack/react-router";

import { inboxSearchFromUrl } from "../fork/inboxView";

// _chat owns ChatView; omitting component avoids fetching an empty code-split chunk on entry.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  // Fork: the Inbox item shown over the thread.
  validateSearch: inboxSearchFromUrl,
});

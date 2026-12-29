import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, expect, it } from "vite-plus/test";

import type { ThreadNeed } from "./threadsInbox.logic";
import {
  planThreadsInboxAdvance,
  showMoment,
  useInboxMomentStore,
  type ThreadsInboxShown,
} from "./threadsInboxAdvance";

const ref = { environmentId: EnvironmentId.make("mac"), threadId: ThreadId.make("b") };
const approval: ThreadNeed = { kind: "approval", since: 1, asks: 0, onlyAsks: false };

afterEach(() => showMoment(null));

it("goes on by the list as the answer lands, and stays once another Space shows", () => {
  let shown: ThreadsInboxShown = { spaceId: "harbour", order: ["mac:b"], needs: new Map() };
  const opened: string[] = [];
  const plan = () =>
    planThreadsInboxAdvance({
      ref,
      readShown: () => shown,
      open: ({ threadId }) => opened.push(threadId),
    });
  const [first, second, third] = [plan(), plan(), plan()];
  first();
  expect(useInboxMomentStore.getState().moment?.kind).toBe("clear");
  // A thread that came to need the user while the answer was on its way.
  shown = { ...shown, order: ["mac:a", "mac:b"], needs: new Map([["mac:a", approval]]) };
  second();
  expect(opened).toEqual(["a"]);
  shown = { ...shown, spaceId: "garden" };
  third();
  expect(opened).toEqual(["a"]);
  expect(useInboxMomentStore.getState().moment?.kind).toBe("sent");
});

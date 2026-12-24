import { describe, expect, it } from "vite-plus/test";

import {
  isDefaultThreadDetailsVisibility,
  moveThreadDetailsBlock,
  openInFollowsEnvironment,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
} from "./threadDetailsItems";

describe("thread details items", () => {
  it.each([
    { items: {}, usage: true, context: true, repositories: true, isDefault: true },
    {
      items: { usage: false, retired: false, gitActions: false },
      usage: false,
      context: true,
      repositories: false,
      isDefault: false,
    },
  ])("shows Usage and Context until switched off: %o", (row) => {
    const visibility = resolveThreadDetailsVisibility({ threadDetailsItems: row.items });
    expect(isDefaultThreadDetailsVisibility(visibility)).toBe(row.isDefault);
    expect(visibility.usage).toBe(row.usage);
    expect(visibility.context).toBe(row.context);
    expect(visibility.servers).toBe(true);
    expect(visibility.gitActions).toBe(false);
    expect(visibility.branch).toBe(true);
    expect(visibility.changes).toBe(true);
    expect(visibility.repositories).toBe(row.repositories);
  });

  it.each([{}, { gitActions: false }, { gitActions: true, repositories: false }])(
    "keeps Repositories where it was when Git actions changes: %o",
    (items) => {
      const settings = { threadDetailsItems: items };
      const before = resolveThreadDetailsVisibility(settings);
      const gitActions = THREAD_DETAILS_ITEMS.find((item) => item.id === "gitActions")!;
      const after = resolveThreadDetailsVisibility({
        ...settings,
        threadDetailsItems: setThreadDetailsItem(settings, gitActions, !before.gitActions),
      });
      expect(after.gitActions).toBe(!before.gitActions);
      expect(after.repositories).toBe(before.repositories);
    },
  );

  it("orders blocks from the saved list, keeping unknown ids out and missing ones near their default neighbor", () => {
    expect(
      resolveThreadDetailsOrder({
        threadDetailsOrder: ["relationships", "retired", "environment", "branch", "relationships"],
      }),
    ).toEqual([
      "relationships",
      "tasks",
      "usage",
      "context",
      "machineLoad",
      "environment",
      "openIn",
      "workspace",
      "branch",
      "git",
      "scripts",
      "repositories",
      "servers",
      "automations",
    ]);
  });

  it("saves an order equal to the default as empty", () => {
    const order = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
    const moved = moveThreadDetailsBlock(order, "usage", "environment");
    expect(moved[0]).toBe("usage");
    expect(
      moveThreadDetailsBlock(
        resolveThreadDetailsOrder({ threadDetailsOrder: moved }),
        "usage",
        "tasks",
      ),
    ).toEqual([]);
  });

  it.each([
    // The official order, which a card moved before this change was saved from.
    { saved: ["environment", "workspace", "openIn", "scripts", "branch", "git"], joins: true },
    { saved: ["environment", "workspace", "scripts", "openIn", "branch", "git"], joins: false },
    { saved: ["openIn", "environment", "workspace", "scripts", "branch", "git"], joins: false },
  ])("joins Open in editor to the machine's row only from beside it: %o", ({ saved, joins }) => {
    expect(openInFollowsEnvironment(resolveThreadDetailsOrder({ threadDetailsOrder: saved }))).toBe(
      joins,
    );
  });

  it("moves Open in editor with the machine while they share a row", () => {
    const order = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
    expect(moveThreadDetailsBlock(order, "environment", "branch", true).slice(0, 4)).toEqual([
      "workspace",
      "branch",
      "environment",
      "openIn",
    ]);
    expect(moveThreadDetailsBlock(order, "branch", "openIn", true).slice(0, 3)).toEqual([
      "environment",
      "openIn",
      "branch",
    ]);
    expect(moveThreadDetailsBlock(order, "branch", "openIn").slice(0, 3)).toEqual([
      "environment",
      "branch",
      "openIn",
    ]);
  });
});

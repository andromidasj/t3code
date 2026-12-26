import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { describe, expect, it } from "vite-plus/test";

import {
  createSpace,
  deleteSpace,
  HOME_SPACE,
  moveProjectToSpace,
  moveSpace,
  nextSpaceLook,
  normalizeSidebarSpaces,
  normalizeSpaceLastThreads,
  pruneSpaceLastThreads,
  rememberSpaceThread,
  removeProjectFromSpace,
  resolveSpaceNewThreadProjectRef,
  resolveSpaceReturnThread,
  resolveSpaces,
  restoreSpace,
  setActiveSpace,
  setDefaultSpace,
  setGridLabel,
  setGridThread,
  spaceIdForProject,
  updateSpace,
  type SidebarSpace,
  type SidebarSpacesState,
  spaceShortcutIndex,
} from "./spaces.logic";

const EMPTY: SidebarSpacesState = { spaces: [], defaultSpaceId: null, activeSpaceId: null };

function space(id: string, projectKeys: string[] = [], extra: Partial<SidebarSpace> = {}) {
  return {
    id,
    name: id,
    icon: "folder" as const,
    tint: "none" as const,
    projectKeys,
    gridThreadKeys: [],
    gridLabels: {},
    ...extra,
  };
}

const three: SidebarSpacesState = {
  spaces: [space("home", ["chief"]), space("eye", ["eagle"]), space("work", ["max"])],
  defaultSpaceId: "home",
  activeSpaceId: "eye",
};

const ids = (state: SidebarSpacesState) => state.spaces.map((entry) => entry.id);
const keysOf = (state: SidebarSpacesState, id: string) =>
  state.spaces.find((entry) => entry.id === id)?.projectKeys;

describe("stored Spaces", () => {
  it("keeps valid Spaces, repairs looks, and gives each project one Space", () => {
    const spaces = normalizeSidebarSpaces([
      { id: "a", name: "A", icon: "home", tint: "sky", projectKeys: ["p", "p", "q", 3] },
      { id: "a", name: "duplicate" },
      { id: "", name: "no id" },
      "junk",
      {
        id: "b",
        name: 7,
        icon: "rocket",
        tint: "plaid",
        projectKeys: ["q", "r"],
        gridThreadKeys: ["t1", "t1", 2],
        gridLabels: { t1: "One", t2: "  ", t3: 4 },
      },
    ]);
    expect(spaces).toEqual([
      {
        id: "a",
        name: "A",
        icon: "home",
        tint: "sky",
        projectKeys: ["p", "q"],
        gridThreadKeys: [],
        gridLabels: {},
      },
      {
        id: "b",
        name: "",
        icon: "folder",
        tint: "none",
        projectKeys: ["r"],
        gridThreadKeys: ["t1"],
        gridLabels: { t1: "One" },
      },
    ]);
    expect(normalizeSidebarSpaces("nope")).toEqual([]);
  });

  it("shows one Home Space holding every project before any change", () => {
    const resolved = resolveSpaces(EMPTY);
    expect(resolved.spaces).toEqual([HOME_SPACE]);
    expect(resolved.defaultSpace).toBe(HOME_SPACE);
    expect(resolved.activeSpace).toBe(HOME_SPACE);
    expect(spaceIdForProject(resolved, "anything")).toBe("space-home");
  });

  it("falls back to the first Space for a missing default, and to the default when showing none", () => {
    const resolved = resolveSpaces({ ...three, defaultSpaceId: "gone", activeSpaceId: "gone" });
    expect(resolved.defaultSpace.id).toBe("home");
    expect(resolved.activeSpace.id).toBe("home");
    expect(resolveSpaces({ ...three, activeSpaceId: null }).activeSpace.id).toBe("home");
  });

  it("puts a project in the Space that lists it, else the default", () => {
    const resolved = resolveSpaces(three);
    expect(spaceIdForProject(resolved, "eagle")).toBe("eye");
    expect(spaceIdForProject(resolved, "brand new")).toBe("home");
  });
});

describe("changing Spaces", () => {
  it("writes the Home Space out on the first change", () => {
    const next = setActiveSpace(EMPTY, "space-home");
    expect(next).toEqual({
      spaces: [HOME_SPACE],
      defaultSpaceId: "space-home",
      activeSpaceId: "space-home",
    });
  });

  it("switches only to a Space that exists", () => {
    expect(setActiveSpace(three, "work").activeSpaceId).toBe("work");
    expect(setActiveSpace(three, "gone").activeSpaceId).toBe("eye");
  });

  it("adds a Space after the others and shows it, with a look not yet taken", () => {
    const look = nextSpaceLook([
      { icon: "home", tint: "indigo" },
      { icon: "eye", tint: "sky" },
    ]);
    expect(look).toEqual({ icon: "briefcase", tint: "emerald" });
    const next = createSpace(EMPTY, { id: "new", name: "New", ...look });
    expect(ids(next)).toEqual(["space-home", "new"]);
    expect(next.activeSpaceId).toBe("new");
    expect(next.defaultSpaceId).toBe("space-home");
    expect(createSpace(next, { id: "new", name: "Again", ...look })).toEqual(next);
  });

  it("renames and restyles one Space", () => {
    const next = updateSpace(three, "eye", { name: "Eagle", tint: "sky", icon: "eye" });
    expect(next.spaces[1]).toMatchObject({ name: "Eagle", tint: "sky", icon: "eye" });
    expect(next.spaces[0]).toBe(three.spaces[0]);
  });

  it("moves a project into one Space and out of the rest", () => {
    const next = moveProjectToSpace(three, "eagle", "work");
    expect(keysOf(next, "eye")).toEqual([]);
    expect(keysOf(next, "work")).toEqual(["max", "eagle"]);
    // An unlisted project is written into the default explicitly, which is unambiguous.
    expect(keysOf(moveProjectToSpace(three, "loose", "home"), "home")).toEqual(["chief", "loose"]);
    expect(moveProjectToSpace(three, "eagle", "gone").spaces).toEqual(three.spaces);
  });

  it("returns a project taken out of a Space to the default", () => {
    const next = removeProjectFromSpace(three, "eagle", "eye");
    expect(keysOf(next, "eye")).toEqual([]);
    expect(spaceIdForProject(resolveSpaces(next), "eagle")).toBe("home");
  });

  it("keeps unassigned projects where they were when the default changes", () => {
    const next = setDefaultSpace(three, "work", ["chief", "eagle", "max", "loose"]);
    expect(next.defaultSpaceId).toBe("work");
    expect(keysOf(next, "home")).toEqual(["chief", "loose"]);
    const resolved = resolveSpaces(next);
    expect(spaceIdForProject(resolved, "loose")).toBe("home");
    expect(spaceIdForProject(resolved, "brand new")).toBe("work");
    expect(setDefaultSpace(three, "home", ["loose"])).toEqual({ ...three });
  });

  it("deletes a Space into the default, never the last one", () => {
    const shown = deleteSpace(three, "eye");
    expect(ids(shown)).toEqual(["home", "work"]);
    expect(shown.activeSpaceId).toBe("home");
    expect(spaceIdForProject(resolveSpaces(shown), "eagle")).toBe("home");

    const defaultGone = deleteSpace({ ...three, activeSpaceId: "work" }, "home");
    expect(defaultGone.defaultSpaceId).toBe("eye");
    expect(defaultGone.activeSpaceId).toBe("work");
    expect(spaceIdForProject(resolveSpaces(defaultGone), "chief")).toBe("eye");

    const only = { spaces: [space("solo")], defaultSpaceId: "solo", activeSpaceId: "solo" };
    expect(deleteSpace(only, "solo")).toEqual(only);
  });

  it("puts a deleted Space back as it was, keeping what changed since", () => {
    for (const id of ["home", "eye", "work"]) {
      const before = { ...three, activeSpaceId: id };
      expect(restoreSpace(deleteSpace(before, id), before, id)).toEqual(before);
    }

    // Two deleted, brought back in either order.
    const oneGone = deleteSpace(three, "eye");
    const twoGone = deleteSpace(oneGone, "work");
    const eyeFirst = restoreSpace(twoGone, three, "eye");
    expect(ids(restoreSpace(eyeFirst, oneGone, "work"))).toEqual(["home", "eye", "work"]);
    const workFirst = restoreSpace(twoGone, oneGone, "work");
    expect(ids(restoreSpace(workFirst, three, "eye"))).toEqual(["home", "eye", "work"]);

    // A Space renamed and given the deleted one's project since: only the project goes back.
    const since = moveProjectToSpace(
      updateSpace(oneGone, "work", { name: "Office" }),
      "eagle",
      "work",
    );
    const restored = restoreSpace(since, three, "eye");
    expect(keysOf(restored, "eye")).toEqual(["eagle"]);
    expect(keysOf(restored, "work")).not.toContain("eagle");
    expect(restored.spaces.at(-1)?.name).toBe("Office");
    expect(restoreSpace(restored, three, "eye")).toEqual(restored);
  });

  it("reorders Spaces one place at a time", () => {
    expect(ids(moveSpace(three, "eye", -1))).toEqual(["eye", "home", "work"]);
    expect(ids(moveSpace(three, "work", 1))).toEqual(["home", "eye", "work"]);
  });

  it("pins threads to a Space's grid in order, and unpinning drops the label", () => {
    let next = setGridThread(three, "eye", "t1", true);
    next = setGridThread(next, "eye", "t2", true);
    next = setGridThread(next, "eye", "t1", true);
    expect(next.spaces[1]!.gridThreadKeys).toEqual(["t2", "t1"]);
    next = setGridLabel(next, "eye", "t1", "  Lane  ");
    expect(next.spaces[1]!.gridLabels).toEqual({ t1: "Lane" });
    expect(setGridLabel(next, "eye", "t1", " ").spaces[1]!.gridLabels).toEqual({});
    next = setGridThread(next, "eye", "t1", false);
    expect(next.spaces[1]!.gridThreadKeys).toEqual(["t2"]);
    expect(next.spaces[1]!.gridLabels).toEqual({});
  });
});

describe("new threads in a Space", () => {
  const env = EnvironmentId.make("bots");
  const ref = (id: string): ScopedProjectRef => ({
    environmentId: env,
    projectId: ProjectId.make(id),
  });
  const group = (id: string, members = [ref(id)]) => ({
    environmentId: env,
    id: ProjectId.make(id),
    memberProjectRefs: members,
  });

  it("uses the open thread's project when the Space has it, else its only project", () => {
    const groups = [group("chief"), group("penny", [ref("penny"), ref("penny-dev")])];
    expect(resolveSpaceNewThreadProjectRef(groups, ref("penny-dev"))).toEqual(ref("penny-dev"));
    expect(resolveSpaceNewThreadProjectRef(groups, ref("elsewhere"))).toBeNull();
    expect(resolveSpaceNewThreadProjectRef([group("chief")], ref("elsewhere"))).toEqual(
      ref("chief"),
    );
    expect(resolveSpaceNewThreadProjectRef([], null)).toBeNull();
  });
});

describe("Space last threads", () => {
  it("keeps string entries, records each Space's thread and forgets deleted Spaces", () => {
    expect(normalizeSpaceLastThreads({ home: "env:a", eye: 3, work: "" })).toEqual({
      home: "env:a",
    });
    expect(normalizeSpaceLastThreads(["env:a"])).toEqual({});
    const last = rememberSpaceThread({ home: "env:a" }, "eye", "env:q");
    expect(last).toEqual({ home: "env:a", eye: "env:q" });
    expect(rememberSpaceThread(last, "eye", "env:q")).toBe(last);
    expect(pruneSpaceLastThreads(last, ["home"])).toEqual({ home: "env:a" });
    expect(pruneSpaceLastThreads(last, ["home", "eye"])).toBe(last);
  });

  it("returns to a Space's last thread only while it is live, in that Space and not open", () => {
    const spaceIdsByThreadKey = new Map([
      ["env:a", ["home"]],
      ["env:lane", ["work", "eye"]],
      ["env:moved", ["work"]],
      ["env:settled", ["home"]],
    ]);
    const resolve = (spaceId: string, last: Record<string, string>, current = "env:q") =>
      resolveSpaceReturnThread({
        last,
        spaceId,
        currentThreadKey: current,
        spaceIdsByThreadKey,
        isLive: (key) => key !== "env:settled",
      });
    expect(resolve("home", { home: "env:a" })).toBe("env:a");
    expect(resolve("eye", { eye: "env:lane" })).toBe("env:lane");
    expect(resolve("eye", {})).toBeNull();
    expect(resolve("home", { home: "env:moved" })).toBeNull();
    expect(resolve("home", { home: "env:settled" })).toBeNull();
    expect(resolve("home", { home: "env:gone" })).toBeNull();
    expect(resolve("home", { home: "env:a" }, "env:a")).toBeNull();
  });
});

describe("Space shortcuts", () => {
  const press = (
    key: string,
    modifiers: Partial<Record<"ctrl" | "meta" | "alt" | "shift", boolean>>,
  ) => ({
    key,
    ctrlKey: modifiers.ctrl ?? false,
    metaKey: modifiers.meta ?? false,
    altKey: modifiers.alt ?? false,
    shiftKey: modifiers.shift ?? false,
  });

  it("reads Ctrl+1 to Ctrl+9 and nothing else", () => {
    expect(spaceShortcutIndex(press("1", { ctrl: true }))).toBe(0);
    expect(spaceShortcutIndex(press("9", { ctrl: true }))).toBe(8);
    expect(spaceShortcutIndex(press("0", { ctrl: true }))).toBeNull();
    expect(spaceShortcutIndex(press("1", {}))).toBeNull();
    expect(spaceShortcutIndex(press("1", { ctrl: true, meta: true }))).toBeNull();
    expect(spaceShortcutIndex(press("1", { ctrl: true, shift: true }))).toBeNull();
  });
});

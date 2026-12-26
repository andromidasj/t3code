import { splitPromptIntoComposerSegments } from "@t3tools/client-runtime/composer-editor/mentions";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { afterEach, describe, expect, it } from "vite-plus/test";

import "./boardLinks";
import { setComposerProjectMentionRegistry } from "./composerProjectMentionRegistry";

afterEach(() => setComposerProjectMentionRegistry([]));

describe("composer inline token extensions", () => {
  it("parses @Project mentions and board links through the shared composer parser", () => {
    setComposerProjectMentionRegistry([
      {
        id: "fork-project:key:eagle",
        type: "fork-project",
        projectKey: "key:eagle",
        project: {
          environmentId: EnvironmentId.make("env-bots"),
          workspaceRoot: "/desks/eagle",
          title: "Eagle Eye",
          faviconPath: null,
          projectIcon: null,
        },
        label: "Eagle Eye",
        description: "",
      },
    ]);
    const link = "[Ask @Eagle Eye](t3-board://chief/EAG-81)";

    expect(splitPromptIntoComposerSegments(`ping @Eagle Eye about ${link} now`)).toEqual([
      { type: "text", text: "ping " },
      { type: "mention", path: "Eagle Eye", source: "@Eagle Eye" },
      { type: "text", text: " about " },
      // The board link wins over the project mention inside its label.
      { type: "mention", path: "t3-board://chief/EAG-81", source: link },
      { type: "text", text: " now" },
    ]);
  });
});

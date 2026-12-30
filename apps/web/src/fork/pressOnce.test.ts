// oxlint-disable effecttsgo/node-builtin-import -- reads the command files on disk.
import * as NodeFS from "node:fs";

import { expect, it } from "vite-plus/test";

import { ACTING_COMMANDS } from "./actingCommands";

const STATE = new URL("../../../../packages/client-runtime/src/state/", import.meta.url);
const ACTS =
  /\b(?:adopt|answer|approve|archive|cancel|clear|close|comment|confirm|consume|create|delete|deny|disable|dismiss|disconnect|force|interrupt|logout|merge|move|promote|publish-repository|react|reaction|reclaim|remove|reply|resolution|resolve|respond|resume|retry|reviewers|revert|revoke|run|send|settle|shutdown|set-state|signal|snooze|start|stop|submit|uninstall|unlink)\b/;

/** Sets up, opens or closes something here: a second press changes nothing the user could miss. */
const DOES_NOT_ACT = new Set([
  "assets:create-url",
  "commands:project:create",
  "commands:thread:fork-from-run",
  "commands:thread:mcp-sign-in-start",
  "commands:thread:reorder-queued-run",
  "commands:thread:retry-workspace-preparation",
  "commands:thread:set-auto-settle",
  "device:close",
  "git:resolve-pull-request",
  "orchestration:thread-family-for-delete",
  "preview:close",
  "projects:create-from-thread",
  "projects:create-new",
  "provider:auth-cancel",
  "provider:auth-respond",
  "provider:auth-start",
  "provider:install-cancel",
  "provider:install-start",
  "pull-requests:request-reviewers",
  "pull-requests:update-comment",
  "server:acp-registry:disable-provider",
  "server:auth-create-pairing-credential",
  "server:guest-share:create",
  "server:mcp-gateway-sign-in-start",
  "server:retry-resource-telemetry",
  "source-control:project-clone-cancel",
  "source-control:project-clone-retry",
  "source-control:project-clone-start",
  "source-control:sign-in-cancel",
  "source-control:sign-in-start",
  "terminal:clear",
  "terminal:close",
  "vcs:cancel-worktree-setup",
  "vcs:create-ref",
  "vcs:create-worktree",
  "vcs:create-worktree-ahead",
]);

it("knows of every command whether a second press of its button may run it again", () => {
  const labels = NodeFS.readdirSync(STATE)
    .filter((file) => file.endsWith(".ts") && !file.includes(".test."))
    .flatMap((file) => {
      const text = NodeFS.readFileSync(new URL(file, STATE), "utf8");
      return [
        ...[...text.matchAll(/label: "environment-data:([^"]+)"/g)].map((match) => match[1]!),
        ...[...text.matchAll(/threadCommand\(\s*"([^"]+)"/g)].map(
          (match) => `commands:thread:${match[1]}`,
        ),
      ];
    });
  expect(labels.length).toBeGreaterThan(150);
  const known = new Set(labels.map((label) => `environment-data:${label}`));
  expect([...ACTING_COMMANDS].filter((label) => !known.has(label))).toEqual([]);
  expect(
    labels.filter(
      (label) =>
        ACTS.test(label.split(":").slice(1).join(":")) &&
        !DOES_NOT_ACT.has(label) &&
        !ACTING_COMMANDS.has(`environment-data:${label}`),
    ),
  ).toEqual([]);
});

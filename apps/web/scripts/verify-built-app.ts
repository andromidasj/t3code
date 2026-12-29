// oxlint-disable effecttsgo/node-builtin-import -- plain Node script a person or CI runs against a built client.
// Runs a built web client against an isolated official T3 0.1.18 server holding the synthetic world
// (test/world), in headless Chromium, and fails on any uncaught or console error. The pages, chunks,
// socket, server and provider process are real; only the agent's turns are recordings.
//
//   node apps/web/scripts/verify-built-app.ts [--dist <folder>] [--shots <folder>]
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WsRpcGroup } from "@t3tools/contracts/rpc";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import { chromium, type BrowserContext, type Page } from "playwright";

import { worldBoard, worldSpaces } from "../test/world/worldBoard.ts";
import { WORLD_PROJECTS, WORLD_THREADS, worldTurns } from "../test/world/worldThreads.ts";

const SERVER_VERSION = "0.1.18";
const STEP_TIMEOUT_MS = 30_000;
const checkout = NodeURL.fileURLToPath(new URL("../../../", import.meta.url));

const { values: flags } = NodeUtil.parseArgs({
  options: { dist: { type: "string" }, shots: { type: "string" } },
});
const distDir = NodePath.resolve(flags.dist ?? NodePath.join(checkout, "apps/web/dist"));
const shotsDir = flags.shots === undefined ? null : NodePath.resolve(flags.shots);

/**
 * Threads whose first message runs a real turn, by the recording that plays it. The rest of the
 * world's threads are created without a turn.
 */
const TURNS: Readonly<Record<string, { readonly provider: string; readonly model: string }>> = {
  "harbour-desk": { provider: "replay", model: "showcase" },
  "berth-calendar": { provider: "replay", model: "bench-stream" },
  "story-hour": { provider: "replay", model: "approval" },
  "crane-schedule": { provider: "replay", model: "question" },
  "winter-storage": { provider: "replayTasks", model: "subagents" },
  "overdue-letters": { provider: "replay", model: "multi-turn" },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, read: () => Promise<T | null>, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(100);
  }
}

/** The official server binary for this machine, downloaded once and checked against its release. */
async function officialServer(): Promise<string> {
  const target = `${HostProcess.Platform.defaultValue()}-${HostProcess.Architecture.defaultValue()}`;
  const cache = NodePath.join(
    process.env.XDG_CACHE_HOME ?? NodePath.join(NodeOS.homedir(), ".cache"),
    "t3-redesign-harness",
  );
  const folder = NodePath.join(cache, `t3-${SERVER_VERSION}`);
  const binary = NodePath.join(folder, "t3");
  if (NodeFS.existsSync(binary)) return binary;
  const release = `https://github.com/pingdotgg/t3code/releases/download/v${SERVER_VERSION}`;
  const archive = `t3-${SERVER_VERSION}-${target}.tar.gz`;
  console.log(`Downloading the official ${archive} (about 200 MB, once).`);
  const get = async (name: string) => {
    const response = await fetch(`${release}/${name}`);
    if (!response.ok) throw new Error(`GET ${name} returned HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  };
  const sums = (await get("SHA256SUMS")).toString("utf8");
  const bytes = await get(archive);
  const digest = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
  const listed = sums
    .split("\n")
    .some((line) => line.startsWith(digest) && line.trim().endsWith(archive));
  if (!listed) throw new Error(`${archive} does not match the release's SHA256SUMS.`);
  NodeFS.mkdirSync(cache, { recursive: true });
  const staging = NodeFS.mkdtempSync(`${folder}.staging-`);
  const file = NodePath.join(staging, archive);
  NodeFS.writeFileSync(file, bytes);
  NodeChildProcess.execFileSync("tar", ["-xf", file, "-C", staging, "--strip-components=1"]);
  NodeFS.rmSync(file);
  NodeFS.renameSync(staging, folder);
  return binary;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as NodeNet.AddressInfo;
      probe.close(() => resolve(port));
    });
  });

function writeHome(home: string) {
  const agent = NodePath.join(checkout, "apps/server/scripts/dev-replay-agent.ts");
  const replay = (displayName: string, ...args: ReadonlyArray<string>) => ({
    driver: "acpRegistry",
    displayName,
    config: { source: "local", commandPath: process.execPath, commandArgs: [agent, ...args] },
  });
  // Every real provider is off, so no run can reach an installed agent or a paid model.
  const off = ["codex", "claudeAgent", "cursor", "githubCopilot", "muse", "pi", "opencode"];
  const write = (path: string, value: unknown) => {
    const file = NodePath.join(home, path);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, JSON.stringify(value));
  };
  write("t3/userdata/settings.json", {
    defaultModelSelection: { instanceId: "replay", model: "multi-turn" },
    providerInstances: {
      ...Object.fromEntries(
        [...off, "antigravity"].map((driver) => [driver, { driver, enabled: false }]),
      ),
      replay: replay("Replay"),
      replayTasks: replay("Replay with tasks", "--acp-v2"),
    },
  });
  // The Board is read from the server account's home, which is this folder.
  write(".t3/board.json", { boards: [{ folder: NodePath.join(home, "board") }] });
  for (const { title } of Object.values(WORLD_PROJECTS)) {
    NodeFS.mkdirSync(NodePath.join(home, "workspace", title), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(home, "workspace", title, "README.md"), `# ${title}\n`);
  }
}

async function seed(home: string, origin: string, token: string) {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${origin}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`POST ${path}: ${response.status} ${await response.text()}`);
    return (await response.json()) as Record<string, unknown>;
  };
  const id = () => NodeCrypto.randomUUID();
  for (const { id: projectId, title } of Object.values(WORLD_PROJECTS)) {
    await post("/api/projects/mutate", {
      type: "project.create",
      commandId: id(),
      projectId,
      title,
      workspaceRoot: NodePath.join(home, "workspace", title),
    });
  }
  const { ticket } = await post("/api/auth/websocket-ticket", {});
  const snoozedUntil = new Date(Date.now() + 14 * 3_600_000).toISOString();
  const socket = RpcClient.layerProtocolSocket().pipe(
    Layer.provide(
      Socket.layerWebSocket(
        `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(String(ticket))}`,
      ),
    ),
    Layer.provide(RpcSerialization.layerJson),
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  );
  await Effect.gen(function* () {
    const client = yield* RpcClient.make(WsRpcGroup);
    const send = (command: OrchestrationV2Command) =>
      client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command);
    for (const thread of WORLD_THREADS) {
      const threadId = ThreadId.make(thread.id);
      const turn = TURNS[thread.id];
      const selection = turn ?? { provider: "replay", model: "multi-turn" };
      const from = { createdBy: "user", creationSource: "web" } as const;
      yield* send({
        type: "thread.create",
        ...from,
        commandId: CommandId.make(id()),
        threadId,
        projectId: ProjectId.make(WORLD_PROJECTS[thread.project].id),
        title: thread.title,
        titleRenamed: true,
        modelSelection: {
          instanceId: ProviderInstanceId.make(selection.provider),
          model: selection.model,
        },
        runtimeMode: "approval-required",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      if (turn !== undefined) {
        yield* send({
          type: "message.dispatch",
          ...from,
          commandId: CommandId.make(id()),
          threadId,
          messageId: MessageId.make(id()),
          text: worldTurns(thread)[0]!.user,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
      }
      if (thread.pinned) {
        yield* send({ type: "thread.pin", commandId: CommandId.make(id()), threadId });
      }
      if (thread.state === "settled") {
        yield* send({ type: "thread.settle", commandId: CommandId.make(id()), threadId });
      }
      if (thread.state === "snoozed") {
        yield* send({
          type: "thread.snooze",
          commandId: CommandId.make(id()),
          threadId,
          snoozedUntil,
        });
      }
    }
  }).pipe(Effect.scoped, Effect.provide(socket), Effect.runPromise);
}

const threadText = async (server: RunningServer, id: string) =>
  (await server.get(`/api/orchestration/threads/${id}`)).text();

/** Waits until the recorded turns stand where the check wants them, by the server's own account. */
async function waitForTurns(server: RunningServer) {
  let seen = "";
  const pending = await until("the recorded turns to settle", async () => {
    const response = await server.get("/api/orchestration/shell");
    if (!response.ok) throw new Error(`The shell returned HTTP ${response.status}`);
    const { threads } = (await response.json()) as {
      readonly threads: ReadonlyArray<{
        readonly id: string;
        readonly status: string;
        readonly pendingRuntimeRequest: { readonly kind: string } | null;
        readonly lineage: { readonly parentThreadId: string | null };
      }>;
    };
    const find = (id: string) => threads.find((thread) => thread.id === id);
    seen = Object.keys(TURNS)
      .map((id) => {
        const thread = find(id);
        const children = threads.filter((child) => child.lineage.parentThreadId === id).length;
        return `${id}: ${thread?.status}, waits on ${thread?.pendingRuntimeRequest?.kind ?? "nothing"}, ${children} children`;
      })
      .join("\n");
    const ready =
      find("berth-calendar")?.status === "running" &&
      find("story-hour")?.pendingRuntimeRequest != null &&
      find("crane-schedule")?.pendingRuntimeRequest?.kind === "user_input" &&
      find("overdue-letters")?.status === "completed" &&
      threads.some((thread) => thread.lineage.parentThreadId === "winter-storage");
    return ready ? threads : null;
  }).catch((error: unknown) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${seen}`);
  });
  const children = pending.filter((thread) => thread.lineage.parentThreadId !== null).length;
  console.log(
    `Seeded ${pending.length} threads: one running, one waiting for approval, one with a question, ${children} started by an agent.`,
  );
}

interface Step {
  readonly name: string;
  readonly path: string;
  /** Text that proves the step rendered the seeded data. */
  readonly shows: ReadonlyArray<string>;
}

/** What the check opens, in order, without a reload between them. Edit the texts when a design moves them. */
const steps = (thread: (id: string) => string): ReadonlyArray<Step> => [
  { name: "inbox", path: "/inbox", shows: ["When are the winter storage invoices due?"] },
  {
    name: "ask",
    path: "/inbox?inboxItem=harbour-hub/double-booking",
    shows: ["Longest stay wins"],
  },
  {
    name: "running",
    path: "/inbox?inboxTab=running",
    shows: ["Download ten years of gauge readings"],
  },
  { name: "projects", path: "/inbox?inboxTab=projects", shows: ["Winter storage"] },
  {
    name: "thread-with-children",
    path: thread("winter-storage"),
    shows: ["Winter storage invoices"],
  },
  { name: "approval", path: thread("story-hour"), shows: ["Story hour sign-up"] },
  {
    name: "plain-thread",
    path: thread("overdue-letters"),
    shows: ["The overdue letter sounds like a fine from the police. Make it kinder."],
  },
];

/** Serves the page and its files from `distDir`; everything else on the origin reaches the server. */
async function serveDist(context: BrowserContext, origin: string, problems: string[]) {
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      // Nothing outside this machine is part of the check.
      if (/^https?:$/.test(url.protocol)) return route.abort("blockedbyclient");
      return route.continue();
    }
    if (/^\/(api|ws|oauth|\.well-known|attachments)(\/|$)/.test(url.pathname)) {
      return route.continue();
    }
    const file = NodePath.join(distDir, decodeURIComponent(url.pathname));
    if (
      file.startsWith(distDir) &&
      NodeFS.statSync(file, { throwIfNoEntry: false })?.isFile() === true
    ) {
      return route.fulfill({ path: file });
    }
    if (route.request().resourceType() === "document") {
      return route.fulfill({ path: NodePath.join(distDir, "index.html") });
    }
    // Never the server's own copy of a file: that would hide one missing from the build.
    problems.push(`The build has no ${url.pathname}`);
    return route.fulfill({ status: 404 });
  });
}

function watchPage(page: Page, origin: string, problems: string[]) {
  page.on("pageerror", (error) => problems.push(`Uncaught: ${error.stack ?? error.message}`));
  page.on("crash", () => problems.push("The page crashed."));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const from = message.location().url;
    const blocked =
      from !== "" && !from.startsWith(origin) && message.text().includes("ERR_BLOCKED");
    if (!blocked) problems.push(`Console: ${message.text()} (${from})`);
  });
}

interface RunningServer {
  readonly home: string;
  readonly origin: string;
  readonly environmentId: string;
  /** Runs the official CLI against this server's data folder. */
  readonly cli: (...args: ReadonlyArray<string>) => string | null;
  readonly get: (path: string) => Promise<Response>;
}

async function check(server: RunningServer) {
  const { home, origin, environmentId } = server;
  const problems: string[] = [];
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "light",
    });
    await serveDist(context, origin, problems);
    // Files served by `serveDist` carry no address, so Chromium takes the page for a public site
    // and blocks its socket to this machine.
    await context.grantPermissions(["local-network-access"], { origin });
    const pairing = server.cli("auth", "pairing", "create", "--json");
    if (pairing === null) throw new Error("Could not create a pairing token.");
    const { credential } = JSON.parse(pairing) as { readonly credential: string };
    const signedIn = await context.request.post(`${origin}/api/auth/browser-session`, {
      data: { credential },
    });
    if (!signedIn.ok()) throw new Error(`Signing in returned HTTP ${signedIn.status()}`);
    const forkSettings = {
      spaces: worldSpaces(environmentId, (title) => NodePath.join(home, "workspace", title)),
      defaultSpaceId: "harbour",
      activeSpaceId: "harbour",
    };
    await context.addInitScript(
      ([fork, client]) => {
        if (localStorage.getItem("t3code:fork:settings:v1") !== null) return;
        localStorage.setItem("t3code:fork:settings:v1", fork!);
        localStorage.setItem("t3code:client-settings:v1", client!);
      },
      [
        JSON.stringify(forkSettings),
        JSON.stringify({ onboardingCompletedAt: "2026-01-01T00:00:00.000Z" }),
      ],
    );
    const page = await context.newPage();
    watchPage(page, origin, problems);
    const shoot = async (name: string) => {
      if (shotsDir === null) return;
      NodeFS.mkdirSync(shotsDir, { recursive: true });
      await page.screenshot({ path: NodePath.join(shotsDir, `${name}.png`) });
    };
    const step = async (name: string, run: () => Promise<unknown>) => {
      const startedAt = Date.now();
      try {
        await run();
      } catch (error) {
        problems.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
      await shoot(name);
      console.log(`  ${name} (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
    };
    const visible = (text: string | RegExp) =>
      page.getByText(text).filter({ visible: true }).first().waitFor({ timeout: STEP_TIMEOUT_MS });
    /** Focus's menu, and a long file beside a narrow Focus: scrolled, then with the whole page. */
    const focusSteps = async (look: string) => {
      const report = page.getByRole("button", { name: "Close panel" });
      await step(`focus-menu-${look}`, async () => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`${origin}/inbox?inboxItem=harbour-hub/double-booking`);
        await page.getByRole("button", { name: /show them all/ }).click();
        await page.getByRole("menuitem", { name: /^View all \d+ as list$/ }).waitFor({
          timeout: STEP_TIMEOUT_MS,
        });
      });
      await step(`focus-narrow-file-${look}`, async () => {
        await page.keyboard.press("Escape");
        await page.setViewportSize({ width: 1040, height: 800 });
        await page.getByRole("link", { name: "the full log" }).click();
        await report.waitFor({ timeout: STEP_TIMEOUT_MS });
        const rendered = page.getByRole("button", { name: "Show rendered markdown" });
        await rendered.or(page.getByText("Booking 1 of the log.")).first().waitFor();
        if (await rendered.isVisible()) await rendered.click();
        await visible("Booking 1 of the log.");
        const box = await page.locator("[data-preview-panel-mode]").boundingBox();
        if (box === null) throw new Error("The file's panel is gone.");
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 1_200);
        await page.getByText("Booking 1 of the log.").waitFor({ state: "visible" });
        await until("the file to scroll", async () => {
          const top = await page.getByText("Booking 1 of the log.").boundingBox();
          return top === null || top.y < 0 ? true : null;
        });
      });
      await step(`focus-full-file-${look}`, async () => {
        await page.getByRole("button", { name: /^Maximize panel/ }).click();
        await page.getByRole("button", { name: /^Restore panel size/ }).waitFor();
      });
      await step(`focus-closed-file-${look}`, async () => {
        await page.getByRole("button", { name: /^Restore panel size/ }).click();
        await report.click();
        await report.waitFor({ state: "detached" });
        await page.setViewportSize({ width: 1440, height: 900 });
      });
    };
    const thread = (id: string) => `/${environmentId}/${id}`;
    for (const { name, path, shows } of steps(thread)) {
      await step(name, async () => {
        await page.goto(`${origin}${path}`);
        for (const text of shows) {
          await page
            .getByText(text)
            .filter({ visible: true })
            .first()
            .waitFor({ timeout: STEP_TIMEOUT_MS });
        }
      });
      // Every later step needs a connected app too, and would only wait out its own timeout.
      if (name === "inbox" && problems.length > 0) return problems;
    }
    await focusSteps("light");
    await step("answer-an-ask", async () => {
      await page.goto(`${origin}/inbox?inboxItem=harbour-hub/storage-due-date`);
      await page.getByRole("button", { name: /End of the month/ }).waitFor({
        timeout: STEP_TIMEOUT_MS,
      });
      await page.keyboard.press("2");
      await page
        .getByRole("heading", { name: "When are the winter storage invoices due?" })
        .waitFor({ state: "detached", timeout: STEP_TIMEOUT_MS });
      await until("the server to take the answer", async () => {
        const threads = await Promise.all(
          ["harbour-desk", "winter-storage"].map((id) => threadText(server, id)),
        );
        return threads.some((text) => text.includes("Board storage-due-date")) ? true : null;
      });
    });
    await page.goto(`${origin}${thread("overdue-letters")}`);
    await step("send-a-message", async () => {
      await page.getByRole("textbox", { name: /^Message/ }).click();
      await page.keyboard.insertText("One more thing: sign it from the whole library.");
      await page.keyboard.press("Enter");
      await until("the server to take the message", async () =>
        (await threadText(server, "overdue-letters")).includes("sign it from the whole library")
          ? true
          : null,
      );
    });
    await step("dark", async () => {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.locator("html.dark").waitFor({ timeout: STEP_TIMEOUT_MS });
    });
    await focusSteps("dark");
  } finally {
    await browser.close();
  }
  return problems;
}

async function main() {
  if (!NodeFS.existsSync(NodePath.join(distDir, "index.html"))) {
    throw new Error(`No web build at ${distDir}. Run the web build first.`);
  }
  const binary = await officialServer();
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-built-app-"));
  let child: NodeChildProcess.ChildProcess | null = null;
  const signal = (name: NodeJS.Signals | 0) => {
    try {
      // The server's own process group, so its provider processes go with it.
      return child?.pid === undefined ? false : process.kill(-child.pid, name);
    } catch {
      return false;
    }
  };
  const stop = async () => {
    signal("SIGTERM");
    for (let waited = 0; signal(0) && waited < 15_000; waited += 100) await sleep(100);
    signal("SIGKILL");
    NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  };
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(name, () => void stop().finally(() => process.exit(1)));
  }
  try {
    writeHome(home);
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const data = NodePath.join(home, "t3");
    // Nothing of this machine's T3 reaches the server: HOME is the temporary folder too.
    const env = {
      PATH: process.env.PATH,
      HOME: home,
      LANG: "C.UTF-8",
      DO_NOT_TRACK: "1",
      T3CODE_TELEMETRY_HOST: "http://127.0.0.1:9",
      T3CODE_ENVIRONMENT_LABEL: "Synthetic",
    };
    const logPath = NodePath.join(home, "server.log");
    const log = NodeFS.openSync(logPath, "w");
    child = NodeChildProcess.spawn(
      binary,
      [
        "serve",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--base-dir",
        data,
        NodePath.join(home, "workspace"),
      ],
      { env, detached: true, stdio: ["ignore", log, log] },
    );
    NodeFS.closeSync(log);
    const descriptor = await until("the server to start", async () => {
      if (child?.exitCode != null) {
        throw new Error(
          `The server stopped:\n${NodeFS.readFileSync(logPath, "utf8").slice(-2000)}`,
        );
      }
      const response = await fetch(`${origin}/.well-known/t3/environment`).catch(() => null);
      return response?.ok
        ? ((await response.json()) as {
            readonly environmentId: string;
            readonly serverVersion: string;
          })
        : null;
    });
    if (descriptor.serverVersion !== SERVER_VERSION) {
      throw new Error(`Expected server ${SERVER_VERSION}, got ${descriptor.serverVersion}.`);
    }
    const cli = (...args: ReadonlyArray<string>) => {
      const result = NodeChildProcess.spawnSync(binary, [...args, "--base-dir", data], {
        env,
        encoding: "utf8",
      });
      return result.status === 0 ? result.stdout.trim() : null;
    };
    const token = await until("an access token", async () =>
      cli("auth", "session", "issue", "--token-only"),
    );
    const server: RunningServer = {
      home,
      origin,
      environmentId: descriptor.environmentId,
      cli,
      get: (path) =>
        fetch(`${origin}${path}`, {
          headers: {
            authorization: `Bearer ${token}`,
            [ORCHESTRATION_PROTOCOL_HEADER]: String(ORCHESTRATION_PROTOCOL_VERSION),
          },
        }),
    };
    const open = NodePath.join(home, "board/open");
    NodeFS.mkdirSync(open, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(open, "log.md"),
      `# Bookings\n\n${Array.from({ length: 150 }, (_, at) => `Booking ${at + 1} of the log.`).join("\n\n")}\n`,
    );
    const board = worldBoard(descriptor.environmentId, Date.now());
    NodeFS.writeFileSync(
      NodePath.join(home, "board/data.json"),
      JSON.stringify({
        ...board,
        desks: board.desks.map((desk) => ({
          ...desk,
          items: desk.items.map((item) =>
            item.id === "double-booking"
              ? {
                  ...item,
                  path: NodePath.join(open, "double-booking.md"),
                  summary: `${item.summary} It is all in [the full log](log.md).`,
                }
              : item,
          ),
        })),
      }),
    );
    console.log(`Official T3 ${descriptor.serverVersion} is up on ${origin}, seeding it.`);
    await seed(home, origin, token);
    await waitForTurns(server);
    console.log(`Opening ${distDir}`);
    const problems = await check(server);
    if (problems.length > 0) {
      console.error(`\n${problems.length} problem(s) in the built app:`);
      for (const problem of problems) console.error(`- ${problem}`);
      process.exitCode = 1;
      return;
    }
    console.log("The built app ran every step with 0 uncaught errors and 0 console errors.");
  } finally {
    await stop();
  }
}

await main();

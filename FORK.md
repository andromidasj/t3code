# andromidasj/t3code

A personal fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code) that carries a few small
client-side patches on top of each **stable** upstream release. Only the macOS desktop app is built
from it; servers stay on official releases.

## Set up a Mac

Apple Silicon only. Works whether or not the official app is installed; it replaces it in place and
keeps your sign-in, settings and threads.

1. Install the updater (once per Mac), then open a new Terminal window:

   ```bash
   mkdir -p ~/.local/bin && curl -fsSL https://raw.githubusercontent.com/andromidasj/t3code/josh/patches/fork/t3-fork-update -o ~/.local/bin/t3-fork-update && chmod +x ~/.local/bin/t3-fork-update && { grep -q '.local/bin' ~/.zshrc 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc; }
   ```

2. Set up local code signing (once per Mac) so macOS keeps a stable identity across updates and
   stops prompting for the `"t3code Safe Storage"` keychain password on every update:

   ```bash
   t3-fork-update --setup-signing
   ```

   Approve the one-time macOS Touch ID / password prompt to trust the self-signed
   `T3 Code Fork Local Signing` certificate in your login keychain.

3. Run `t3-fork-update`. It asks before quitting T3 Code, installs and locally signs the latest fork
   release, and reopens it.
4. Click **Always Allow** on the `"t3code Safe Storage"` keychain prompt one final time (after the
   first locally signed install, future updates reuse the same signing identity and won't re-prompt).
   Re-grant microphone or screen-recording access once if T3 Code asks. Sign in to T3 Connect with
   the browser option; passkeys need T3's own signed build.
5. Per-Mac settings the fork adds:
   - Settings → Keybindings: bind `chat.citeSelection` (e.g. ⌘L).
   - Settings → Appearance → Thread details: untick "Open in new threads".
   - Settings → Labs → Customizations: whether the Board's row sits at the top of the sidebar
     (Pull requests, Issues and Usage stay in upstream's footer; hide them per device under
     Settings → General → Navigation entries), where this Mac's bot board lives (saved on this
     Mac only) and whether the app opens on the Board. The bot board is bot-desk `board.py`'s
     output: its web address (e.g. `https://host:8447/`) or its folder on this Mac (e.g.
     `~/dev/bot/.board`). The desktop app reads `data.json` there, or the data `index.html` embeds.
     "Collapse routine bot updates" (on by default) folds routine agent-to-agent turns (replies
     starting with 🤖 or `FYI:`, or short "nothing new" acks) and non-`Always` scheduled check-ins
     into one "Bot activity" strip; running, failed, waiting, 👉/⚠️, `?`, embedded Markdown image,
     visual and substantive agent handoff turns stay open at any position.
     "Nest background threads" (on by default) puts bots' background lanes you never wrote in
     (delegated, forked, workflow or worktree threads and `· scheduled jobs` threads; no 👉
     title) under the thread they came from, found through `delegatedFrom` and
     `lineage.parentThreadId`. A lane nests under the nearest parent the sidebar shows, as a row
     or a grid tile. Running, waiting and failed lanes list on a connector line under the parent
     row (a lane whose turn ended but that waits on an awaited command or a subagent counts as
     running, here and in every running count); finished lanes fold into one "N finished" toggle
     under them, newest first. Children show by default. A toggle in the parent row's "Running
     subagents" item (Settings → Appearance, sidebar thread rows; by default on the bottom line,
     left of the model icons; on the title line of slim and folder rows), shown there in place
     of upstream's running-subagents badge (amber shield for an approval, indigo question for
     input or a plan, red for a failure, a spinner while one runs, else a check; plus the count),
     collapses them; a layout that hides that item hides the toggle too; collapsed parents and open finished toggles are kept on this Mac. A grid
     tile gets a corner badge that opens its lanes in one drawer under the grid (× or the badge
     closes it). Opening a nested lane opens its parent for it unless you closed it there.
     A plain click on a nested lane (or Enter on it), its hover panel button or its menu's "Open
     in side panel" opens the lane as a tab in the open thread's right panel (beside its parent,
     which then opens, when no thread is open or the lane itself is); ⌘-click (Ctrl-click off
     macOS, also ⌘/Ctrl+Enter) or a middle click opens it full screen instead. The panel button
     stays lit while the lane is a tab there and always opens the panel. Those tabs, and a
     thread's delegated-lane rows, cards and thread links, also open threads of another
     environment this client is connected to (a `dev` lane beside a `bots` coordinator) as live,
     writable tabs named with that machine's label; a plain click on a chat link to such a thread
     opens it beside the thread too, and ⌘/Ctrl or a middle click full screen (links to this
     machine's threads open as before). Settings → Labs → Customizations → "Open lanes and other
     machines' threads in the side panel" (on by default) turns the plain click back to full
     screen for both, with ⌘/Ctrl, middle click and the panel button opening the side panel.
     Such a tab keeps the lane's own right panel, since the coordinator's file, diff and terminal
     tabs are another machine's: its tool diffs, file links and its own lanes open there, with
     the lane full screen, and its shell-command buttons are hidden. Threads on environments this
     client is not connected to still open read-only, and connecting from that tab turns it into
     the live one in place.
     When the parent itself is hidden (settled, snoozed, out of the Space or project scope, or
     archived) and one of its lanes is running, waiting on you or failed, it shows as a dimmed
     row in the active list, ranked by its lanes' newest activity, holding them; a snoozed
     parent comes back this way only for a lane waiting on you or failed. A click opens the
     parent, its check settles the lanes the same way settling the parent would, and the row
     goes once no such lane is left. Otherwise its lanes stay under the parent's own row wherever
     it is (its Snoozed or Settled shelf, its own Space; search finds them) and come back with
     it. A lane with no known parent
     is an ordinary row. Settled and snoozed lanes stay on their shelves. Settling a thread
     settles its background lanes at any depth, from every place the app settles (the Settle
     button, settle-and-advance, the thread menu, drag to Settled, the keyboard shortcut); one
     Undo restores them all. Settling never stops a lane: one still running keeps running,
     nested under the parent's dimmed row, and settles once its run completes cleanly, taking
     its own cleanly finished lanes with it; a toast says how many will. If it ends up waiting on you
     or its run fails or is stopped, it stays open (one waiting on you shows in Action needed).
     Writing in it, pinning, snoozing or moving it, unsettling the parent, or the settle's Undo
     cancels that. The app does this, not the server, so it happens only while T3 Code is open
     on this Mac: the pending settles are kept on this Mac, and lanes that finished while it was
     closed settle when it next opens. Lanes waiting on you stay open, and a toast says how
     many. A lane you pinned (including to a Space's grid), snoozed, wrote in or moved to the main sidebar stays put, and so do its lanes. Settling over MCP
     (`t3_thread_organize`) settles only that thread. Tasks
     delegated from a listed thread, which upstream shows only inside it, nest the same way:
     those from a linked environment's thread (`delegatedFrom`) and `delegate_task` tasks
     (subagent lineage not created by the provider). A provider's own subagents, side chats and
     workflow steps stay inside their parent. A lane an agent launched on the same environment
     (`t3_thread_launch`, which names its launcher only as the sender of its first message)
     nests under that launcher, walking up past a launcher the sidebar does not show; the
     sidebar reads each such lane's first message once per app session, two at a time, and
     until then the lane is an ordinary row. A thread a bot opened on its own, such as a
     digest, stays in the list.
     "Action needed", above the list (under the Space's grid), lists background lanes waiting
     on you that the sidebar does not show right now: under a collapsed parent, in a closed
     tile drawer or in another Space. Approvals come first, then questions and plans,
     newest first; each row names its parent, its Space when it is elsewhere, and how long ago
     it changed. A click switches to that Space (to the parent's, without reopening the Space's
     last thread), opens the parent row or tile drawer, and opens the lane. It
     takes no room while nothing waits. While any thread is
     running on any connected machine, a small pill with a spinner and the count appears in the
     footer beside Settings and Usage; click it for the running threads grouped by machine
     (bots' background lanes tagged `bg`), and click a row to open that thread. It hides when
     nothing runs. Right-click a thread in the list: "Nest
     under parent" or "Move to main sidebar" overrides that rule for the one thread (kept on
     this Mac). Shift-,
     ⌘- or Ctrl-click in the sidebar's project menu picks several projects; with projects
     picked, "Save view" keeps that set as a chip; rename or delete views here. A project scope
     (menu, view or Space) also lists threads delegated, spawned or launched from its threads,
     across environments (`delegatedFrom`, `lineage.parentThreadId`, the launch message's sender),
     while "Nest background threads" or Spaces is on.
     "Arc-style Spaces sidebar" (on by default) shows one Space at a time: its own projects
     (each project is in exactly one; new and unassigned ones land in the default Space),
     the threads delegated from them, and a grid of threads you pinned there (right-click a
     thread: Pin to top grid). Switch with the strip above Settings (shown once there are two
     Spaces; amber dot: something waits on you there; blue: unread), a two-finger sideways
     swipe, or Ctrl+1 to Ctrl+9. Switching opens the thread last open in that Space (kept on this
     Mac) while it is still live and still in it, else keeps the open chat; opening a thread from
     elsewhere shows its Space and becomes that Space's last thread. The ••• next to the Space's
     name edits its name, icon, tint and projects and has New Space (so do the strip's + and
     Settings, Labs, Customizations).
     ⌘1–9 jump to the grid's tiles first (holding ⌘ numbers them), then on down
     the list. While on, it replaces the project menu and saved views.
     Spaces are saved on this Mac only.
     "Show projects & bots in @ mentions" (on by default) lists projects (one per sidebar group,
     across environments, not archived) under "Projects & bots" at the top of the composer's `@`
     menu, the shown Space's and pinned ones first; picking one types plain `@Name `, which the
     composer shows as one chip with the project's icon and full name (`@Eagle Eye` included).
     While on, upstream's folder links for this machine's projects stay out of that menu, so each
     project is listed once; they come back when it is off.
     "Hide workspace files from @ mentions" (on by default) leaves files and folders out of
     that menu and skips their search; threads, machines and models stay.
     "Disable swipe-to-navigate back/forward" (on by default) stops two-finger sideways swipes
     from going back or forward and showing the arrow; the shortcuts and header arrows still
     work, and swipes still switch Spaces.
     "Right panel size keys" set the open right panel (thread, Board, pull requests, issues) to
     2/3, 1/2 or 1/3 of the space beside the sidebar: ⌘⌃⌥⇧4, 5 and 6 by default, numpad digits
     too. Click one to record another key; Backspace clears it. They do nothing while the panel
     is maximized, and the panel's own limits still apply (the chat keeps 360px).
   - Board: the header's View and Group menus pick what shows. Needs me counts live threads
     waiting on you plus ready bot-desk items, the same number as the sidebar's Board button and
     the bot chips until a domain or label is picked (the sidebar keeps the whole board's count);
     items not ready yet and later ones fold below it. Group (kept on this Mac)
     sorts ready items by priority, type, bot, domain or not at all. A desk that tags its items
     with `domains` and `labels` adds domain chips (with each one's ready count) and label chips
     above Needs me, on the page and in the Board tab: picks in a row add up, the two rows
     narrow each other, All clears a row, and the picks are kept on this Mac. They filter the
     desk's items, not live threads. Untagged desks show neither row nor the Domain grouping.
     On a thread, the sidebar's Board button and ⌥⇧⌘B open or close a Board tab beside the chat
     instead (also in the right panel's + menu); elsewhere they open the Board page. The tab shows
     the thread's bot's items (a lane delegated from a bot counts as that bot's) with a
     `<bot> | All` switch, or every bot with a Bot picker; its View menu picks Needs me, All,
     Today or Jobs, and ⤢ opens the full Board. Click an item for its details in the tab
     (← Board goes back, pull request links open as tabs beside it); another bot's item has
     Open in <bot>, which opens that bot's thread with the item's details beside it.
     An item's details open with its summary; its History, Background and For … sections sit
     folded below the rest. Under the summary, one button per answer (the bot's recommended one
     filled; a `do` item with none gets Done, Snooze and Can't) and a one-line reply each post
     `Board <id>: <answer>` through the normal send, queued behind a running turn rather than
     steering it. Sending closes the item and puts focus back on its row in the list (the
     Board's panel closes; a thread's Board tab goes back to its list). Answers go to the item's
     `thread`, else the desk's main thread (board.json's `thread`, then the thread Open in <bot>
     finds), else a new thread titled with the ask in the Drommy project on `bots`. Change,
     beside "Answers go to", sends one item's answers elsewhere on this Mac (the desk's main
     thread, a new thread in its project, any pinned thread, one of the 12 latest threads or a
     pasted thread link) until the bot moves the item. The list is read when the menu opens and
     holds still while it's open. A button's text is the answer, sent word for word. An item
     takes one answer and then sits under In progress, out of every count, until the bot checks it again: a bot that
     sets `status: working` keeps it there, one that clears it hands it back. Answers kept on
     this Mac stop counting after 2 hours with no check. Tab and Enter work the buttons; Enter
     sends the reply, Escape leaves it for J/K.
     An open item shows "3 of 12" with previous/next buttons, in the list's order and filter,
     in views that list items (Needs me, All); they stop at either end. Keys, on the Board
     page and in the tab while focus is on the Board (never in a field): J/K or ↓/↑ move down
     the list, Enter opens, ⌘Enter opens the thread (an item's bot thread) full screen, Esc
     closes the item. While an item is open, J/K go to the next/previous item. The keyboard
     icon in the header lists them.
   - Settings → Scheduled tasks: each task's Delivery (Silent, Updates only, Always) is stored as a
     trailing `[t3-delivery: <mode>]` line on its prompt, which the agent reads and the app hides.
     Silent and Updates only skip the "Thread completed" notice for that task's runs on this Mac;
     failures, approvals and questions still notify. Unmarked tasks notify as before.
     The Board's Jobs view, and the Scheduled jobs strip at the bottom of All (open while a job
     fails), list every connected environment's tasks, failed first, with Delivery, Run now and
     Edit; the bot filter narrows them to that desk's projects.
   - Thread details limits for CLIProxyAPI threads (official since 0.1.12) come from Settings →
     Usage Providers; the hub's URL there must use the same host and port as the provider's base
     URL, or the pane says "Unavailable".

To update later, run `t3-fork-update` again. Options: `-y` skips the quit question, `--force`
reinstalls the current release, `--setup-signing` creates and trusts the local code-signing
certificate (once per Mac), and `--resign` re-signs the currently installed app without downloading.

## Rules

- `josh/patches` is rebased onto each new stable tag (`vX.Y.Z`); one commit per patch.
- When upstream ships an equivalent change, the patch is dropped in favour of the official one.
- Patches stay small and client-only. Anything needing server or protocol changes is not carried.
- Larger fork-only features live in `apps/web/src/fork/` and `apps/desktop/src/fork/`; upstream
  files get only short glue edits, so a rebase conflicts in a few lines at most.
- Builds: push tag `fork-<version>-<n>` (e.g. `fork-0.1.9-1`); `.github/workflows/fork-desktop-mac.yml`
  attaches an unsigned Apple Silicon DMG to a release. The app has no update feed.
- Install or update on the Mac: `fork/t3-fork-update` (quits T3 Code, installs the latest fork release,
  clears quarantine, signs locally with `T3 Code Fork Local Signing` if set up, reopens). The app
  can't self-update: macOS updates need an Apple-signed build.

## Nightly branch

`josh/nightly` is a one-time hop: the same patches rebased onto upstream nightly
`v0.1.16-nightly.20261211.6042`, the first base with **View → Use Custom Frontend…** (upstream's
`docs/user/custom-frontends.md`), which stable `v0.1.15` lacks. It lets the Mac app load a live
`vp run dev:web --share` server from this branch while a custom page is designed.

- Tags: `nightly-fork-<nightly version without v>-<n>`, e.g.
  `nightly-fork-0.1.16-nightly.20261211.6042-1`. Not `fork-*`, which the daily sync parses. The
  workflow stamps the nightly version and publishes a prerelease, so `releases/latest` stays on
  the stable fork build.
- Install: `t3-fork-update --tag <tag>` (the copy on this branch adds `--tag`). A plain
  `t3-fork-update` goes back to the latest stable fork build.
- Builds keep the name "T3 Code (Beta)" (upstream names nightlies "T3 Code (Nightly)"), so they
  replace the installed app and keep its keychain sign-in. Only the icon marks them as nightly.
- No patch dropped: the nightly ships none of their features. Upstream moved the project menu into
  `SidebarProjectScopeMenu`, so the multi-select glue lives there.
- When stable `v0.1.16` ships, the daily sync rebases `josh/patches` onto it as usual and this
  branch is retired; it is never merged into `josh/patches` or synced again.

## Patches

Base: `v0.1.15`. No patch dropped on this rebase: v0.1.15 ships none of their features (it still
turns off macOS cursor auto-hide, PRs #34656, #25598 and #34437 stay closed, and it adds no
background-thread nesting, routine-turn folding, per-task scheduled notifications or cross-environment
PR link lookup). `chat.citeSelection` now presses the Cite button in upstream's new selection
toolbar (Cite, Ask in side chat, Read from here).

| Patch                                                       | Upstream                   | Drop when                               |
| ----------------------------------------------------------- | -------------------------- | --------------------------------------- |
| Restore macOS cursor auto-hide while typing                 | reverts part of c2d44a312c | upstream hides the cursor while typing  |
| Bindable `chat.citeSelection` command                       | PR #34656                  | that PR or an equivalent merges         |
| "Open in new threads" setting for Thread details            | PR #25598                  | that PR or an equivalent merges         |
| ⌘⌥←/→ switch to the next/previous right panel tab           | PR #34437                  | that PR or an equivalent merges         |
| ⌘⌥1–9 jump to a right panel tab (9 = last)                  | none (fork-only)           | upstream ships tab jump shortcuts       |
| PR links open via any environment with the repo             | none (fork-only)           | upstream resolves links across envs     |
| Board view (`/board`, ⌥⇧⌘B) and per-Mac settings            | none (fork-only)           | upstream ships a cross-thread board     |
| Board shows bot-desk items, Today and details               | none (fork-only)           | the Board patch is dropped              |
| Board right panel, sidebar Board row, "Open in" desk        | none (fork-only)           | the Board patch is dropped              |
| Collapse routine bot updates in threads                     | none (fork-only)           | upstream folds agent-to-agent turns     |
| Scheduled task delivery modes                               | none (fork-only)           | upstream ships per-task notify modes    |
| Background threads nest under their parent                  | none (fork-only)           | upstream separates bot threads          |
| Scheduled jobs health on the Board (Jobs)                   | none (fork-only)           | the Board patch is dropped              |
| Project scope follows delegated threads                     | none (fork-only)           | upstream scopes lanes with their parent |
| Arc-style Spaces sidebar with pinned thread grids           | none (fork-only)           | upstream ships sidebar spaces           |
| Spaces swipe-back, strip pill and slide polish              | none (fork-only)           | the Spaces patch is dropped             |
| Keep bot turns with questions or new handoffs open          | none (fork-only)           | the folding patch is dropped            |
| Projects & bots in `@` mentions; hide files                 | none (fork-only)           | upstream mentions projects with `@`     |
| Keep sidebar background native under Spaces                 | none (fork-only)           | the Spaces patch is dropped             |
| `@` project mentions as one chip with their icon            | none (fork-only)           | the `@` mentions patch is dropped       |
| Setting to turn off swipe back/forward                      | none (fork-only)           | upstream makes the swipe optional       |
| Only bot lanes nest under a parent                          | none (fork-only)           | the sidebar filter patch is dropped     |
| Per-thread nest-under-parent placement override             | none (fork-only)           | the sidebar filter patch is dropped     |
| ⌘1–9 start with the Space's Pinned Grid tiles               | none (fork-only)           | the Spaces patch is dropped             |
| Hide the Space strip with one Space; New Space in •••       | none (fork-only)           | the Spaces patch is dropped             |
| Running threads pill in the footer, by machine              | none (fork-only)           | upstream shows running threads          |
| Native in-app image preview from Board items                | none (fork-only)           | the Board patch is dropped              |
| Only fold explicitly routine bot turns & keep images        | none (fork-only)           | the folding patch is dropped            |
| Board tab beside a thread (sidebar, ⌥⇧⌘B, + menu)           | none (fork-only)           | the Board patch is dropped              |
| Settling a parent settles its background lanes              | none (fork-only)           | the sidebar filter patch is dropped     |
| Running lanes settle when done (app must be open)           | none (fork-only)           | the sidebar filter patch is dropped     |
| Action needed strip for hidden waiting bot lanes            | none (fork-only)           | the sidebar filter patch is dropped     |
| Same-env launched lanes nest under their launcher           | none (fork-only)           | the sidebar filter patch is dropped     |
| Board times in one column; item prev/next and keys          | none (fork-only)           | the Board patch is dropped              |
| Nested-lane toggle in the row's Running subagents slot      | follows PR #42576          | the nesting patch is dropped            |
| Only the Board atop the sidebar; PRs and Issues upstream's  | follows PR #45136          | the Board patch is dropped              |
| `@` menu lists this machine's projects once                 | follows PR #44864          | the `@` mentions patch is dropped       |
| Click opens other envs' threads & nested lanes in panel     | none (fork-only)           | upstream shows other envs in the panel  |
| Require `~~` for strikethrough (disable single-`~` `<del>`) | none (fork-only)           | upstream sets `singleTilde: false`      |
| Board item summary and folded History/Background sections   | none (fork-only)           | the Board patch is dropped              |
| Board answer buttons and reply, sent to the item's thread   | none (fork-only)           | the Board patch is dropped              |
| Keys that size the right panel to 2/3, 1/2 or 1/3           | none (fork-only)           | upstream ships panel size shortcuts     |
| Board answer routing menu and In progress fold              | none (fork-only)           | the Board patch is dropped              |

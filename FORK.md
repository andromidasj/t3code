# andromidasj/t3code

A personal fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code) that carries a few small
client-side patches on top of each **stable** upstream release. Servers stay on official releases.

## Try the frontend in the official desktop

1. Match the version in About to `frontend-X.Y.Z-N`. The `frontend-*` tag builds a prerelease
   archive and checksum, never the latest desktop release. To build from a prepared checkout,
   run `bash fork/build-frontend frontend-0.1.18-1` with `vp` on PATH and no backend overrides.
2. After testing, deliver the archive to the Mac. Run `fork/t3-frontend-deploy frontend-X.Y.Z-N.tar.gz "$EXPECTED_SHA256"`
   with the digest from the trusted builder, not from an untrusted download. Pass `--app` with the
   official app bundle path if it isn't in the default location. Use a new revision for each change.
3. **Once**, choose **View → Use Custom Frontend…** and trust the printed `Current` directory.
   For later deliveries run the same deploy command with the new archive and digest. Save drafts
   first: the desktop watches `Current` and reloads after the swap. Don't point it at a symlink
   or a versioned folder. The previous build goes to `History` for manual rollback. To resume
   updates after a rollback, reselect `Current`. If the desktop version changes, use **View →
   Restore Bundled Frontend** until a matching build is ready.
   **One command on any Mac:** releases from this repo's `frontend-*` workflow are the trusted builds.
   Install the two helpers once:

```bash
mkdir -p ~/.local/bin && for f in t3-frontend-update t3-frontend-deploy; do
  curl -fsSL "https://raw.githubusercontent.com/andromidasj/t3code/josh/patches/fork/$f" -o ~/.local/bin/$f
  chmod +x ~/.local/bin/$f
done
```

Then `t3-frontend-update` reads the installed desktop version, picks the newest matching
`frontend-X.Y.Z-N` release, checks the download against the release checksum and runs
`t3-frontend-deploy`. It does nothing when `Current` is already that revision; `--check` only
reports. To ship a change, commit it, then push a new tag, such as
`git tag frontend-0.1.18-N && git push fork frontend-0.1.18-N`.

To follow desktop updates automatically, install the launch agent once (it also refreshes
both helpers; `--remove` uninstalls it):

```bash
curl -fsSL "https://raw.githubusercontent.com/andromidasj/t3code/josh/patches/fork/t3-frontend-agent" | sh
```

At login and every 15 minutes it runs `t3-frontend-update --if-mismatched`, which does
nothing unless the official desktop has updated past the version `Current` was built for.
Then it installs the matching release as soon as one exists, so same-version revisions never
reload a window in use. The Drommy fork sync builds `frontend-X.Y.Z-1` within hours of each
upstream stable. Log: `~/Library/Logs/t3-frontend-update.log`.

To try a branch before it has a release, run `fork/publish-frontend <name>` on the Mac. It builds
this checkout and swaps the build into `~/.local/share/t3-frontends/<name>` in one rename
(`--root` or `T3_FRONTENDS_DIR` moves it), then prints the folder's full path. Paste that path
once into **View → Use Custom Frontend…**, which rejects `~`; later publishes reload it in place.
Reselect `Current` to go back. The launch agent keeps updating `Current` meanwhile.

4. In **Settings → Labs → Customizations → Board data source**, choose a project and enter
   a folder or `data.json` on its machine. Project-relative paths work too. Alternatively, select
   **Environment folder**, choose the machine, enter the absolute folder and click **Connect**.
   This reads through T3 without custom desktop IPC or cross-origin HTTP. The Board web address
   remains optional for Web view. A truncated refresh leaves the last complete snapshot visible.

Before switching permanently, test Board updates and replies, Spaces, grouping and undo, remote
panel edits and preview shortcuts. Stock 0.1.18 does not forward the fork's panel tab shortcuts
from a focused embedded preview. On macOS the custom frontend hides the pointer during text edits
until pointer activity or focus loss. Native controls and embedded previews keep their own cursors.
Check the source checkout for
uncommitted and untracked frontend changes before assuming the archive includes a local preview.

Use one app at a time in your normal macOS login. Record any custom frontend URL or folder,
let local agents finish, quit the app and back up the app, profile and server state. Be ready
to re-pair saved connections if the signing identity changes. Keep the old app until verified.
Restore Bundled Frontend clears the saved choice; reselect the recorded source to recover a
previous custom UI. A separate login is optional for isolation; changing the server home alone
does not isolate the Electron profile.

## Set up the fallback Mac app

Apple Silicon only. The updater replaces the app in place; do not use it to test the frontend.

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
   - Settings → Keybindings: bind `chat.citeSelection` (e.g. ⌘L; official since 0.1.16, unbound by
     default).
   - Settings → Appearance → Thread details: untick "Open in new threads".
   - Settings → Labs → Customizations: whether the Board's row sits at the top of the sidebar
     (Pull requests, Issues and Usage stay in upstream's footer; hide them per device under
     Settings → General → Navigation entries), where this Mac's bot board lives (saved on this
     Mac only) and whether the app opens on Home or the Board (with Spaces on, neither: each Space's
     Inbox stands in for both; see Inbox below). The bot board is bot-desk `board.py`'s
     output: choose a project as above, or use a web address or a folder on this Mac with
     the fallback app. The latter also supports data embedded in `index.html`.
     "Collapse routine bot updates" (on by default) folds routine agent-to-agent turns (replies
     starting with 🤖 or `FYI:`, or short "nothing new" acks) and non-`Always` scheduled check-ins
     into one "Bot activity" strip; running, failed, waiting, 👉/⚠️, `?`, embedded Markdown image,
     visual and substantive agent handoff turns stay open at any position.
     "Nest background threads" (on by default) puts bots' background lanes you never wrote in
     (delegated, forked, workflow or worktree threads and `· scheduled jobs` threads; no 👉
     title) under the thread they came from, found through `delegatedFrom` and
     `lineage.parentThreadId`. A lane nests under the nearest parent the sidebar shows.
     Running, waiting and failed lanes list on a connector line under the parent
     row (a lane whose turn ended but that waits on an awaited command or a subagent counts as
     running, here and in every running count); finished lanes fold into one "N finished" toggle
     under them, newest first. Children show by default. A toggle in the parent row's "Running
     subagents" item (Settings → Appearance, sidebar thread rows; by default on the bottom line,
     left of the model icons; on the title line of slim and folder rows), shown there in place
     of upstream's running-subagents badge (amber shield for an approval, indigo question for
     input or a plan, red for a failure, a spinner while one runs, else a check; plus the count),
     collapses them; a layout that hides that item hides the toggle too; collapsed parents and open finished toggles are kept on this Mac.
     Opening a nested lane opens its parent for it unless you closed it there.
     A plain click on a nested lane (or Enter on it), its hover panel button or its menu's "Open
     in side panel" opens the lane as a tab in the open thread's right panel (beside its parent,
     which then opens, when no thread is open or the lane itself is); ⌘-click (Ctrl-click off
     macOS, also ⌘/Ctrl+Enter) or a middle click opens it full screen instead. The panel button
     stays lit while the lane is a tab there and always opens the panel. Those tabs, and a
     thread's delegated-lane rows, cards and thread links, also open threads of another
     environment this client is connected to (a `dev` lane beside a `bots` coordinator) as live,
     writable tabs named with that machine's label; a plain click on a chat link to such a thread
     opens it beside the thread too, and ⌘/Ctrl or a middle click full screen (links to this
     machine's threads open as before). Settings → Labs → Customizations → "Open
     background and other machines' threads in the side panel" (on by default) turns the plain click back to full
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
     its own cleanly finished lanes with it; a toast says how many will. If it ends up waiting on you,
     with an open ask in its messages too where threads are the inbox, or its run fails or is stopped, it stays open (one waiting on you shows in Action needed).
     Writing in it, pinning, snoozing or moving it, unsettling the parent, or the settle's Undo
     cancels that. The app does this, not the server, so it happens only while T3 Code is open
     on this Mac: the pending settles are kept on this Mac, and lanes that finished while it was
     closed settle when it next opens. Lanes waiting on you stay open, and a toast says how
     many. A lane you pinned, snoozed, wrote in or moved to the main sidebar stays put, and so do its lanes. Settling over MCP
     (`t3_thread_organize`) settles only that thread. Tasks
     delegated from a listed thread, which upstream shows only inside it, nest the same way:
     those from a linked environment's thread (`delegatedFrom`) and `delegate_task` tasks
     (subagent lineage not created by the provider). A provider's own subagents, side chats and
     workflow steps stay inside their parent. A lane an agent launched on the same environment
     (`t3_thread_launch` or `create_threads`, which name its launcher only as the sender of its
     first message)
     nests under that launcher, walking up past a launcher the sidebar does not show; the
     sidebar reads each such lane's first message once per app session, two at a time, and
     until then the lane is an ordinary row. A thread a bot opened on its own, such as a
     digest, stays in the list.
     "Action needed", above the list, lists background lanes waiting
     on you that the sidebar does not show right now: under a collapsed parent
     or in another Space. Approvals come first, then questions and plans,
     newest first; each row names its parent, its Space when it is elsewhere, and how long ago
     it changed. A click switches to that Space (to the parent's, without reopening the Space's
     last thread), opens the parent row, and opens the lane. It
     takes no room while nothing waits. While any thread is
     running on any connected machine, a small pill with a spinner and the count appears at
     the right end of the sidebar's title row (in a narrow desktop window's sidebar "T3 Code" makes
     room for it; the back and forward arrows stay); click it for the running threads grouped by machine
     (bots' background lanes tagged Background), and click a row to open that thread. It hides when
     nothing runs. Right-click a thread in the list: "Nest
     under parent" or "Move to main sidebar" overrides that rule for the one thread (kept on
     this Mac). In Inbox mode (below) nothing nests: bots' threads list in its Running instead,
     and the strip lists only other Spaces' threads. Shift-,
     ⌘- or Ctrl-click in the sidebar's project menu picks several projects; with projects
     picked, "Save view" keeps that set as a chip; delete one there (its toast has Undo). A project scope
     (menu, view or Space) also lists threads delegated, spawned or launched from its threads,
     across environments (`delegatedFrom`, `lineage.parentThreadId`, the launch message's sender),
     while "Nest background threads" or Spaces is on.
     "Spaces" (on by default) shows one Space at a time: its own projects
     (each project is in exactly one; new and unassigned ones land in the default Space)
     and the threads delegated from them. A thread an older build kept in its top grid is in the
     list. Switch with the dots above Settings (shown once there are two Spaces: the shown
     one filled, an amber mini-dot where something waits on you, in Inbox mode whatever its
     Inbox lists under Needs you, filters aside; the Space's name flashes as it changes), a
     two-finger sideways swipe (the Spaces sit side by side in a sideways scroller, `SpacePager`,
     so the page stays under the fingers and the browser settles it, off the main thread. It
     reaches one Space either way per swipe; too short a swipe comes back. The search, the dots
     and the chat stay put; the chat follows 80 ms after the page rests, so swiping straight on
     skips the chats between. While a row is dragged or search lists threads it holds still), or
     Ctrl+1 to Ctrl+9. Switching opens the thread last open in that Space (kept on this
     Mac) while it is still live and still in it, else keeps the open chat; opening a thread from
     elsewhere shows its Space and becomes that Space's last thread. The ••• next to the Space's
     name edits its name, icon, tint, projects, order and default, deletes it (its toast has
     Undo), and has New Space (so does Settings, Labs, Customizations).
     While on, it replaces the project menu and saved views.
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
     work, and swipes still switch Spaces. Either way, a swipe over the Spaces never goes back or
     forward: upstream leaves anything that scrolls sideways alone.
     "Right panel size keys" set the open right panel (thread, Board, pull requests, issues) to
     2/3, 1/2 or 1/3 of the space beside the sidebar: ⌘⌃⌥⇧4, 5 and 6 by default, numpad digits
     too. Click one to record another key; Backspace clears it. They do nothing while the panel
     is maximized, and the panel's own limits still apply (the chat keeps 360px).
   - Home (⌥⇧⌘H; not in Inbox mode) puts decisions first. Pick Personal or Work here or in Labs on each device.
     The landscape follows the local clock through dawn, day, golden hour, dusk and night.
     The view menu stays beside Back. From a view opened through Home, Back returns to Home.
     The environment picker filters the connected data independently. The 1h and 24h views
     show local count samples collected while Home is open and the latest known run per thread.
     Expand an orchestrator to see its workers. Personal shows reader trends from the Board or
     a local import. A single run gets percentage bars and a separate older trend when another
     set in the same tier has repeated runs. Each line compares runs on just one test set.
     Work shows linked PRs and Linear tickets, with unknown PR status separate.
     Click a project to set its local priority, deadline, next step and verified checkpoints.
     Complete requires scope, build, QA, full production rollout and verified analytics.
   - Project map shows milestones by due date. Expand Other work or open a milestone to trace its
     prerequisites from left to right. Gold highlights a longest required chain by step count.
     Supporting work never counts as a blocker. Automatic links use a bundled on-device model.
     Set a domain, edit success criteria or exclude a match. Device edits stay local.
     Use **Copy milestone for bot** to share one.
   - Board (not in Inbox mode): lists and item details follow the chat width setting. Choose a view beside Back and a
     grouping beside the Board filters. Needs you counts live threads
     waiting on you plus ready bot-desk items, the same number as the sidebar's Board button and
     the bot chips until a domain or label is picked (the sidebar keeps the whole board's count);
     items not ready yet and later ones fold below it. Group (kept on this Mac)
     sorts ready items by priority, type, bot, domain or not at all. A desk that tags its items
     with `domains` and `labels` adds domain chips (with each one's ready count) and label chips
     above Needs you, on the page and in the Board tab: picks in a row add up, the two rows
     narrow each other, All clears a row, and the picks are kept on this Mac. They filter the
     desk's items, not live threads. Untagged desks show neither row nor the Domain grouping.
     On a thread, the sidebar's Board button and ⌥⇧⌘B open or close a Board tab beside the chat
     instead (also in the right panel's + menu); elsewhere they open the Board page. The tab shows
     the thread's bot's items (a lane delegated from a bot counts as that bot's) with a
     `<bot> | All` switch, or every bot with a Bot picker; its View menu picks Needs you, All,
     Today or Jobs, and ⤢ opens the full Board. Click an item for its details in the tab
     (← Board goes back, pull request links open as tabs beside it); another bot's item has
     Open in <bot>, which opens that bot's thread with the item's details beside it.
     An item's details open with its summary; its History, Background and For … sections sit
     folded below the rest. Under the summary, one button per answer (the bot's recommended one
     filled; a `do` item with none gets Done, Snooze and Can't) and a reply box that grows with
     its text (Enter and Shift+Enter work as in the chat composer) and takes images and files each post
     `Board <id>: <answer>` through the normal send, queued behind a running turn rather than
     steering it. Sending closes the item and puts focus back on its row in the list (the
     Board's panel closes; a thread's Board tab goes back to its list). Answers go to the item's
     `thread`, else the desk's main thread (board.json's `thread`), else a new thread titled with
     the ask in the desk's own project (the project at the desk's folder, else one whose folder or
     title is the desk's name), else in the Drommy project on `bots`; a hub desk's busiest or
     pinned thread is never picked for it. A thread its machine says is gone is passed over, a
     Change pick's too; one on a machine that can't be asked is kept. Change,
     beside "Answers go to", sends one item's answers elsewhere on this Mac (the desk's main
     thread, its project's pinned or latest thread, a new thread in its project, any pinned
     thread, one of the 12 latest threads or a pasted thread link) until the bot moves the item. The list is read when the menu opens and
     holds still while it's open. While they go to a new thread, the same line has the message
     box's own controls for it: model and effort, permissions, and the project folder or a new
     worktree with its base branch. They start at the project's defaults in its folder; a pick is
     that item's alone, for its buttons, reply and moves alike, until its answer is sent, and one
     the next project or machine doesn't offer gives way to its default. A button's text is the answer, sent word for word. An item
     takes one answer and then sits under In progress, out of every count, until its own words
     change: its question, summary or option labels (link changes aside), or its desk snoozes or
     parks it after the answer: a start that differs from the one it had when answered and falls
     after the answer, or `when: later`. A snoozed one waits in Snoozed for that start, then asks
     again, even if the start is cleared. A note in its body, a recheck, new labels, thread or
     recommendation, the start it already had passing and
     time passing all leave it there, so a bot that needs another answer rewords the ask; an answer
     from a build that kept no start holds through a new one. A follow-up question lets go once its
     bot answers it: the bot adds the exchange to the ask's `## Your questions`, and one more entry
     there than the ask had when he wrote brings it back unread, with its choices and no "You
     answered" line. Editing an entry does nothing. Answers from builds that kept no count take the
     one their ask has as this build first reads it. A bot that worked on the ask (`status:
     working` in a read from after the answer) and then cleared it hands the ask back: it returns
     unread with its choices, even when nothing in it reads differently, and stays let go if the bot
     works on it again. One never seen working holds. A Reopen,
     its queued message removed on this Mac, or edited away or removed elsewhere (read when the ask is open), or its desk closing the ask (seen in the desk's
     `done` and kept on this Mac, for when the same id opens again) lets go of it too. An item the
     bot is working on takes no answer. A bot that never acts leaves it under the Inbox's Running,
     where it turns Stuck. Reworded, snoozed or handed back, the ask offers its answers again under one line,
     whatever was sent: which of the three happened, when you answered (a link that opens the chat at
     the last message sent), and as much of that message as fits. Tab and Enter work the buttons; Enter
     sends the reply, Escape leaves it for the arrows. **Add to my message** beside an answer or Send
     appends to the current chat draft without sending. From the standalone Board it opens the
     draft in the existing answer thread instead. Holding ⌘ (Ctrl off macOS) turns Send into
     **Add**: ⌘-click or ⌘Enter in the reply adds it, and ⌘-click on an answer adds that answer.
     **Explain this** on a supported
     item opens a separate Side chat draft; it never submits an answer.
     A desk that keeps ask histories (`turns: true` in its `open/board.json`; bot-desk BOARD.md, "Ask
     histories") says whose turn each ask is, and none of the rules above run for its asks: `turn`
     alone puts one in Needs you or Running, on every Mac, wherever the answer was sent from. This
     Mac's record of a sent answer only bridges until the history has its message id (one with no id,
     any message of his at or after it; a reply its bot wrote after it also ends it, and so does the
     ask reading differently while it waits on him). A returned ask
     opens with the bot's reply: its first line, then the points that need him (`- [?]`), the ones
     left out (`- [-]`) and the ones done (`- [x]`, three before "N more done"), under one line of
     the message it answers. The ask as it reads now follows, open, then the answer buttons, then
     folds: how it read before the message, its own folds and "Earlier rounds". board.py's `changes`
     says how it differs from what he read: `same` folds the ask under the buttons as "The ask
     (unchanged)", `some` tints the new parts and counts them on a badge, `new` (mostly rewritten)
     only gets the badge, and with none it shows unmarked. Parts that Markdown ties together render
     whole and unmarked. Its row and its live card show the reply's first line, and the open card the
     ask's summary now. One handed back with no reply keeps the one-line note. On the bot's
     turn it shows the bot's latest `working` line and what he sent since it last asked. A closed ask
     lists its rounds. An ask with no `turn` behaves as it did before.
     In a chat (and its queue), a sent message's `Board <id>:` shows as a link with the ask's title; copy, edit and send
     keep the text as sent, and an id the Board doesn't list stays as written.
     An open item shows "3 of 12" with previous/next buttons, in the list's order and filter,
     in views that list items (Needs you, All); they stop at either end. Keys, on the Board
     page and in the tab while focus is on the Board (never in a field): ↓/↑ move down
     the list, Enter opens, ⌘Enter opens the thread (an item's bot thread) full screen, Esc
     closes the item. While an item is open on the Board page, ↓/↑ from the list go to the
     next/previous item; in the details they scroll. The keyboard icon in the header lists them.
   - Inbox: Inbox mode is Spaces and the Board both on, so it needs Spaces: with Spaces off there
     is no Inbox, and Home and the Board return (this Mac keeps Spaces on). Under the Space's
     header the sidebar is one flat list that never changes shape: the Inbox's places **Needs
     you** (its count amber while it holds any), **Running** (a still dot while it holds
     any), **Snoozed** and **Projects**, each with its whole count (the Inbox page's picks don't
     narrow it), up to 4 of the Space's projects right under Projects (below), then a plain Threads label (a heading, not a control) and the Space's thread
     list, its native rows as ever, filling the rest and scrolling; search lists threads in place
     of the places. Running was In progress; links and places kept from earlier builds open it. A place opens its list in the main panel, a thread its chat. ⌥⇧⌘I (**Inbox: Open Needs
     you**, `Ctrl+Alt+Shift+I` off macOS; the Needs you row's tooltip shows it) opens, from a
     thread, the Space's last Inbox place (its list, or its open ask while still listed; else
     Needs you); from Running, Snoozed, Projects or Recently closed (their lists, or an ask opened from
     them), the Needs you list on its own selected row and scroll (else its first row); and from
     Needs you (its list, an ask or a thread request opened from it), the Space's last thread, as
     the route last showed them on this Mac; "/" opens on whichever it showed last. Inbox mode has no Home and no
     Board, in either section: no rows, Board list tab (nor one in the right panel's + menu), ⌥⇧⌘H or
     ⌥⇧⌘B, launch page or palette entry; only a Board item an ask's link opens shows beside it. A Board link (or a link card's **Open in the Inbox**)
     opens its ask where the Inbox lists it, else the closed ask in Recently closed, else the list with a notice that it's unavailable; any way onto the Board
     page, Home included, lands on the matching Inbox place (an item open in its panel as its
     ask, Running, Today and Jobs on Running, the rest on Needs you).
     Switching back returns each where it was left: Threads on its thread (while it exists and the
     Space lists it; with none, from the list, a new thread in the Space's project, as its
     new-thread button picks it; from an ask, its thread as a plain chat), the Inbox on its list
     with the row last selected in that list (each list keeps its own), or on its open ask ("N of M" as it reads now) while that tab still
     lists it, else on that list with the row now nearest where the ask sat selected; the list or
     ask comes back at its scroll (kept for the session). The Inbox reads the Space's Board items
     ("asks"), as the Board does. The main panel's Inbox list (`/inbox`) is titled after the place
     picked: **Needs you** (open, now or anytime, or past their start), **Running** or
     **Snoozed**; each list but Projects ends in a small **Recently closed** link to the last 7 days' closed
     asks. (The Needs you tab is not upstream's Needs you thread status, a thread whose
     agent waits on something only you can finish; that status shows on thread rows.) Running
     lists, as compact cards in one order, the open runs its desks publish (`desks[i].runs`, the
     stall watchdog's feed of `agent-run` jobs, by their desk's Space; a run whose `status` is
     done, failed or stopped has ended, though the feed still lists it) stalled, slow, offline,
     then running, then the asks a bot acts on (`status: working`, or answered from this Mac),
     Stuck ones first (red dot: nothing touched it for 3 hours), newest activity first. A run's
     card shows its title and project (the Projects entry whose thread lineage holds its owner
     thread, else its id's prefix), its state (Running blue, as in the
     sidebar; Stalled red; Slow and Offline gray),
     a step bar (done, current, pending; failed and stopped their own), the step it's on, its last
     event and age, and its `note` as an alert strip. It opens a full-panel job view
     (`?inboxRun=`, which a Space comes back to) with "N of M", ↑/↓ and ⇧⌘[ / ⇧⌘] through
     Running's list, runs and asks alike, and Escape back to its card. It reads the job from the
     whole Space, whatever the search or picks, says it ended only once its desk's jobs were read in full
     (else "Couldn't read this job's board." with Try again, keeping the route), and shows: goal, state and since when, host and the steps, done ones folded to
     their summary, done steps of rounds before the latest ("Review 2", "Fixes 2") folded into one
     row, a summary that lists things (one per line or `; `-separated, as Scope's) showing 5 and
     "N more", and the current step's last 4 events with Show N earlier. An ask's card reads
     "Working on your answer: <ask> · <thread>" with its age ("Waiting on you" while its thread
     waits on a request of yours in any Space, which Needs you lists). Under the cards come the
     Space's bot threads: "Lanes working", then "Finished, with the bot" (not settled and not
     running: failed first, snoozed last), each newest first with its machine and status, 5 and
     "N more". These are the threads Inbox mode keeps out of Threads: a bot started them, and you
     neither wrote in them, pinned them nor moved them, and the title has no leading 👉. That holds
     whatever launched them, wherever they run, and for the Working and Snoozed shelves too
     (Settled still lists them, search finds them, and nothing nests under a parent). A bot's
     thread with an answer of yours to its ask counts as written in: the shell holds only when you
     last wrote. A row opens its thread; its ⋯ menu's Move to main sidebar, and the thread menu's
     Move to Running, override the rule (the same saved choice as Nest under parent). A thread that
     is a listed job's owner or belongs to a card's ask shows only as that, unless it failed, which
     always lists; one waiting on you is
     in Needs you (in Running too, as Waiting on you, only when another Space's lists it); and a
     finished one whose ask is in Needs you is left to it. The Board's work and what waits on
     others, Today and Scheduled jobs stay on the Board, off the Inbox; Running's count holds its
     runs, asks and working lanes, not the finished ones. Recently closed lists
     the last 7 days under Today, Yesterday and This week (this Mac's days): each desk's
     `done` list, asks answered from this Mac that have left the Board since (for a desk whose
     board.py has no `done` yet, and only once that desk's read came back whole; an ask in both
     shows once, as done, with this Mac's answer only if it was for the question that closed:
     the same ask and summary, read as plain text), the Space's settled threads, and runs that
     left their desk's feed, as Ended (or Done, Failed or Stopped when the run last seen said so):
     the feed lists only open runs, so this Mac remembers each desk's runs (bounded, in its
     storage, with its last 20 steps, by the desk's own Board folder and name there, so two
     Boards' desks of one name never mix) and ends one missing once that Board itself reads,
     whatever its machine's others do, with no `runs.json` warning on the desk (windows share the
     record, so a read older than the one behind it changes nothing); a run that
     returns goes back to Running. An ended run opens read-only in the main panel: how it ended and its steps under "Last seen", which may still read as running; ↑/↓
     step through Recently closed's asks and runs. A closed
     ask's row shows this Mac's answer (else its summary) and where it stands: Done (a run there
     completed after the answer, or a later turn followed it), Still going (its answer's thread
     is running), No reply (otherwise: the desk closing it or a failed run isn't a reply) or
     Closed by the bot (no answer from this Mac). It opens read-only in the main panel, as an
     open ask does, with "N of M" and ↑/↓ through the closed asks and runs and Escape back: the answer
     and how long ago (this Mac's own answer, confirmed and updated from its message in the
     thread: a queued answer edited before it ran shows as edited, and one edited into another
     ask or a move is no answer), the first lines of the bot's first reply to it, in its own
     turn (else the row's state: Still going, Finished without a reply or No reply yet;
     Loading… while the thread's history comes), **Show in thread**, which opens that thread at
     the answer's own message, highlighted, through the thread's citation reveal (which pages
     back to it and says so if it's gone), and **Reopen**, which sends `Board <id>: Reopen` to
     that thread the way an answer goes, for its desk to move it back to Needs you; the answer
     stops holding the ask once Reopen is sent. An ask with no answer from this Mac shows
     **Open thread** instead, and Reopen goes to the thread its desk names. Its bare ↑/↓ and Escape
     act from the main column (the right panel keeps its own); a closed ask that leaves the list
     while open says so, with Back to Recently closed. A Space comes back on the closed ask it
     had open. A Board link
     to a closed ask opens it there. Snoozed lists this Mac's snoozes and start times still ahead, soonest first, each
     "Wakes Mon 9:00 AM", then the asks with "No wake time" (this Mac's parks, `when: later`, and
     asks not ready yet, whose banner says why), oldest first. A link or a switch back to the
     Parked tab of earlier builds opens Snoozed. **Projects** lists the desks' `projects` (the
     bots keep them, BOARD.md `open/projects.json`) as cards in three groups, each by priority, then
     due date, then name: **In progress** (a chunk is active), **Waiting on others** (`waiting` is
     set, whatever its chunks say) and **Up next** (the rest). A card has a ring with a segment per
     chunk, else per checkpoint, its name and one pill, the next step on a line, the due date, and up
     to three chips, then "+N", for what its project thread's lineage (as Home's) has open: live runs
     (each opens its job view), open asks, and open pull requests, by the newest copy any of its
     threads has (in the right panel); a project without a thread has no lineage and matches nothing.
     Under 42rem, as beside an open project, the chips are left out; under
     28rem the pill goes under the name. ↑/↓,
     ⌘↑/⌘↓, ⌘F (names, next steps, chunk titles; a card whose match it doesn't show says which
     milestone matched) and Escape work as in the other lists. A card, Enter or its widget opens the
     project (`inboxProject` in the route) as a job opens: next step, milestones with their notes, the
     finished ones folded, what it waits on and since when, its links and Linear project, and **Open
     thread**. Health comes from
     the entry's facts only, by this Mac's calendar: Overdue (past due), Due soon (due within 3
     days with chunks open), Waiting, Stale
     (unchanged 7 days by board.py's `updatedAt`; never without it), else On track, in that
     order. The pill says it in a word, a wait as "Morgan · 2d", and On track only for a project in
     progress; one with nothing to flag has none. The sidebar's widget slot renders widgets by kind, only `project`
     so far (later kinds, from a bot-written file, render nothing here): the Space's pinned
     projects, else its first 4, in the places' columns: a small ring where they have an icon, the name, and its due date (red when overdue). Who it waits on
     ("Morgan · 2d"), else its live run, else the active chunk's note, else next, is in its tooltip,
     and with its health there for a screen reader; a live run shows its dot. One opens its project, clearing a
     Projects search or bot pick that would hide its card, and is the selected row while it is open,
     in place of Projects. Needs you lists `urgent` first, then now before
     anytime, then what unblocks the most, then the oldest; that order also drives stepping and
     auto-advance, and its rows sit under two headings: **Now** (urgent, started and now asks, and
     threads waiting on you) and **When you can** (the rest), an empty one hidden. It also lists **Replies** (threads you started or wrote in whose finished
     reply you haven't opened) under its asks; a reply opens its thread as usual. Among its asks it lists the Space's
     threads waiting on you, live from the thread itself (whatever gives a sidebar row its Input or
     Approval badge: a secret or machine-link card, an approval, a provider question, a plan to
     review), whether or not a Board ask names the thread, a lane's or subagent's in its root
     thread's Space and never another's: the thread's title, what it asks ("Asking for a
     secret", "Needs approval", "Has a question") and its card's own title (read once per request
     with `getTurnItem`), its machine and how long it has waited, sorted by that wait like an
     ask and counted in Needs you. A row is one request, keyed by its thread and request id; a
     thread lists one row, its current request: the oldest still pending (ties by id), the first
     of the pending set the thread's shell carries (`pendingRequests`: runtime requests and
     waiting secret and link cards, absent with none). Once its thread is open, the thread's own
     loaded requests give that order instead, for the row, the bar, the header path and the
     composer alike, so a server without the set (an official one names one request, and the row
     with it) opens on the oldest too. A newer one never takes the row, the bar, the composer's
     question or focus from it, and one resolved anywhere leaves at once; the row says "+N more",
     and answering it opens the thread's next request in place before the Inbox moves on. A
     lane launched over MCP lists its requests, and those of the lanes under it, in no Space while
     a launcher up to their root is being looked up, so they don't show in the wrong one first. When
     that lookup fails or finds no launch message, or the machine is offline, they list in the
     lane's own Space, and move once a later lookup names the root; where the
     sidebar shows it, moved or not, doesn't matter. One opens its
     thread inside the Inbox (`?inboxRequest=`) with that request's own card scrolled into view
     and focused, never another's, a bar naming the request with "N of M", ↑ and ↓
     and Back to Needs you (Escape too); once it's answered or declined anywhere while open it
     leaves, and the next row opens in its place (Back skips it), else the list. A request route
     whose request isn't listed (Back or a link to a resolved one, another Space's after a switch)
     shows this Space's Needs you list and opens nothing. With Inbox mode off, that route is the
     plain thread. A Running ask whose thread waits on you reads "Waiting on
     you: <ask>" there, with its request in Needs you, never twice. One **Filter**
     button, with how many picks are on, opens a menu: a bot picker (All bots or one desk, while
     the Space has more than one), **Area** (each domain, with its dot) and **Labels** as
     checkboxes, each with what it would list in the open place, and **Clear filter**; the picks
     show as small pills under the toolbar, each removing its pick. They filter every list and
     count on the page except threads (replies and waiting threads), which have none of them,
     and runs and projects, which only the bot picker filters, kept per Space on this Mac; the
     sidebar's counts stay whole. The page looks like the pull request list (`WorkspacePageContainer`,
     its toolbar, headings and rows; `InboxListRow` copies that row's classes): the place's name
     alone in the header, then a toolbar with the search, Filter and refresh, which Inbox zero
     hides, keeping refresh in the header. ⌘F (**Inbox: Search the List**) focuses the search,
     kept per Space and per list for the session: it narrows the list as you type, any case, on the ask, summary, details, desk and source
     thread title (a waiting thread on its title and its request's), marks the matches, says how many rows match, and stacks with the picks (the
     sidebar's counts stay whole). ↓ goes to the first result and Enter opens it; an ask opened
     while it searches counts and steps within the results ("1 of 2"), and Escape from it comes
     back to them; Escape clears the search, and in an empty search field goes back to the list. ⌘F acts only while an Inbox
     list or ask is in front: over a thread, an ask's ⌘F opens its Inbox list's search, not Find
     in thread, until Show full conversation puts the thread in front; a plain thread keeps its
     own Find. Refresh rereads the bot board; while that fails, a line over the list says so, with Retry.
     Until the board is read the list shows placeholder rows, and with no board connected, Connect
     board. A link to an ask the board no longer lists says so and opens the list; while its board or
     machine can't be read, an address keeps its ask and opens it once it can, and a link in a chat
     says it can't be read. An ask's row has the icon of its kind (decide, send, do), a blue dot and
     bold title until you open the ask (again once it changes), the ask with an `urgent` tag if it
     has one and its age, and under it its source (the ask's own `thread`, else its desk's name),
     its summary, and at the right "Unsent draft", when it wakes, or how it closed; amber there marks
     what waits on you. On hover, Snooze, Open thread and ⋯ take the place of its age; a touch
     screen always shows ⋯ alone, and a list under 28rem ⋯ alone on hover. There, as beside an open
     ask, the title takes up to two lines. The open ask's row has a plain background, and keyboard focus the app's ring. Every row's
     button is in the page, so the keys, jumps and scroll reach all of them, but its lines are drawn
     only near the screen (`inboxRowDrawing.ts`) and its menus once opened. Its ⋯ menu (also
     right-click), like the open ask's **Snooze** button, offers (while the ask could take
     an answer: not on Running) **Snooze ▸** (Later
     today: 3 hours on; Tomorrow 9 AM; Monday 9 AM: the next Monday, a week out on a Monday; Pick
     a date…; No wake time), **Wake now** and **Change time ▸** on a snoozed ask (Wake now and
     Snooze ▸ without No wake time on one with none; a not-ready ask gets Snooze ▸ alone, as waking
     can't make it ready), and opens the source thread. A snoozed row has Wake now beside it too.
     Each sends `Board <id>: Snooze until
     2026-12-21 9:00 AM` (Central Time), `Park` (No wake time) or `Unpark` (Wake now) the way an answer
     goes, on a whole future minute, passing the answer's checks again as it sends (a date picked
     after the ask changed or changed lists, or after you left its page, tab or Inbox, sends
     nothing). It moves the ask at once and is kept on
     this Mac once sent, until the Board changes the ask in any way (its recommendation, dependencies or a re-check included), an
     answer goes out for it, or the snooze wakes; a send that fails puts the ask back with an
     error. A thread row opens its thread.
     An ask opens alone in the main panel, over the thread its answers go to (the Board's rule, with this Mac's Change
     pick), in the Space that lists it even when that thread is another Space's, and counts as
     read once its card shows, with the conversation folded away. The header path is the thread's
     own; a thread request Needs you opened ends it with its kind. Whatever the Inbox opens (an ask, a
     job, a project, a closed ask, a request) has one toolbar, in one order: the way back to its list
     (beside the list, in Split, it needs none), where it sits in it ("2 of 5"), ↑ and ↓ to the previous and next row of its tab (exactly
     as the step keys go, off where they open nothing), then its own actions at the right. Keys show in the
     tooltips. An ask's are **Snooze**, **Show full conversation** and ⋯ (Copy ID, as answers name an ask by
     it, and Open thread). Then the ask, its domain, type and age, "from
     <thread>" (the ask's own thread, which it opens in Threads; else "from <desk>"), then its card with its summary, details,
     folded History/Background/For sections and its answers, the recommended one filled, each
     with its key 1–9. **Show full conversation** or ⌘G unfolds the thread's real history above the
     card, in place; ⌘G folds it again. While any of the card's answers are out of sight or behind the
     composer, a one-line **Latest ask** bar sits above it: the ask's name and up to four answers, each
     cut to fit with its full text in a tooltip, or, where the bar is narrow or there are more, an **Answers**
     button that goes to the card's. The composer is the thread's own, on a draft of
     the ask's own, and sends `Board <id>: <text>` the way the buttons do, queued behind a running
     turn, attachments included; the thread keeps its model. A message typed on an ask already answered, or one its bot is working on, always goes out
     too, with the same prefix: it steers or queues as in a plain thread (it queues into an approval),
     to the thread the answer went to, and the ask stays open. A banner on the composer reads "Answering: <ask> · in <thread>", or
     "Following up on: <ask> · …"; only its tooltip shows
     the `Board <id>:` prefix and the thread's model, and the provider's predicted next prompt stays off there. An ask
     without answer buttons says to type the answer. What is typed on an ask follows it when its answers go
     elsewhere, to a thread's composer or a new thread's reply field, attachments included; other context a
     composer holds (terminal snippets, reviews) stays with the thread, and a notice says so. **Change** on the
     Board brings it to the item's own reply field. An answer whose ask is rewritten, rerouted, answered or
     closed while its files upload stays unsent, with a notice why. Under the full conversation the card sits
     on its own tinted surface labelled **Your ask**. A `## Your questions` section in the ask's
     details (one `### <question> · <time>` per follow-up its bot answered, the answer under it)
     shows as a section of its own just above the answers, long answers clamped with Show all; one
     that reads any other way stays in the details. Text selected in an open ask's card (question,
     summary, not-ready note, details, open folds; never its status lines or answers) takes the
     same **Cite** button and `chat.citeSelection` key as a reply, and **Ask in side chat** where
     the thread offers it, while the composer below takes a message on the ask, a follow-up too. The quote lands there
     with its comment field open and goes out in the answer. It is an ordinary citation of the
     answer's thread whose message id names the ask (`board-ask:<machine>/<desk>/<item>`), so the
     server and other clients need nothing for it. Clicking it, in the composer or a sent message,
     shows the text on the open card, else opens the ask in its Space and tab, or its closed view,
     else says it's gone. Wherever your answer shows, a quote in it reads as “its words” (your
     comment), an image as [image], and any other attachment, file or thread by its name. An ask whose answers start a new thread has the same layout, with a reply field where the
     composer would be that says where answers go (Change picks elsewhere) and takes pasted, dropped or picked
     images and files as the composer does; a link to an ask's page opens it over its
     thread as its row does. Neither that ask nor the Board offers Cite, having no composer. Right after an answer, a "Sent to
     <thread>" bar, the thread's name its link, floats just above the composer of the ask the Inbox
     advanced to (for a card-alone ask, above its reply field), out of the
     page's flow so neither the ask, the thread nor the composer moves as it comes and goes (it
     fades in, never slides), for 8 seconds (held while hovered or focused) or until anything else
     opens, another Space included, or another answer or move goes out, and never again. The link,
     or ⌘⌥O on the Inbox list or an open ask, opens that thread in Threads, where a wrong answer can
     be stopped, at the message sent, marked once the thread has caught
     up, wherever it was last read; one still queued leaves it at its end. The key opens the bar's answer, else the open
     ask's own, else the last answer's thread. An answered ask moves to Running and the next one in its tab
     opens, as it does when a snooze or wake moves the open ask out of its tab; one whose answers
     now go elsewhere takes no answer there. A Running ask opens over the thread its answer
     went to (or alone in the main panel with none), conversation unfolded so the bot's work
     shows (fold it with ⌘G as usual), with everything you sent since it last asked, oldest first, each with when and to which thread, and
     "The bot is working on your answer." in place of its answers, in the Latest ask bar too, which
     take nothing while that answer stands (above). Keys: ↑/↓ and Enter
     in the lists (the main list takes focus whenever it opens, on its last focused row, else its
     first, unless a field, dialog or menu has it), ⌘↑ and ⌘↓ (**Inbox: Top of List**, **Bottom of
     List**) select and show a list's first or last row without opening it, over a search's
     results from its field too (never in an open ask or another field), ⌘1–⌘9 stay the sidebar's
     thread jumps from the Inbox too (its list, an open ask, the search field, the right panel),
     opening that thread as a plain chat, from which ⌥⇧⌘I comes back; **Inbox: Open Ask 1–9**,
     unbound by default, opens the Nth ask of the tab shown instead once given a key (as
     filtered; replies don't count, and a digit past the last ask does nothing), taking over the
     thread jumps only when bound to their own keys, plain 1–9 answer while focus is outside a text field, ⌘G, ⌘⇧[ and ⌘⇧] step through the tab (as do
     thread.previous/next's own keys, Ctrl+Tab and Ctrl+Shift+Tab on desktop, which step the
     Inbox's rows instead of the threads while an Inbox list or ask shows), and Escape goes back
     to the list with the ask's row focused. Escape in an ask never stops its thread's running
     turn, so the stop button there shows no Escape hint; another key bound to thread.stop still
     stops it. These keys act only on the shown
     Inbox: they yield to Settings, dialogs, menus (the web context menu too), a focused
     terminal, and any key a thread's pending question takes for its options; in the composer
     only keys with ⌘, ⌃ or ⌥ act, plus Escape back, and in any other field, menu or list (Find
     in thread, say) only those modifier keys act and Escape stays with the field.
     Settings → Keybindings → Inbox
     changes or clears each of these keys on this Mac (one key for all nine answers, one for
     all nine asks: the modifiers recorded with any digit; keys saved while ⌘1–9 answered keep
     their plain-digit answer key, cleared or not, and leave ⌘1–9 to the thread jumps, unless the
     answer key was changed from ⌘1–9: that one keeps answering; keys saved before Search the List get its ⌘F;
     keys saved before Top of List load Open Ask 1–9's old ⌘1 default unbound, any other key it had kept), and names any app, Board, Space or panel-size shortcut
     one shares; the buttons' hints show the current keys (the sidebar has no key legend). An ask whose answers would start a new
     thread, or have nowhere to go, opens as its card in the Inbox's main panel instead of over a
     thread: the Board's answer form (its reply, "Answers go to a new thread in <project>" and
     Change, where a thread picked reopens the ask over it), with the same checks, keys 1–9,
     Escape back to the list and the next ask once answered. For half a second as that one opens
     (or the row after a thread's request), the same answer key pressed
     again does nothing, so a press meant for what was just answered never answers the next. Every other change of ask (an answer's
     advance, ↑/↓, the step keys, Open Ask 1–9, a row) opens the new one at its top. Closing the last ask
     of Needs you any way (an answer, a move, or the ask leaving the Board while open) lands on its
     empty list, inbox zero (the `InboxZero` piece): a mountain valley at first light (an hour
     before sunrise until noon), alpenglow (noon until 30 minutes after sunset) or blue hour,
     by the sun at the system time zone's representative place (5 AM, noon and 6 PM where the
     zone has none or the sun doesn't set), picked as it opens, its sun rising once on arrival
     (still with reduced motion) and the app's theme picking its palette; "Inbox zero", how many
     closed today, "N snoozed" with **View** (Snoozed) while any are, and Recently closed. A desk
     that reports files it couldn't read, or a Board whose read failed or hasn't answered yet,
     keeps Needs you from inbox zero; with no Board connected it says so, with **Connect Board**. No Sent bar shows
     there; ⌘⌥O still opens that answer's thread. An ask's links open beside it in the right
     panel, over a thread in the thread's own and alone in the Inbox page's (the Board's links
     entry), which ⌥⌘B and the size keys work and which stays open from ask to ask: files from
     its item's folder on its desk's machine (whatever is done with one, its images' loading,
     previews, downloads, the editor and **Open in file viewer** included, happens on that machine
     or isn't offered; so do the links inside a file or item it opened), pull requests, and its desk's items, including the
     relative links board.py writes (`<id>-<slug>.md` for an open item, `done/<id>-<slug>.md` for
     a done one): a done item opens read-only, an open one with **Open as ask**, and a relative
     `.md` link to no item stays plain text.
     **Labs → Inbox layout** picks how an ask, a thread request, a closed ask, a job or a project opens:
     **Split** (the default) in the right panel beside its list, as pull requests and issues do, or
     **Full** (all of the above) in the list's place; it switches at once, with the same ask open.
     In Split the list stays, the open row tinted, and the route stays `/inbox`; the panel has the
     ask's thread (its card, conversation, composer, requests) under a line with the thread's title,
     which opens it, and the ask's ID. What is open has one tab of its own, first and always in
     front when it opens; the links it opens (pull requests, files, Board items, threads) are tabs
     beside it, kept for when it is open again this session and never shown with another ask. None
     of it touches its thread's own right panel or details, which come back as they were in Threads.
     The panel has no thread details, terminal, diff or new tabs, so a command in the conversation
     has no Run button there, and a tool's diff, from a side chat's tab too, opens in the thread
     itself. Opening focuses the panel, never an answer; ↑/↓ in the list only move
     the highlight, and answer keys, an ask's or a question's, do nothing while another row or its
     buttons have focus. Escape goes from the ask to its row, then closes it. Closing its own tab,
     or ⌥⌘B, closes it too, and ⌥⌘B opens the last one again; maximize hides the list and holds from
     ask to ask. In a closed ask, a job or a project only the step keys move, not ↑/↓. In a narrow window the
     panel lies over the list and one Escape closes it. With no project open, a Projects card's pull request opens in the page's
     own right panel in both; from an open project in Split it is one of that project's tabs.
   - Threads are the inbox: a switch per Space (••• next to its name, Edit Space; off by default), kept
     with the Space on this Mac. Off, the Space works as it does without it. On, its sidebar has no
     Needs you, Running, Snoozed, Projects or Board: **Workflows** with its count, **Artifacts**,
     then one list, with headings only for thread groups. Pinned threads lead it in the order of the pins, and one pinned
     thread takes its whole group along. Then groups and ungrouped threads together, the one with the oldest wait on top,
     with what they wait for on the row; then those with nothing waiting. Inside a group what needs you comes first too. A
     folded group shows how many questions wait in it. ⌘1–9 number the rows from the first, and "next" opens a
     folded group rather than pass one over. Working, Snoozed and Settled stay folded at the bottom, a pinned or
     grouped thread at work included, whose place waits for it. The open thread's row and its group
     hold their place until you leave it, or pin or regroup it. Nothing is reordered by hand there. Board links and cards in messages keep working.
     A thread needs you for an open ask, a pending approval or question, a failed run, or an unread
     reply in a thread you started or wrote in, whoever started it. Reading clears only the last; snoozing or settling
     clears all. A bot's thread hides by who reads it: one that another thread launched, delegated or runs
     as a workflow step lists only while it has an ask or a request, in its launcher's
     Space if that is one whose threads are the inbox and its own isn't;
     pin it or write in it to keep it. One no thread reads is yours once its run ends, unread or failed first, and
     stays until settled (`threadsReadByUser.logic.ts`): a schedule opened it, or a script over MCP or a jobs thread
     launched it (titled `<desk> · scheduled jobs` or `<desk> · automations (<area>)`, or opened by a schedule and never
     written in) and it has no worktree of its own, which only builders get. Such reports don't settle with their jobs thread.
     It stays hidden while its run goes on, after a scheduled run without a reply, while every task that runs in it has Delivery set to Silent, and until its first
     message, its machine's scheduled tasks, or a launcher settled long ago (its title, and for a schedule's thread whether you wrote in it), are read. A launcher
     seen once stays known for the session, archived or not. A schedule's thread is told by its id (`thread:project:…`), as the server
     names its first message after the task and the time. A one-time task is gone once it ran, so its Silent isn't known. There is no hiding by hand: a settled thread comes back with its next message.
     A read thread that only waits for its own work sits under Working, marked Waiting: a run tagged
     `thread:<its id>` that goes on by itself (a `helper` run alone doesn't count), or a thread it launched
     that works on its message, in any group, project or Space. It lists again once any of that asks, pauses or ends (a `helper`: stops) without a
     new reply from it, while someone else has one of its lanes at work, and whenever that can't be told, such as while its machine is away (`outsideWork.logic.ts`).
     A background command that waits on you, such as a sign-in, counts until you write after it was marked
     and a run starts after that; then it reads as plain background work (`spentUserActions.ts`), except on the
     dot of a Space with the switch off. A thread's row doesn't say which run took which message, so one still
     queued, taken back, or sent into a run at work leaves it counting until your next message starts a run. The server
     dates a mark once, so a later run marking the same command again, never cleared, doesn't count anew.
     Asks come from the messages alone, read again when a thread moves (two at a time, in the Spaces with the
     switch on, unsettled threads only) and kept on this Mac for the next launch:

     ```
     <!-- ask:mergeUndo -->
     **Merge the undo fix to staging?**
     I'd merge: both reviews are clean.
     1. Merge it (recommended)
     2. Hold
     <!-- /ask -->
     ```

     The same id later replaces the ask; `<!-- ask:mergeUndo closed -->` withdraws it; no list means
     an answer in words. Fenced code asks nothing. Any other message leaves it open. An answer is an ordinary
     message of yours with the question, your choice and `<!-- ask:mergeUndo answered:<message id> -->` at a
     line's end, which is what closes it: an ask can stay too long but never vanish. The web chat and the
     official iOS app hide the comment; `(ask:mergeUndo)` typed at a line's end counts too.
     The panel over the message box shows one question at a time. A lone ask sends as you pick while
     the message box is empty; otherwise a pick only marks, so it can change first. Digits pick (⌥ with a digit while typing), as they do for a bot's own question, only while the chat shows and has
     the focus or nothing does, and only for a choice wholly on screen: for one scrolled away the first press
     scrolls the choices into view instead (`chatKeys.ts`, also in the Inbox and on the Workflows page). A skipped ask stays open and is passed over by
     "next" until the app reloads; with every one skipped the panel folds to a line, and opens again on a
     press or a new ask. Looking at skipped ones changes nothing: what was written for one stays out of a send, over a
     reload too, until you pick, write or press **Use this answer**. There is one Send, the message box's, and its
     label is what its next press sends: "Send 2 answers" first, with "your message stays here" beside it (under it
     where it is narrow) when the box holds anything, and then the same button reads "Send message". They are always two
     messages, never one: the answers in the order asked, each with its files, and the box as an ordinary message, a slash
     command too. Enter, ⌘Enter and the button send the same from the box, a field for words or the chat, folded panel or not
     (`submitComposer`, `useSendAskPicks.ts`, `AskSendLabel.tsx`), and the setting for which key sends holds in all of them. Any other way to send,
     as from a citation's comment or into a new thread, sends the message alone, on whatever key. A held key
     or a double-click sends one of the two, and a press that ends once the button says something else sends nothing (`pressOnce.ts`, `data-sends`). As the answers go the box keeps its text, files and caret, and takes the focus if it
     was in the panel. ⌘Enter goes on to the next thread only with nothing filled in left here, so with a message in the box
     it stays, and its next press sends that and goes on, though the bot is at work on the answers by then. In a field Enter goes to the next question while one is left. Words
     count as an answer as they are typed; a skipped ask's don't, and adding a file accepts none. Answers always queue behind a running turn,
     whatever a plain message does then, and "Waits its turn" stands by the button. While an approval, a provider's question or a
     queued message's edit is up, the panel folds and answers wait. While Send has a label its keys never send a queued message. No key sends a
     queued message while the chat is hidden or something beside it has the focus.
     **Answer with my message** moves the box's text and files into the open question's words, and **Put my message back** undoes
     it while the answer is exactly as the move left it (`askFromMessage.ts`). It moves nothing, and says why, while a file or dictation is still arriving,
     when the files don't fit, or when the box holds a chip words can't carry: a thread, terminal, review, page or reply reference.
     A file that can't be uploaded or an ask that changed stops all the answers, and the panel says why. As their turn to send comes, behind any message of
     yours still going out, the asks are read again (for up to 10 seconds), and if one changed or closed meanwhile nothing is sent: the panel keeps showing its answer, to
     copy or dismiss, or with **Put in message box** to get its words and files back. Two devices that answer the same ask within those seconds can still both reach the bot, as the
     server takes no conditional message; the first counts. A sent answer shows as "Sending your answer…" until the
     conversation holds it. One still in the queue can be sent now, moved or removed but not edited; removed, its
     question comes back with the pick, words and files as they were. So
     does one whose answer you sent into a running turn and then stopped before the bot read it.
     Once the bot has said something after it, the panel lets go of the answer, so a rewind brings it back in the box
     alone. No text from the message box answers an ask: a
     pasted, recalled or restored message loses its hidden answer comments as it goes (only `(ask:<id>)`, which you
     can see, still counts). **Answer in
     words** is the last choice, with the next number, and opens a field that takes pasted, dropped and picked files, which go out as attachments named
     under their question; one that can't be uploaded stops the send. **Back to choices** or Escape closes the field:
     what is in it stays a draft but answers nothing. Picks, words and files outlast a switch of question or thread, and a
     reload (`askPanelStore.ts`; words whose file didn't, or that a build up to 09af004f820 saved unsettled, answer nothing until you accept them, and nor does a choice they had replaced), each for its question as it was asked: once that changed or closed, they show as not
     sent. An answer not sent yet marks its thread's row as a draft, like a message in the box, and the row's **Discard
     draft** drops both, with one Undo (`askDrafts.ts`).
     **Show in chat** goes to the question in the conversation, however far back, and **Explain** asks the
     bot about it in a side chat, where nothing answers or closes the ask. While the panel is open the
     chat shows an open ask as its question alone and an answered one with your answer; **Show reason and choices**
     (**Show full text** when only answered ones are shortened) opens the rest, and with the panel folded the chat has it all. After a send: a tick, then the next thread that needs you,
     with the side panels closed, or "All clear".
     Workflows counts the open questions and the runs paused for a person on every connected
     machine, for runs tagged `space:<name>` (the Space's name in lower case with dashes, or the tag
     in its settings). Untagged runs, and tags no Space has, are the default Space's. "+" after the count means older
     waiting runs a machine reports without saying whose they are. A machine that can't be reached keeps what
     last waited there in the count and its threads' open asks in the list, a restart included; answering
     one says that nothing was sent. It opens Workflows on Needs you with only this Space's
     runs, one machine at a time, with a button for each. An open question of a run tagged
     `thread:<thread id>` on the thread's own machine also shows over that thread's message box, under any
     asks, with **Open** to answer it there; the thread doesn't need you for it. A run that waits marks its Space's dot too.
     Images and files a run's question or agent links open in the app from the machine they are on, or
     download, with any Space; a file with no viewer opens its right-click menu.
     **Ask about this** (A) on a run's question opens the thread of its latest finished agent beside the
     question, or over it in a narrow window, with the message box ready. Asking there answers nothing and
     changes no run: while it is open, numbers, Enter, J and K do nothing outside a field, and Escape goes back.
     A run with no agent thread, or one not read yet, has no button. When the run goes on to its next
     question, the open thread says it may not be this question's, and the button opens the new question's.
     The official server accepts an answer to a question another device just answered, and drops it. So the
     app reads the run after each answer, also after one whose request failed: it says "Sent" until the run is seen
     to go on with yours, then "Answered", and says when it wasn't used or couldn't be confirmed. Until it knows, the
     question takes no second answer, in any view (`workflowDecisions.tsx`). An answer or reason that no run used
     stays under the list, to copy or dismiss, once its question closed. Reloading forgets them.
     A question's choices are one full-width row each (`choiceRow.tsx`, the ask panel's look), with the whole name
     and description; more than fit scroll above the reason. A clicked choice stays on its question, marked, until
     **Next** (J) or a pick in the list, so a second click can't answer the next run, nor in **All runs** the same
     run's next question, which Next shows first; one confirmed by key moves on. The keys that decide work only while the choices show, and never from a field, a menu, a linked item or
     with a thread open.

   - In a run, the picked agent step shows its own chat under its head, message box included, where the run has
     room (`WorkflowStepChat.tsx`): 672 by 520 pixels. Narrower or lower, it is upstream's excerpt and button. The steps
     and the chat then scroll apart. Nothing about picking a run or step puts the cursor in the box, and a chat loads
     only once a step was rested on, and never under an item opened over the run, where it would mark a reply as read. From a click in the chat until Escape or a press elsewhere, its keys are its own,
     also when its focus is lost: a number and Enter there never answer the run's question. While you are in a chat or the pointer
     is over it, a step that starts doesn't replace it, and a question the run comes to ask waits above
     the run behind **Go to decision**. The result shows above the chat only where the chat doesn't say it.
   - **All runs** leaves out runs tagged `helper` until **Show N helper runs** at the list's end. One that asks a question, or that
     is paused or stopped, itself or in a run it started, always shows. The counts leave out what isn't listed.

   - One press acts once, in every window: the second click of a double-click, or a key still held, does nothing
     where either press is on a button or place marked `data-acts`: whatever answers, approves, sends, stops or
     removes, in upstream's views too (`pressOnce.ts`). Other buttons take both clicks. A
     held key also does nothing anywhere once the focus has moved, as into a menu it opened. No timer: the
     browser counts the clicks, so two taps on a touch screen too slow for it count as two. The lint rule
     `t3code/acting-buttons-are-marked` fails on a button without the mark whose words or handler say it acts, and a
     command in `actingCommands.ts` run from an unmarked button throws in development and tests. After an
     upstream merge, mark what the rule reports.

   - A workflow step's thread you wrote in lists as any other, with its workflow's name on the row, in every
     mode; the other steps stay hidden. `writtenSteps.ts` clears the shell's step mark where the web
     reads a machine's threads, so the contract's rule stays upstream's. A server sends only its newest
     settled steps, so an old settled one leaves the list there.

   - Artifacts: the pages, plans and images your bots make, with every version of each. Its row is
     under Projects in the Inbox's places, or under Board with Spaces off, and its number is how
     many changed since you last looked on this device (what a machine had when the page first
     listed it counts as seen). The list follows the active Space, where one goes by its bot's
     project (the folder of its name beside `.artifacts`), and by default the default Space. It has
     its own search, filter by bot and keys: ↑ ↓ and Return, ⌘↑ and ⌘↓ for either end, ⌘F, ⇧⌘[ and
     ⇧⌘] between open ones and Escape back. Each machine lists its own in
     `.artifacts/index.json` beside the folder its `~/.t3/board.json` names, read every 30 seconds
     while the window shows; an entry the app can't read whole is left out. An open artifact shows the version it
     opened on until you pick another; an older one offers **Show the latest** and **Restore this
     version**, which asks its machine to add that version again as the newest (hidden without
     write access). HTML runs in the app's isolated page frame, so text selected in it can't be
     quoted: **Ask about this version** puts a link to it in its thread's message box instead,
     while text selected in a Markdown one can be cited there. **Copy link** gives
     `t3-artifact://<environment>/<desk>/<slug>/<n>` (the latest without `<n>`), which opens in the
     app from a thread or an ask.
   - Settings → Scheduled tasks: each task's Delivery (Silent, Updates only, Always) is stored as a
     trailing `[t3-delivery: <mode>]` on its prompt, on a line of its own or after its last words, which the agent reads and the app hides.
     Silent and Updates only skip the "Thread completed" notice for that task's runs on this Mac;
     failures, approvals and questions still notify. Unmarked tasks notify as before.
     The Board's Jobs view, and the Scheduled jobs strip at the bottom of All (open while a job
     fails), list every connected environment's tasks, failed first, with Delivery, Run now and
     Edit; the bot filter narrows them to that desk's projects.
   - Thread details limits for CLIProxyAPI threads (official since 0.1.12) come from Settings →
     Usage Providers; the hub's URL there must use the same host and port as the provider's base
     URL, or the pane says "Unavailable".

   - Settings → Labs → Customizations → "Dotted usage charts" (on by default, saved per device):
     off draws the Usage page's charts and every limit meter as plain fills.

To update later, run `t3-fork-update` again. Options: `-y` skips the quit question, `--force`
reinstalls the current release, `--setup-signing` creates and trusts the local code-signing
certificate (once per Mac), and `--resign` re-signs the currently installed app without downloading.

## Rules

- Each new stable tag (`vX.Y.Z`) is merged into `josh/patches`, so it stays fast-forwardable: take
  upstream's code and put the fork's change back on top.
- When upstream ships an equivalent change, the patch is dropped in favour of the official one.
- Patches stay small and client-only. Anything needing server or protocol changes is not carried.
- Larger fork-only features live in `apps/web/src/fork/` and `apps/desktop/src/fork/`; upstream
  files get only short glue edits, so a merge conflicts in a few lines at most.
- Checks: every pull request into `josh/patches` gets types, lint, format and all web tests from
  `.github/workflows/fork-checks.yml`, on GitHub's free runners. For a branch without a pull request,
  or only some tests: `gh workflow run fork-checks.yml -R andromidasj/t3code -f ref=<branch>
  [-f tests='src/fork/Inbox.browser.test.tsx -t "typed reply"']`.
- Builds: push tag `fork-<version>-<n>` (e.g. `fork-0.1.9-1`); `.github/workflows/fork-desktop-mac.yml`
  attaches an unsigned Apple Silicon DMG to a release. The app has no update feed.
- Install or update on the Mac: `fork/t3-fork-update` (quits T3 Code, installs the latest fork release,
  clears quarantine, signs locally with `T3 Code Fork Local Signing` if set up, reopens). The app
  can't self-update: macOS updates need an Apple-signed build.

## Credits

The Usage page, its Limits tab, the details card's meters and the limits in the model picker come from
[Better T3](https://github.com/paolo-auletta/better-t3) by paolo-auletta (branch `my-frontend`, commit
`6563db03`), used under its MIT License, the same text as this repository's [LICENSE](LICENSE). What the
fork does differently: a limit past its reset or not read for an hour never passes for a real number,
Antigravity's and Cursor's separate allowances are forecast apart, forecasts are labelled as estimates,
and nothing on the page moves while it is idle.

## Patches

Base: `v0.1.18`. Every patch is kept: v0.1.18 still turns off macOS cursor auto-hide and has no
Thread details open-by-default setting, right panel tab shortcuts, single-tilde opt-out for
assistant Markdown, swipe-navigation toggle, background-thread nesting, routine-turn folding,
per-task scheduled notifications or cross-environment side-panel tabs. v0.1.17 quiets a scheduled
check that ends with no reply (#53006); delivery modes still quiet runs that do reply. Its
environment filter in the project menu (#25069) is hidden with that menu while Spaces are on.
The composer's mention parser moved to `@t3tools/client-runtime` (#58484); `@` project mentions
and board links plug into it through a small extension hook there. Labs now asks once per device
before showing its settings, the fork's included.

v0.1.18 opens a chat's file link in a dialog over the chat (#63563), with "Open in panel" in it; the
"Open file links in" setting puts them back in the side panel. The fork uses it as it is, also for a
thread beside the Inbox's list and for another machine's thread in the side panel. An ask's own file
links keep opening as tabs beside it. The composer's question drawer, which the status pill replaces,
stays out. Contracts have no barrel any more (#64051): import from `@t3tools/contracts/<module>`.

#64462 is backported because v0.1.18 ships Electron 44.13.3, which can crash the window when a size
container sits inside a `content-visibility: auto` row. Drop the backport once the stable contains
#64462, but keep `container-unskipped` on the Board answer box (`fork/BoardItemAnswer.tsx`), which a
pull request comment with a Board card draws inside such a row.

Two patches are ported from [Better T3](https://github.com/paolo-auletta/better-t3) (branch
`my-frontend`, commit `6563db03`) by Paolo Auletta, under its MIT license, the same text as this
repo's [LICENSE](LICENSE):

- Canceling a voice recording of 10 seconds or more asks first: Esc, a Cancel or close button,
  discarding the open draft, leaving a queued message's edit, and dismissing a failed transcription
  that kept its audio. Enter discards; Esc keeps the recording, which goes on while the question is
  up, and holding or double-pressing Esc never discards it.
  Leaving the page an editor sits on still drops its recording, as before; a chat draft's carries on.
  Not covered yet, and still dropped without asking: dismissing an agent's question, a citation's
  own comment, a failed recording left behind by updating a queued message or by recording
  somewhere else, a pull request code tab's Resolve and Hide whitespace, and changing where
  transcription runs.
- With the sidebar closed, its button counts the threads that need you (as Needs you lists them,
  plus guest requests) or that failed or finished unseen, and its tooltip and label say which. A
  bot's lane counts only while it waits on you; settled, snoozed and open threads never do.

The Better T3 usage views replace upstream's `components/usage/` page, so on a version move take
upstream's data changes (`usageLimits.ts`, `usageMerge.ts`, `state/usage.ts`) and keep the fork's drawing.
Three small additions of ours live there: `LimitAccount.workspaceId`, `unreadLimitAccounts`, and
`useUsage` asking only the selected environments for the forecast.
`state/limitHistory.ts` is started a minute after launch by `fork/limitHistoryRecorder.ts` and keeps at
most 64 series in local storage. Mobile keeps upstream's screens.

| Patch                                                       | Upstream                   | Drop when                               |
| ----------------------------------------------------------- | -------------------------- | --------------------------------------- |
| Restore macOS cursor auto-hide while typing                 | reverts part of c2d44a312c | upstream hides the cursor while typing  |
| "Open in new threads" setting for Thread details            | PR #51794                  | a stable release includes the setting   |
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
| Spaces sidebar                                              | none (fork-only)           | upstream ships sidebar spaces           |
| Spaces swipe-back and slide polish                          | none (fork-only)           | the Spaces patch is dropped             |
| Keep bot turns with questions or new handoffs open          | none (fork-only)           | the folding patch is dropped            |
| Projects & bots in `@` mentions; hide files                 | none (fork-only)           | upstream mentions projects with `@`     |
| Keep sidebar background native under Spaces                 | none (fork-only)           | the Spaces patch is dropped             |
| `@` project mentions as one chip with their icon            | none (fork-only)           | the `@` mentions patch is dropped       |
| Setting to turn off swipe back/forward                      | PR #28370                  | upstream makes the swipe optional       |
| Only bot lanes nest under a parent                          | none (fork-only)           | the sidebar filter patch is dropped     |
| Per-thread nest-under-parent placement override             | none (fork-only)           | the sidebar filter patch is dropped     |
| Hide the Space dots with one Space; New Space in •••        | none (fork-only)           | the Spaces patch is dropped             |
| Running threads pill in the sidebar's title row, by machine | none (fork-only)           | upstream shows running threads          |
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
| Inbox per Space: main-panel list, ask view over its thread  | none (fork-only)           | the Board patch is dropped              |
| Inbox layout setting: Split beside the list, or Full        | none (fork-only)           | the Board patch is dropped              |
| Inbox stands in for the Board in Inbox view                 | none (fork-only)           | the Board patch is dropped              |
| Inbox mode: flat places over Threads, no Home or Board      | none (fork-only)           | the Board patch is dropped              |
| Needs you lists threads waiting on you, from thread state   | none (fork-only)           | the Board patch is dropped              |
| Space dots, one Space per swipe, Inbox Filter menu          | none (fork-only)           | the Spaces patch is dropped             |
| Artifacts page: bots' pages and plans, with their versions  | none (fork-only)           | T3 lists what agents made               |
| `check:changed` compares with josh/patches by default       | none (fork-only)           | the fork's main tracks upstream         |
| Fork checks on GitHub for pull requests into josh/patches   | none (fork-only)           | upstream's CI covers the fork           |
| Shorter details card; Usage limits and Context start on     | none (fork-only)           | upstream ships a card this short        |
| Side panel menus list only what can open                    | none (fork-only)           | upstream hides what can't open          |
| A waiting thread's row says what it waits for               | none (fork-only)           | the Inbox patch is dropped              |
| One status pill above the message box; an error shows once  | none (fork-only)           | upstream shows one status here          |
| Ask before discarding a recording of 10 s or more           | Better T3 (MIT)            | upstream confirms a long cancel         |
| Closed sidebar's button counts what needs you               | Better T3 (MIT)            | upstream shows a count there            |
| Usage page, limit views and meters from Better T3           | better-t3 `6563db03`       | upstream ships limit forecasts          |
| Threads are the inbox, a switch per Space                   | none (fork-only)           | the Spaces patch is dropped             |
| Backport: rows no longer crash the desktop window           | PR #64462                  | the stable contains #64462              |

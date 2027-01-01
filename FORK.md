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

Before switching permanently, test answering an ask, Spaces, thread groups and undo, remote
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
   - Settings → Labs → Customizations:
     "Collapse routine bot updates" (on by default) folds routine agent-to-agent turns (replies
     starting with 🤖 or `FYI:`, or short "nothing new" acks) and non-`Always` scheduled check-ins
     into one "Bot activity" strip; running, failed, waiting, 👉/⚠️, `?`, embedded Markdown image,
     visual and substantive agent handoff turns stay open at any position.
     "Hide workspace files from @ mentions" (on by default) leaves files and folders out of
     that menu and skips their search; threads, machines and models stay.
     "Disable swipe-to-navigate back/forward" (on by default) stops two-finger sideways swipes
     from going back or forward and showing the arrow; the shortcuts and header arrows still
     work, and swipes still switch Spaces. Either way, a swipe over the Spaces never goes back or
     forward: upstream leaves anything that scrolls sideways alone.
     "Open other machines' threads in the side panel" (on by default): a plain click on a chat link
     to a thread of another machine this client is connected to opens it beside the open thread, as a live, writable tab named
     with that machine's label; ⌘/Ctrl or a middle click opens it full screen. Off swaps the two. Links to this machine's
     threads open as upstream does. Such a tab keeps the thread's own right panel, since the open thread's file, diff and terminal
     tabs are another machine's: its tool diffs, file links and its own lanes open there, with
     the thread full screen, and its shell-command buttons are hidden. Threads on environments this
     client is not connected to still open read-only, and connecting from that tab turns it into
     the live one in place.
     "Right panel size keys" set the open right panel (thread, pull requests, issues) to
     2/3, 1/2 or 1/3 of the space beside the sidebar: ⌘⌃⌥⇧4, 5 and 6 by default, numpad digits
     too. Click one to record another key; Backspace clears it. They do nothing while the panel
     is maximized, and the panel's own limits still apply (the chat keeps 360px).
     "Dotted usage charts" (on by default) draws the Usage page's charts and every limit meter in dots;
     off draws them as plain fills. All of these are saved per device.
   - Settling a thread settles the lanes it launched at any depth, from every place the app settles (the Settle
     button, settle-and-advance, the thread menu, drag to Settled, the keyboard shortcut); one
     Undo restores them all. Settling never stops a lane: one still running keeps running
     and settles once its run completes cleanly, taking its own cleanly finished lanes with it; a toast says how
     many will. If it ends up waiting on you, with an open ask in its messages too, or its run fails or is stopped, it
     stays open. Writing in it, pinning, snoozing or moving it, unsettling the parent, or the settle's Undo
     cancels that. The app does this, not the server, so it happens only while T3 Code is open
     on this Mac: the pending settles are kept on this Mac, and lanes that finished while it was
     closed settle when it next opens. Lanes waiting on you stay open, and a toast says how
     many. A lane you pinned, snoozed or wrote in stays put, and so do its lanes. Settling over MCP
     (`t3_thread_organize`) settles only that thread. Upstream's delegated tasks, a provider's own subagents, side chats and
     workflow steps stay inside their thread. A lane's launcher is known from `delegatedFrom`, its lineage or, for
     `t3_thread_launch` and `create_threads`, the sender of its first message, which the app reads once per
     lane, two at a time, and keeps (`launcherCache.ts`).
   - While any thread is running on any connected machine, a small pill with a spinner and the count shows at
     the right end of the sidebar's title row (in a narrow desktop window's sidebar "T3 Code" makes
     room for it; the back and forward arrows stay); click it for the running threads grouped by machine
     (bots' background lanes tagged Background), and click a row to open that thread. It hides when
     nothing runs.
   - Spaces: the sidebar shows one Space at a time: its own projects
     (each project is in exactly one; new and unassigned ones land in the default Space)
     and the threads delegated, spawned or launched from them, across environments. Switch with the dots above Settings (shown once there are two Spaces: the shown
     one filled, an amber mini-dot where something waits on you; the Space's name flashes as it changes), a
     two-finger sideways swipe (the Spaces sit side by side in a sideways scroller, `SpacePager`,
     so the page stays under the fingers and the browser settles it, off the main thread. It
     reaches one Space either way per swipe; too short a swipe comes back. The search, the dots
     and the chat stay put; the chat follows 80 ms after the page rests, so swiping straight on
     skips the chats between. While search lists threads it holds still), or
     Ctrl+1 to Ctrl+9. Switching opens the thread last open in that Space (kept on this
     Mac) while it is still live and still in it, else keeps the open chat; opening a thread from
     elsewhere shows its Space and becomes that Space's last thread. The ••• next to the Space's
     name edits its name, icon, tint, projects, order and default, deletes it (its toast has
     Undo), and has New Space (so does Settings, Labs, Customizations).
     Spaces replace upstream's project menu with its environment filter, and are saved on this Mac only.
   - Every Space's threads are its inbox, whatever an older build saved of its Board, Inbox
     or per-Space switch (`forkSettings.ts` writes `threadsInbox: true` on every stored Space, so going back to such a build keeps the mode).
     Bots' old `t3-board://` links show their label as text (`oldBoardLinks.ts`).
   - Threads are the inbox: under a Space's name come **Workflows** with its count, **Artifacts**,
     then one list, with headings only for thread groups. Pinned threads lead it in the order of the pins, and one pinned
     thread takes its whole group along. Then groups and ungrouped threads together, the one with the oldest wait on top,
     with what they wait for on the row; then those with nothing waiting. Inside a group what needs you comes first too. A
     folded group shows how many questions wait in it. ⌘1–9 number the rows from the first, and "next" opens a
     folded group rather than pass one over. Waiting, Working, Snoozed and Settled stay folded at the bottom, a pinned or
     grouped thread at work included, whose place waits for it. The open thread's row and its group
     hold their place until you leave it, or pin or regroup it. Nothing is reordered by hand there.
     With nothing listed and threads only in those sections, the list says "Inbox zero" over a
     mountain scene that follows the time of day, with how many threads settled today.
     A thread needs you for an open ask, a pending approval or question, a failed run, or an unread
     reply in a thread you started or wrote in, whoever started it. Reading clears only the last; snoozing or settling
     clears all. A bot's thread hides by who reads it: one that another thread launched, delegated or runs
     as a workflow step lists only while it has an ask or a request, in its launcher's
     Space, or in its own project's once it is in a thread group (the server may group it with its launcher), pinned or written in;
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
     A thread you have read, with nothing for you, that waits on someone else sits under Waiting: a folded section with a
     count, above Working, each row saying what it waits on and since when. A wait is a watched pull request still open (its
     checks at work or done, the thread's own or one a lane of its watches), a run tagged `waiting` and `thread:<its id>`, whose title says what for, or a mark in a message:

     ```
     <!-- wait:beaconRules slack:<link> until:2026-01-09 Robin, the beacon rules -->
     ```

     The words are what the row shows; `until` and the link can be left out. The same id later replaces the wait and
     `<!-- wait:beaconRules closed -->` ends it; only the thread's own bot counts, fenced code doesn't. The wait to check first shows on the row
     and all of them in its hover card. A wait holds through its `until` day, or 2 working days (weekends skipped, holidays not)
     from the run's start, the latest mark, or the later of a watch's start and the thread's last reply. Past it the thread lists
     again as Overdue, which "next" and the counts pass over. T3 Code settles a thread quiet for 7 days (a setting of its
     own) and knows no waits, so one with a later `until` is under Settled by then. A reply, ask or failed run lists it again too, and its
     own work at once puts it under Working (`threadWaits.logic.ts`, `threadAsks.logic.ts`).
     A background command that waits on you, such as a sign-in, counts until you write after it was marked
     and a run starts after that; then it reads as plain background work (`spentUserActions.ts`). A thread's row doesn't say which run took which message, so one still
     queued, taken back, or sent into a run at work leaves it counting until your next message starts a run. The server
     dates a mark once, so a later run marking the same command again, never cleared, doesn't count anew.
     Asks come from the messages alone, read again when a thread moves (two at a time, unsettled threads only) and kept on this Mac for the next launch:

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
     scrolls the choices into view instead (`chatKeys.ts`, also on the Workflows page). A skipped ask stays open and is passed over by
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

   - A workflow step's thread you wrote in lists as any other, with its workflow's name on the row; the other steps stay hidden. `writtenSteps.ts` clears the shell's step mark where the web
     reads a machine's threads, so the contract's rule stays upstream's. A server sends only its newest
     settled steps, so an old settled one leaves the list there.

   - Artifacts: the pages, plans and images your bots make, with every version of each. Its row is
     under Workflows, and its number is how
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
   - Thread details limits for CLIProxyAPI threads (official since 0.1.12) come from Settings →
     Usage Providers; the hub's URL there must use the same host and port as the provider's base
     URL, or the pane says "Unavailable".

To update later, run `t3-fork-update` again. Options: `-y` skips the quit question, `--force`
reinstalls the current release, `--setup-signing` creates and trusts the local code-signing
certificate (once per Mac), and `--resign` re-signs the currently installed app without downloading.

## Rules

- Each new stable tag (`vX.Y.Z`) is merged into `josh/patches`, so it stays fast-forwardable: take
  upstream's code and put the fork's change back on top.
- When upstream ships an equivalent change, the patch is dropped in favour of the official one.
- Patches stay small and client-only. Anything needing server or protocol changes is not carried.
- Larger fork-only features live in `apps/web/src/fork/`; upstream
  files get only short glue edits, so a merge conflicts in a few lines at most.
- Checks: every pull request into `josh/patches` gets types, lint, format and all web tests from
  `.github/workflows/fork-checks.yml`, on GitHub's free runners. For a branch without a pull request,
  or only some tests: `gh workflow run fork-checks.yml -R andromidasj/t3code -f ref=<branch>
  [-f tests='src/fork/Spaces.browser.test.tsx -t "every Space"']`.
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
assistant Markdown, swipe-navigation toggle, routine-turn folding, per-task scheduled notifications or cross-environment side-panel tabs. v0.1.17 quiets a scheduled
check that ends with no reply (#53006); delivery modes still quiet runs that do reply. Its
environment filter in the project menu (#25069) is hidden with that menu, which Spaces replace. Labs now asks once per device
before showing its settings, the fork's included.

v0.1.18 opens a chat's file link in a dialog over the chat (#63563), with "Open in panel" in it; the
"Open file links in" setting puts them back in the side panel. The fork uses it as it is, also for
another machine's thread in the side panel. An ask's own file links open as tabs beside it. The composer's question drawer, which the status pill replaces,
stays out. Contracts have no barrel any more (#64051): import from `@t3tools/contracts/<module>`.

#64462 is backported because v0.1.18 ships Electron 44.13.3, which can crash the window when a size
container sits inside a `content-visibility: auto` row. Drop the backport once the stable contains
#64462.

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
- With the sidebar closed, its button counts the threads that need you (as the sidebar lists them,
  plus guest requests), your own failed ones until settled, and its tooltip and label say which. A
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
| Collapse routine bot updates in threads                     | none (fork-only)           | upstream folds agent-to-agent turns     |
| Scheduled task delivery modes                               | none (fork-only)           | upstream ships per-task notify modes    |
| A Space also lists the threads its threads launched         | none (fork-only)           | upstream scopes lanes with their parent |
| Spaces sidebar                                              | none (fork-only)           | upstream ships sidebar spaces           |
| Spaces swipe-back and slide polish                          | none (fork-only)           | the Spaces patch is dropped             |
| Keep bot turns with questions or new handoffs open          | none (fork-only)           | the folding patch is dropped            |
| Keep sidebar background native under Spaces                 | none (fork-only)           | the Spaces patch is dropped             |
| Setting to turn off swipe back/forward                      | PR #28370                  | upstream makes the swipe optional       |
| Hide the Space dots with one Space; New Space in •••        | none (fork-only)           | the Spaces patch is dropped             |
| Running threads pill in the sidebar's title row, by machine | none (fork-only)           | upstream shows running threads          |
| Only fold explicitly routine bot turns & keep images        | none (fork-only)           | the folding patch is dropped            |
| Settling a parent settles its background lanes              | none (fork-only)           | the Spaces patch is dropped             |
| Running lanes settle when done (app must be open)           | none (fork-only)           | the Spaces patch is dropped             |
| Click opens other machines' threads in the side panel       | none (fork-only)           | upstream shows other envs in the panel  |
| Require `~~` for strikethrough (disable single-`~` `<del>`) | none (fork-only)           | upstream sets `singleTilde: false`      |
| Keys that size the right panel to 2/3, 1/2 or 1/3           | none (fork-only)           | upstream ships panel size shortcuts     |
| Space dots, one Space per swipe                             | none (fork-only)           | the Spaces patch is dropped             |
| Artifacts page: bots' pages and plans, with their versions  | none (fork-only)           | T3 lists what agents made               |
| `check:changed` compares with josh/patches by default       | none (fork-only)           | the fork's main tracks upstream         |
| Fork checks on GitHub for pull requests into josh/patches   | none (fork-only)           | upstream's CI covers the fork           |
| Shorter details card; Usage limits and Context start on     | none (fork-only)           | upstream ships a card this short        |
| Side panel menus list only what can open                    | none (fork-only)           | upstream hides what can't open          |
| A waiting thread's row says what it waits for               | none (fork-only)           | the Spaces patch is dropped             |
| One status pill above the message box; an error shows once  | none (fork-only)           | upstream shows one status here          |
| Ask before discarding a recording of 10 s or more           | Better T3 (MIT)            | upstream confirms a long cancel         |
| Closed sidebar's button counts what needs you               | Better T3 (MIT)            | upstream shows a count there            |
| Usage page, limit views and meters from Better T3           | better-t3 `6563db03`       | upstream ships limit forecasts          |
| `@` menu can leave workspace files out                      | none (fork-only)           | upstream has a setting for it           |
| Threads are the inbox, in every Space                       | none (fork-only)           | the Spaces patch is dropped             |
| Backport: rows no longer crash the desktop window           | PR #64462                  | the stable contains #64462              |

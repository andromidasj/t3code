// The synthetic world's projects and threads, as plain data: the browser tests' fake environment
// (fakeWorld.ts) and the real server that scripts/verify-built-app.ts seeds both build from it.
// Everything here is invented. This repository is public, so keep it that way.

export const WORLD_PROJECTS = {
  harbour: { id: "project-harbour", title: "harbour-hub" },
  tides: { id: "project-tides", title: "tide-tables" },
  bakery: { id: "project-bakery", title: "bakery-hub" },
  oven: { id: "project-oven", title: "oven-timer" },
  library: { id: "project-library", title: "library-catalogue" },
  reading: { id: "project-reading", title: "reading-room" },
} as const;
export type WorldProjectKey = keyof typeof WORLD_PROJECTS;

/** `done` is read, `reply` finished since the user last looked, `settled` is put away. */
export type WorldThreadState =
  | "done"
  | "reply"
  | "working"
  | "approval"
  | "question"
  | "failed"
  | "settled"
  | "snoozed";

export interface WorldPullRequest {
  readonly repository: string;
  readonly number: number;
  readonly title: string;
  readonly state: "open" | "merged" | "closed";
  readonly checks: "passing" | "failing" | "pending" | null;
  readonly review?: "approved" | "changes-requested" | "review-required";
  readonly draft?: boolean;
  readonly conflicting?: boolean;
  readonly additions: number;
  readonly deletions: number;
  /** The thread reviews this pull request rather than writing it. */
  readonly reviewed?: boolean;
}

export interface WorldTurn {
  readonly user: string;
  readonly assistant: string;
}

export interface WorldThread {
  readonly id: string;
  readonly title: string;
  readonly project: WorldProjectKey;
  readonly state: WorldThreadState;
  /** How long before the world's `now` it last moved. */
  readonly minutesAgo: number;
  /** The thread that delegated this one, in the same project. */
  readonly parent?: string;
  /** The thread that launched this one over MCP, from any project. */
  readonly launchedBy?: string;
  readonly model?: "claude";
  readonly pinned?: true;
  readonly branch?: string;
  readonly pullRequests?: ReadonlyArray<WorldPullRequest>;
  /** The question or command it waits on, for `question` and `approval`. */
  readonly waitsOn?: string;
  /** Its conversation; a short one is written from the title when absent. */
  readonly turns?: ReadonlyArray<WorldTurn>;
}

const HARBOUR_REPO = "example-harbour/harbour-hub";
const TIDES_REPO = "example-harbour/tide-tables";
const BAKERY_REPO = "example-bakery/bakery-hub";
const LIBRARY_REPO = "example-library/catalogue";

const HARBOUR: ReadonlyArray<WorldThread> = [
  {
    id: "harbour-desk",
    title: "Harbour desk ⚓",
    project: "harbour",
    state: "done",
    minutesAgo: 4,
    pinned: true,
    model: "claude",
    turns: [
      {
        user: "What is left before the spring opening?",
        assistant:
          "Three things are left:\n\n1. **Berth calendar**: the week grid works, old bookings still need moving.\n2. **Winter storage invoices**: ready to send once you pick a due date.\n3. **Tide alerts**: small boats get a warning two hours before low water.\n\nThe first two each need one answer from you.",
      },
      {
        user: "Start on the visitor map as well, but keep it small.",
        assistant:
          "Started. The first version shows free moorings by boat length:\n\n| Pontoon | Free | Longest boat |\n| --- | --- | --- |\n| A | 4 | 9 m |\n| B | 1 | 12 m |\n| C | 0 | 15 m |\n\nIt reads the same table as the calendar, so nobody types a booking twice.",
      },
    ],
  },
  {
    id: "berth-calendar",
    title: "Berth booking calendar",
    project: "harbour",
    state: "working",
    minutesAgo: 2,
    branch: "feature/berth-calendar",
    pullRequests: [
      {
        repository: HARBOUR_REPO,
        number: 41,
        title: "Add the berth booking calendar",
        state: "open",
        checks: "pending",
        review: "review-required",
        additions: 1240,
        deletions: 88,
      },
    ],
    turns: [
      {
        user: "Build a calendar where the harbour office can see and move berth bookings.",
        assistant:
          "I split it into five pieces and handed each to its own thread:\n\n- the week grid\n- moving the old bookings over\n- the double-booking rule\n- importing the paper logbook\n- the confirmation emails\n\nThe grid is the longest one. I will put the pieces together as they land.",
      },
      {
        user: "Can a booking span two berths? The big ketch needs both.",
        assistant:
          'Yes. A booking now holds a list of berths instead of one:\n\n```ts\ninterface Booking {\n  readonly boat: string;\n  readonly berths: ReadonlyArray<string>; // ["B4", "B5"]\n  readonly from: string;\n  readonly to: string;\n}\n```\n\nThe grid draws it as one block across both rows.',
      },
    ],
  },
  {
    id: "calendar-grid",
    title: "Build the week grid",
    project: "harbour",
    state: "working",
    minutesAgo: 1,
    parent: "berth-calendar",
  },
  {
    id: "calendar-migrate",
    title: "Move the old bookings into the new table",
    project: "harbour",
    state: "approval",
    minutesAgo: 9,
    parent: "berth-calendar",
    waitsOn: "node scripts/move-bookings.ts --from old --to new",
  },
  {
    id: "calendar-rule",
    title: "Decide what happens on a double booking",
    project: "harbour",
    state: "question",
    minutesAgo: 14,
    parent: "berth-calendar",
    waitsOn: "Two boats booked berth B4 for the same night. Who keeps it?",
  },
  {
    id: "calendar-logbook",
    title: "Import the paper logbook",
    project: "harbour",
    state: "failed",
    minutesAgo: 33,
    parent: "berth-calendar",
  },
  {
    id: "calendar-emails",
    title: "Write the confirmation emails",
    project: "harbour",
    state: "done",
    minutesAgo: 48,
    parent: "berth-calendar",
  },
  {
    id: "calendar-review",
    title: "Review: week grid keyboard support",
    project: "harbour",
    state: "done",
    minutesAgo: 21,
    parent: "berth-calendar",
    model: "claude",
    pullRequests: [
      {
        repository: HARBOUR_REPO,
        number: 41,
        title: "Add the berth booking calendar",
        state: "open",
        checks: "pending",
        review: "review-required",
        additions: 1240,
        deletions: 88,
        reviewed: true,
      },
    ],
  },
  {
    id: "winter-storage",
    title: "Winter storage invoices",
    project: "harbour",
    state: "reply",
    minutesAgo: 26,
    branch: "feature/winter-invoices",
    pullRequests: [
      {
        repository: HARBOUR_REPO,
        number: 38,
        title: "Send winter storage invoices",
        state: "open",
        checks: "passing",
        review: "approved",
        additions: 312,
        deletions: 45,
      },
    ],
  },
  {
    id: "storage-rates",
    title: "Work out the rate per metre",
    project: "harbour",
    state: "done",
    minutesAgo: 95,
    parent: "winter-storage",
  },
  {
    id: "storage-pdf",
    title: "Lay out the invoice PDF",
    project: "harbour",
    state: "done",
    minutesAgo: 80,
    parent: "winter-storage",
  },
  {
    id: "storage-review",
    title: "Review: invoice totals and rounding",
    project: "harbour",
    state: "failed",
    minutesAgo: 40,
    parent: "winter-storage",
    model: "claude",
  },
  {
    id: "tide-alerts",
    title: "Tide alerts for small boats 🌊🚤",
    project: "harbour",
    state: "working",
    minutesAgo: 6,
    branch: "feature/tide-alerts",
  },
  {
    id: "alerts-copy",
    title: "Write the alert texts",
    project: "harbour",
    state: "done",
    minutesAgo: 70,
    parent: "tide-alerts",
  },
  {
    id: "visitor-map",
    title:
      "Visitor mooring map that shows every free berth by boat length, depth at low water, and distance to the showers",
    project: "harbour",
    state: "reply",
    minutesAgo: 55,
    branch: "feature/visitor-map",
    pullRequests: [
      {
        repository: HARBOUR_REPO,
        number: 43,
        title: "Draw the visitor mooring map",
        state: "open",
        checks: "failing",
        review: "changes-requested",
        additions: 590,
        deletions: 12,
      },
    ],
  },
  {
    id: "map-depths",
    title: "Read the depth survey",
    project: "harbour",
    state: "working",
    minutesAgo: 3,
    parent: "visitor-map",
  },
  {
    id: "map-review",
    title: "Review: map colours for colour-blind skippers",
    project: "harbour",
    state: "question",
    minutesAgo: 18,
    parent: "visitor-map",
    model: "claude",
    waitsOn: "Should free berths be marked with a pattern as well as a colour?",
  },
  {
    id: "crane-schedule",
    title: "Crane schedule clashes with the regatta",
    project: "harbour",
    state: "question",
    minutesAgo: 65,
    waitsOn: "The crane and the regatta both need the slipway on Saturday. Which one moves?",
  },
  {
    id: "fuel-dock",
    title: "Fuel dock price board",
    project: "harbour",
    state: "done",
    minutesAgo: 300,
    pullRequests: [
      {
        repository: HARBOUR_REPO,
        number: 35,
        title: "Show today's fuel price on the dock screen",
        state: "merged",
        checks: "passing",
        review: "approved",
        additions: 74,
        deletions: 9,
      },
    ],
  },
  {
    id: "lighthouse-page",
    title: "Lighthouse open day page",
    project: "harbour",
    state: "snoozed",
    minutesAgo: 1500,
  },
  {
    id: "rope-stock",
    title: "Rope and shackle stock count",
    project: "harbour",
    state: "settled",
    minutesAgo: 2100,
  },
];

const TIDES: ReadonlyArray<WorldThread> = [
  {
    id: "tides-low-water",
    title: "Compute low water for each pontoon",
    project: "tides",
    state: "working",
    minutesAgo: 5,
    launchedBy: "tide-alerts",
  },
  {
    id: "tides-station",
    title: "Read the harbour gauge every ten minutes",
    project: "tides",
    state: "approval",
    minutesAgo: 12,
    launchedBy: "tide-alerts",
    waitsOn: "curl https://gauge.example.org/latest.json",
  },
  {
    id: "tides-timezone",
    title: "Fix the clock change in March",
    project: "tides",
    state: "done",
    minutesAgo: 44,
    launchedBy: "tide-alerts",
    pullRequests: [
      {
        repository: TIDES_REPO,
        number: 17,
        title: "Keep tide times right across the clock change",
        state: "open",
        checks: "passing",
        review: "review-required",
        additions: 96,
        deletions: 31,
      },
    ],
  },
  {
    id: "tides-backfill",
    title: "Fill the gap in last year's readings",
    project: "tides",
    state: "failed",
    minutesAgo: 58,
    launchedBy: "tide-alerts",
  },
  {
    id: "tides-api",
    title: "Serve tide times to the visitor map",
    project: "tides",
    state: "question",
    minutesAgo: 23,
    launchedBy: "visitor-map",
    waitsOn: "Should the map show heights in metres or feet?",
  },
  {
    id: "tides-cache",
    title: "Cache a year of predictions",
    project: "tides",
    state: "reply",
    minutesAgo: 130,
    pullRequests: [
      {
        repository: TIDES_REPO,
        number: 19,
        title: "Cache a year of tide predictions",
        state: "open",
        checks: null,
        draft: true,
        additions: 210,
        deletions: 4,
      },
    ],
  },
  {
    id: "tides-units",
    title: "Metres everywhere, feet on request",
    project: "tides",
    state: "done",
    minutesAgo: 700,
  },
  {
    id: "tides-readme",
    title: "Explain the gauge in the readme",
    project: "tides",
    state: "settled",
    minutesAgo: 3000,
  },
];

const BAKERY: ReadonlyArray<WorldThread> = [
  {
    id: "bakery-desk",
    title: "Bakery desk 🥐",
    project: "bakery",
    state: "done",
    minutesAgo: 11,
    pinned: true,
    model: "claude",
  },
  {
    id: "sourdough-planner",
    title: "Sourdough planner",
    project: "bakery",
    state: "working",
    minutesAgo: 7,
    branch: "feature/sourdough-planner",
  },
  {
    id: "sourdough-starter",
    title: "Track when the starter was last fed",
    project: "bakery",
    state: "working",
    minutesAgo: 8,
    parent: "sourdough-planner",
  },
  {
    id: "sourdough-scale",
    title: "Scale a recipe to any number of loaves",
    project: "bakery",
    state: "done",
    minutesAgo: 62,
    parent: "sourdough-planner",
  },
  {
    id: "sourdough-review",
    title: "Review: flour amounts after scaling",
    project: "bakery",
    state: "approval",
    minutesAgo: 16,
    parent: "sourdough-planner",
    model: "claude",
    waitsOn: "vp test run src/scale.test.ts",
  },
  {
    id: "allergen-labels",
    title: "Allergen labels for the counter 🌾🥜🥛",
    project: "bakery",
    state: "reply",
    minutesAgo: 37,
    branch: "feature/allergen-labels",
    pullRequests: [
      {
        repository: BAKERY_REPO,
        number: 22,
        title: "Print allergen labels",
        state: "open",
        checks: "passing",
        review: "approved",
        conflicting: true,
        additions: 188,
        deletions: 20,
      },
    ],
  },
  {
    id: "labels-print",
    title: "Fit the label on a 40 mm roll",
    project: "bakery",
    state: "failed",
    minutesAgo: 52,
    parent: "allergen-labels",
  },
  {
    id: "preorders",
    title: "Weekend pre-orders",
    project: "bakery",
    state: "question",
    minutesAgo: 77,
    waitsOn: "When do pre-orders close for Saturday?",
  },
  {
    id: "waste-report",
    title: "Unsold bread report",
    project: "bakery",
    state: "done",
    minutesAgo: 420,
    pullRequests: [
      {
        repository: BAKERY_REPO,
        number: 18,
        title: "Weekly report of unsold bread",
        state: "closed",
        checks: "failing",
        additions: 140,
        deletions: 0,
      },
    ],
  },
  {
    id: "croissant-photos",
    title: "Croissant photos for the menu",
    project: "bakery",
    state: "snoozed",
    minutesAgo: 1700,
  },
  {
    id: "till-receipts",
    title: "Shorter till receipts",
    project: "bakery",
    state: "settled",
    minutesAgo: 2600,
  },
  {
    id: "oven-probe",
    title: "Read the oven probe",
    project: "oven",
    state: "working",
    minutesAgo: 10,
    launchedBy: "sourdough-planner",
  },
  {
    id: "oven-alarm",
    title: "Ring when the crust is done",
    project: "oven",
    state: "reply",
    minutesAgo: 90,
    launchedBy: "sourdough-planner",
  },
  {
    id: "oven-steam",
    title: "Steam for the first ten minutes",
    project: "oven",
    state: "done",
    minutesAgo: 510,
  },
  {
    id: "oven-power",
    title: "Survive a power cut",
    project: "oven",
    state: "done",
    minutesAgo: 980,
  },
];

const LIBRARY: ReadonlyArray<WorldThread> = [
  {
    id: "overdue-letters",
    title: "Friendlier overdue letters",
    project: "library",
    state: "done",
    minutesAgo: 31,
    turns: [
      {
        user: "The overdue letter sounds like a fine from the police. Make it kinder.",
        assistant:
          "Here is a softer version:\n\n> Hello! *The Long Tide* was due back on Tuesday. If you are still reading it, you can keep it two more weeks: just reply to this message.\n\nI kept the due date and dropped the capital letters.",
      },
      {
        user: "Nice. Can we skip the letter when somebody already renewed?",
        assistant:
          "Done. The nightly job now checks renewals first:\n\n```ts\nconst overdue = loans.filter((loan) => loan.due < today && !loan.renewed);\n```\n\n- 14 letters would have gone out last night\n- 5 of them were already renewed, so 9 go out now\n\nI ran the job against last month's loans and no renewed book got a letter.",
      },
      {
        user: "Great, ship it.",
        assistant:
          "Shipped. The first kinder letters go out tonight at 20:00. I will not send anything else without asking.",
      },
    ],
  },
  {
    id: "shelf-labels",
    title: "Shelf labels print upside down",
    project: "library",
    state: "reply",
    minutesAgo: 42,
    pullRequests: [
      {
        repository: LIBRARY_REPO,
        number: 64,
        title: "Print shelf labels the right way up",
        state: "open",
        checks: "passing",
        additions: 6,
        deletions: 6,
      },
    ],
  },
  {
    id: "search-accents",
    title: "Search finds “café” when you type cafe",
    project: "library",
    state: "working",
    minutesAgo: 13,
  },
  {
    id: "loan-limit",
    title: "Raise the loan limit for summer",
    project: "library",
    state: "question",
    minutesAgo: 88,
    waitsOn: "How many books may a child take home over the summer?",
  },
  {
    id: "barcode-scanner",
    title: "Barcode scanner skips the last digit",
    project: "library",
    state: "failed",
    minutesAgo: 74,
  },
  {
    id: "new-arrivals",
    title: "New arrivals list 📚✨",
    project: "library",
    state: "done",
    minutesAgo: 160,
  },
  {
    id: "duplicate-authors",
    title:
      "Merge authors that are listed twice under slightly different spellings of the same name",
    project: "library",
    state: "done",
    minutesAgo: 240,
  },
  {
    id: "return-box",
    title: "Count the return box every morning",
    project: "library",
    state: "done",
    minutesAgo: 610,
  },
  {
    id: "map-room",
    title: "Map room opening hours",
    project: "library",
    state: "done",
    minutesAgo: 820,
  },
  {
    id: "lost-cards",
    title: "Replace a lost card without a form",
    project: "library",
    state: "snoozed",
    minutesAgo: 1900,
  },
  {
    id: "audio-books",
    title: "Audio books in the catalogue",
    project: "library",
    state: "settled",
    minutesAgo: 2300,
  },
  {
    id: "why-dewey",
    title: "Why is Dewey 641 cooking?",
    project: "library",
    state: "done",
    minutesAgo: 1200,
  },
  {
    id: "story-hour",
    title: "Story hour sign-up",
    project: "reading",
    state: "approval",
    minutesAgo: 28,
    waitsOn: "git push origin story-hour",
  },
  {
    id: "quiet-hours",
    title: "Quiet hours sign",
    project: "reading",
    state: "reply",
    minutesAgo: 150,
  },
  {
    id: "lamp-timer",
    title: "Reading lamp timer",
    project: "reading",
    state: "done",
    minutesAgo: 330,
  },
  {
    id: "book-club",
    title: "Book club picks for autumn 🍂",
    project: "reading",
    state: "done",
    minutesAgo: 460,
  },
  {
    id: "chess-corner",
    title: "Chess corner",
    project: "reading",
    state: "done",
    minutesAgo: 1100,
  },
  {
    id: "plant-watering",
    title: "Water the plants reminder 🪴",
    project: "reading",
    state: "settled",
    minutesAgo: 4000,
  },
];

export const WORLD_THREADS: ReadonlyArray<WorldThread> = [
  ...HARBOUR,
  ...TIDES,
  ...BAKERY,
  ...LIBRARY,
];

/** A thread's conversation: its own, or one short exchange about its title. */
export function worldTurns(thread: WorldThread): ReadonlyArray<WorldTurn> {
  return (
    thread.turns ?? [
      {
        user: `${thread.title}: please take a look.`,
        assistant:
          "I looked at how it works today and made the smallest change that fixes it.\n\n- the old behaviour is covered by a check\n- the new one is written down in the readme\n\nNothing else changed.",
      },
    ]
  );
}

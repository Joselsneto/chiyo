import type { Backend } from "./backend";
import { demoFactories, demoSessions } from "./demo-factory";
import type { Chosen, FileChange, Message, Project, PullRequest, Session } from "./domain/types";
import { START_CHOICES, type LiveSessions } from "./providers";

/** Made-up data, to see and test the screen without real projects. */

const MINUTE = 60_000;
const DAY = 24 * 60;
const OPENED_AT = Date.now();

interface DemoProject {
  sessions?: [
    state: Session["state"],
    title: string,
    minutesAgo: number,
    over?: Partial<Session>,
  ][];
  prs?: [number: number, title: string, minutesAgo: number, over?: Partial<PullRequest>][];
  notice?: string;
  /** Only in the expanded card. */
  past?: DemoProject["sessions"];
  hasMore?: boolean;
}

const CODEX: Partial<Session> = {
  provider: "Codex",
  resumeCommand: "codex resume example",
  reply: "unsupported",
};

type Said = [from: Message["from"], text: string];

const BEFORE: Said[] = [
  ["person", "Read the project and tell me what is missing for a first version."],
  ["action", "Read: README.md"],
  ["action", "Bash: git log --oneline -20"],
  ["agent", "Three things are missing: the help page, the empty states and a check of the slow parts."],
  ["person", "Leave the help page for later. Do the rest."],
  ["action", "Edit: src/empty.ts"],
  ["agent", "The empty states are done, and nothing in the project is slow."],
];

/** How each conversation ends, after the person's last request. */
const ENDING: Record<Session["state"], Said[]> = {
  question: [
    ["action", "Read: src/levels/12.json"],
    [
      "agent",
      "Level 12 is the first one most players get stuck on.\n\nHow many hints should it give?\n- One, after 2 minutes\n- Three, one at a time",
    ],
  ],
  permission: [
    ["agent", "The photos need it to be resized."],
    ["action", "Bash: pnpm add sharp"],
  ],
  finished: [
    ["action", "Grep: opening hours"],
    ["action", "Read: src/pages/index.tsx"],
    ["action", "Read: src/pages/contact.tsx"],
    ["action", "Edit: src/pages/index.tsx"],
    ["action", "Edit: src/pages/contact.tsx"],
    ["action", "Bash: pnpm test"],
    ["agent", "## Opening hours translated\n\nIt is **done**, and the tests pass. I changed two pages:\n\n| Page | Change |\n|---|---|\n| `index.tsx` | Hours in the visitor's language |\n| `contact.tsx` | Same text, *shorter* |\n\n```ts\nconst hours = t(\"opening-hours\", { from: 9, to: 18 });\n```\n\n1. The old links still work.\n2. Nothing else uses `hours`:\n   - not the footer\n   - not the map\n\n> The holidays are still only in English."],
  ],
  working: [
    ["agent", "I will start with the tests that already exist."],
    ["action", "Bash: pnpm test"],
  ],
  stalled: [["action", "Bash: pnpm install"]],
};

/** What was said by each session, by its id. */
const conversations = new Map<string, Said[]>();
/** So that there is something earlier to ask for. */
const DEMO_PAGE = 10;
const DEMO_ANSWER_MS = 8_000;
const DEMO_MERGE_MS = 1_000;

/** The same for every PR. */
const CHANGES: FileChange[] = [
  {
    path: "src/search/filters.ts",
    note: null,
    counts: { additions: 5, deletions: 2 },
    patch: `@@ -12,7 +12,9 @@ export interface Plant {
 /** What the person can filter by. */
 export interface Filters {
   name: string;
-  light: boolean;
+  light: "shade" | "half" | "sun" | null;
+  /** In days. */
+  wateredEvery: number | null;
 }
 
 export const NO_FILTERS: Filters = {
@@ -31,4 +33,5 @@ export function matches(plant: Plant, filters: Filters): boolean {
   if (!plant.name.includes(filters.name)) return false;
-  return !filters.light || plant.light;
+  if (filters.light && plant.light !== filters.light) return false;
+  return filters.wateredEvery === null || plant.wateredEvery >= filters.wateredEvery;
 }`,
  },
  {
    path: "src/search/filters.test.ts",
    note: "new",
    counts: { additions: 4, deletions: 0 },
    patch: `@@ -0,0 +1,4 @@
+it("keeps only the plants that live in the shade", () => {
+  const found = PLANTS.filter((plant) => matches(plant, { ...NO_FILTERS, light: "shade" }));
+  expect(found.map(({ name }) => name)).toEqual(["Fern", "Peace lily"]);
+});
\\ No newline at end of file`,
  },
  {
    path: "src/search/old-filters.ts",
    note: "deleted",
    counts: { additions: 0, deletions: 2 },
    patch: `@@ -1,2 +0,0 @@
-// Kept until the new filters are ready.
-export const byName = (name: string) => (plant: Plant) => plant.name.includes(name);`,
  },
  {
    path: "src/search/SearchField.tsx",
    note: "renamed from src/search/Field.tsx",
    counts: { additions: 0, deletions: 0 },
    patch: null,
  },
  { path: "public/photos/fern.webp", note: "new", counts: { additions: 0, deletions: 0 }, patch: null },
  { path: "data/plants.json", note: null, counts: { additions: 21_480, deletions: 0 }, patch: null },
];

const DEMO: Record<string, DemoProject> = {
  "plant-catalog": {
    prs: [[42, "feat(search): filter by light and watering", 18, { verification: "verified" }]],
    sessions: [
      ["working", "Fix photos that vanish when the screen rotates", 1, { branch: "fix/rotation" }],
      ["finished", "Filter plants by light and watering", 20, { branch: "feat/filters" }],
    ],
    past: [
      ["finished", "Write the plant card", 3 * DAY, { branch: "feat/plant-card" }],
      ["stalled", "Import the seed list", 9 * DAY, CODEX],
      ["question", "Choose where to keep the photos", 16 * DAY],
    ],
    hasMore: true,
  },
  "lighthouse-puzzle": {
    sessions: [
      ["question", "Decide how many hints level 12 can give", 7],
      ["question", "Pick the colors of the night levels", 12, CODEX],
    ],
    prs: [[17, "fix(solver): accept a board with no center piece", 95, { checks: "red" }]],
  },
  "receipt-bot": {
    sessions: [
      ["permission", "Install the image library", 1],
      ["working", "Read receipts from crooked photos", 2],
    ],
    prs: [[8, "refactor(ocr): split out image reading", 4, { checks: "running" }]],
  },
  "workshop-site": {
    sessions: [
      ["finished", "Translate the opening hours", 3, { reply: "open-elsewhere" }],
      ["stalled", "Replace the contact form", 34],
    ],
  },
  "tide-clock": {
    prs: [[23, "fix(tides): use the time zone of the beach", 26, { verification: "expired", changedFiles: 320 }]],
  },
  "recipe-box": {},
  "bike-routes": {},
  "harbor-map": {},
  "caption-generator": { notice: "No GitHub repository" },
};

let lastChosen: Chosen = {};
let projects: Project[] = Object.keys(DEMO).map((name) => ({ name, path: `/example/${name}` }));

const demoOf = (path: string): DemoProject => DEMO[path.split("/")[2] ?? ""] ?? {};

/** An agent can also start in a worktree, which is inside its project. */
const projectOf = (folder: string) => folder.split("/").slice(0, 3).join("/");

/** Every session here says its own state. */
const LIVE: LiveSessions = {
  states: new Map(),
  background: new Set(),
  waiting: new Set(),
  openElsewhere: new Set(),
};

const idOf = (path: string, title: string) => `${path}#${title}`;

function toSessions(path: string, sessions: DemoProject["sessions"] = []): Session[] {
  for (const [state, title] of sessions) startConversation(idOf(path, title), title, state);
  return sessions.map(([state, title, minutesAgo, over]) => ({
    id: idOf(path, title),
    provider: "Claude Code",
    state,
    title,
    branch: null,
    cwd: path,
    lastActivity: OPENED_AT - minutesAgo * MINUTE,
    resumeCommand: `cd '${path}' && claude --resume example`,
    reply: state === "working" ? "working" : { id: title, cwd: path },
    transcript: { format: "claude-code", file: idOf(path, title) },
    ...over,
  }));
}

function startConversation(id: string, title: string, state: Session["state"]) {
  if (!conversations.has(id)) {
    conversations.set(id, [...BEFORE, ["person", title], ...ENDING[state]]);
  }
}

export const demoBackend: Backend = {
  listProjects: async () => projects,
  pickAndAddProject: async () => null,
  async removeProject(path) {
    projects = projects.filter((project) => project.path !== path);
    return projects;
  },
  liveSessions: async () => LIVE,
  limits: async () => [
    { name: "5 hours", percentLeft: 62, renewsAt: OPENED_AT + 130 * MINUTE },
    { name: "Week", percentLeft: 18, renewsAt: OPENED_AT + 3 * DAY * MINUTE },
  ],
  sessions: async (path) => [
    ...demoSessions.of(path),
    ...toSessions(path, demoOf(path).sessions),
  ],
  async history(path) {
    const { past, hasMore = false } = demoOf(path);
    return { sessions: toSessions(path, past), hasMore };
  },
  async conversation({ file }, { after, before }) {
    const said =
      demoSessions.said(file) ??
      (conversations.get(file) ?? []).map(([from, text]) => ({ from, text }));
    const end = before ?? said.length;
    const start = Math.max(after ?? 0, end - DEMO_PAGE, 0);
    const messages = said
      .slice(start, end)
      .map((one, index) => ({ ...one, id: `${start + index}` }));
    return { messages, start, end };
  },
  tokens: async ({ file }) => demoSessions.tokens(file),
  newSessionProvider: "Claude Code",
  newSessionChoices: START_CHOICES,
  loadChosen: () => lastChosen,
  saveChosen: (chosen) => void (lastChosen = chosen),
  async startSession(path, prompt) {
    if (demoOf(path).notice) {
      throw `Workspace not trusted. Run \`claude\` in ${path} once and accept the trust prompt, then retry.`;
    }
    return demoSessions.start(projectOf(path), path, prompt);
  },
  stopSession: async (id) => demoSessions.stop(id),
  async reply({ id: title, cwd }, prompt) {
    if (demoSessions.reply(title, prompt)) return;
    const demo = demoOf(cwd);
    const session = [...(demo.sessions ?? []), ...(demo.past ?? [])].find((one) => one[1] === title);
    if (!session) return;
    demo.past = demo.past?.filter((one) => one !== session);
    demo.sessions = [session, ...(demo.sessions ?? []).filter((one) => one !== session)];
    const add = (state: Session["state"], ...said: Said[]) => {
      session[0] = state;
      session[2] = (OPENED_AT - Date.now()) / MINUTE;
      conversations.get(idOf(cwd, title))?.push(...said);
    };
    add("working", ["person", prompt], ["action", "Read: src/index.ts"]);
    setTimeout(
      () => add("finished", ["agent", "Done. This is sample data, so nothing really changed."]),
      DEMO_ANSWER_MS,
    );
  },
  loadFactory: async (path) => demoFactories.load(path),
  async saveFactory(path, record) {
    demoFactories.save(path, record);
    return true;
  },
  async pullRequests(path) {
    const { prs = [], notice } = demoOf(path);
    if (notice) throw notice;
    return prs.map(([number, title, minutesAgo, over]) => ({
      number,
      title,
      url: `https://github.com/example/example/pull/${number}`,
      isDraft: false,
      hasConflict: false,
      checks: "green",
      verification: "none",
      commit: `${number}`,
      base: "main",
      changedFiles: CHANGES.length,
      additions: 21_489,
      deletions: 4,
      updatedAt: Date.now() - minutesAgo * MINUTE,
      ...over,
    }));
  },
  changes: async () => CHANGES,
  async mergePullRequest(path, { number }) {
    await new Promise((done) => setTimeout(done, DEMO_MERGE_MS));
    const demo = demoOf(path);
    demo.prs = demo.prs?.filter(([one]) => one !== number);
  },
  openUrl: async (url) => void window.open(url, "_blank", "noopener"),
  showWaitingCount: async () => {},
  loadDismissed: () => ({}),
  saveDismissed: () => {},
  notify: async () => {},
  loadNotifies: () => true,
  saveNotifies: () => {},
};

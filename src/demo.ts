import type { Backend } from "./backend";
import type { Project, PullRequest, Session } from "./domain/types";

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
  reply: null,
};

const LAST_MESSAGE: Partial<Record<Session["state"], string>> = {
  question:
    "Level 12 is the first one most players get stuck on.\n\nHow many hints should it give?\n- One, after 2 minutes\n- Three, one at a time",
  permission: "The photos need it to be resized.\n\nBash: pnpm add sharp",
};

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
    prs: [[23, "fix(tides): use the time zone of the beach", 26, { verification: "expired" }]],
  },
  "caption-generator": { notice: "No GitHub repository" },
};

let projects: Project[] = Object.keys(DEMO).map((name) => ({ name, path: `/example/${name}` }));

const demoOf = (path: string): DemoProject => DEMO[path.split("/").at(-1) ?? ""] ?? {};

function toSessions(path: string, sessions: DemoProject["sessions"] = []): Session[] {
  return sessions.map(([state, title, minutesAgo, over], index) => ({
    id: `${path}-${index}`,
    provider: "Claude Code",
    state,
    title,
    branch: null,
    lastActivity: OPENED_AT - minutesAgo * MINUTE,
    resumeCommand: `cd '${path}' && claude --resume example`,
    reply: { id: `${index}`, cwd: path, lastMessage: LAST_MESSAGE[state] ?? null },
    ...over,
  }));
}

export const demoBackend: Backend = {
  listProjects: async () => projects,
  pickAndAddProject: async () => null,
  async removeProject(path) {
    projects = projects.filter((project) => project.path !== path);
    return projects;
  },
  liveSessions: async () => null,
  sessions: async (path) => toSessions(path, demoOf(path).sessions),
  async history(path) {
    const { past, hasMore = false } = demoOf(path);
    return { sessions: toSessions(`${path}/past`, past), hasMore };
  },
  newSessionProvider: "Claude Code",
  async startSession(path, prompt) {
    const demo = demoOf(path);
    if (demo.notice) {
      throw `Workspace not trusted. Run \`claude\` in ${path} once and accept the trust prompt, then retry.`;
    }
    const minutesAgo = (OPENED_AT - Date.now()) / MINUTE;
    demo.sessions = [...(demo.sessions ?? []), ["working", prompt, minutesAgo]];
  },
  async reply({ id, cwd }) {
    const session = demoOf(cwd).sessions?.[Number(id)];
    if (!session) return;
    session[0] = "working";
    session[2] = (OPENED_AT - Date.now()) / MINUTE;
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
      updatedAt: Date.now() - minutesAgo * MINUTE,
      ...over,
    }));
  },
  openUrl: async (url) => void window.open(url, "_blank", "noopener"),
  showWaitingCount: async () => {},
  loadDismissed: () => ({}),
  saveDismissed: () => {},
  notify: async () => {},
  loadNotifies: () => true,
  saveNotifies: () => {},
};

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { backend } from "./backend";
import { dismiss } from "./domain/dismissed";
import { activeRun } from "./domain/factory";
import { newlyWaiting, notificationFor } from "./domain/news";
import { buildBoard, sortBoards } from "./domain/status";
import type { Limit, Project, ProjectBoard, PullRequest, Session } from "./domain/types";
import { keepFactories, messageOf, sessionsOf } from "./factories";
import type { LiveSessions } from "./providers";

/**
 * GitHub limits calls per hour, so PRs are read less often.
 * When nobody can see the window everything is, to save battery.
 */
const EVERY_MS = {
  visible: { sessions: 5_000, pullRequests: 60_000 },
  hidden: { sessions: 30_000, pullRequests: 120_000 },
};
/** They change slowly, and each reading is a question to Anthropic. */
const LIMITS_EVERY_MS = 5 * 60_000;
const every = () => EVERY_MS[document.visibilityState];

interface Reading {
  sessions: Session[];
  pullRequests: PullRequest[] | null;
  githubNotice: string | null;
  pullRequestsReadAt: number;
}

export function useBoards() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [readings, setReadings] = useState<Record<string, Reading>>({});
  const [live, setLive] = useState<LiveSessions | null>(null);
  const [limits, setLimits] = useState<Limit[]>([]);
  const [dismissed, setDismissed] = useState(backend.loadDismissed);
  const [notifies, setNotifies] = useState(backend.loadNotifies);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState<string | null>(null);
  const cache = useRef<Record<string, Reading>>({});
  const reading = useRef(false);
  const lastRefresh = useRef(0);
  const limitsReadAt = useRef(0);
  const [factories] = useState(keepFactories);
  const kept = useSyncExternalStore(factories.subscribe, factories.all);

  const refresh = useCallback(async (list: Project[], force = false) => {
    // A slow read must not pile up with the next one.
    if (reading.current && !force) return;
    reading.current = true;
    const turn = ++lastRefresh.current;
    try {
      const startedAt = Date.now();
      const isDue = startedAt - limitsReadAt.current >= LIMITS_EVERY_MS;
      if (force || (isDue && document.visibilityState === "visible")) {
        limitsReadAt.current = startedAt;
        // The board does not wait for it.
        void backend.limits().then(setLimits);
      }
      const live = await backend.liveSessions();
      await Promise.all(
        list.map(async ({ path }) => {
          await factories.load(path);
          const ofFactory = sessionsOf(factories.control(path).record);
          const read = backend.sessions(path, startedAt, live, ofFactory);
          const sessions = live && (await read.catch(() => null));
          await factories.move(path, sessions, startedAt);
          // Only now is it known whether the last task ended.
          await factories.startDaily(path, sessions);
          // After it, because a time that passes does not come back, and the backlog can wait.
          await factories.startNext(path);
          const next = await readProject(path, startedAt, read, cache.current[path], force);
          // A forced one started meanwhile, and this one may still have a PR that was just merged.
          if (turn !== lastRefresh.current) return;
          cache.current = { ...cache.current, [path]: next };
        }),
      );
      setReadings(cache.current);
      setLive(live);
      setNow(Date.now());
    } finally {
      // Otherwise the next one would start before the forced one ends, and take its place.
      if (turn === lastRefresh.current) reading.current = false;
    }
  }, [factories]);

  const change = useCallback(async (action: () => Promise<Project[] | null>) => {
    try {
      const list = await action();
      if (list) setProjects(list);
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, []);

  useEffect(() => {
    void change(backend.listProjects);
  }, [change]);

  useEffect(() => {
    if (!projects) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      void refresh(projects);
      timer = setInterval(() => void refresh(projects), every().sessions);
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", start);
    };
  }, [projects, refresh]);

  const boards: ProjectBoard[] = sortBoards(
    (projects ?? []).flatMap((project) => {
      const data = readings[project.path];
      if (!data) return [];
      const { sessions, pullRequests, githubNotice } = data;
      const runs = kept[project.path]?.record.runs ?? [];
      return [buildBoard(project, sessions, pullRequests, githubNotice, now, dismissed, runs)];
    }),
  );

  const seen = useRef<ProjectBoard[]>([]);
  useEffect(() => {
    const notification = notificationFor(newlyWaiting(seen.current, boards));
    // Kept up to date even when turned off, so turning it on does not announce old items.
    seen.current = boards;
    if (notification && notifies) void backend.notify(notification);
  });

  const toggleNotifications = () => {
    setNotifies(!notifies);
    backend.saveNotifies(!notifies);
  };

  const dismissSession = (session: Session) => {
    const next = dismiss(dismissed, session, Date.now());
    setDismissed(next);
    backend.saveDismissed(next);
  };

  return {
    boards,
    live,
    /** Without the ones that were renewed after they were read: what is left of them is not known. */
    limits: limits.filter(({ renewsAt }) => renewsAt === null || renewsAt > now),
    now,
    error,
    loading: projects === null || boards.length < projects.length,
    isEmpty: projects?.length === 0,
    refresh: () => refresh(projects ?? [], true),
    addProject: () => change(backend.pickAndAddProject),
    removeProject: (path: string) =>
      change(async () => {
        // Off the board, its agents would go on without anybody seeing them.
        if (activeRun(factories.control(path).record)) throw "Stop this project's factory first.";
        return backend.removeProject(path);
      }),
    /** Ends when the board already shows it, also when GitHub refuses: what was on it was old. */
    mergePullRequest: async (path: string, pr: PullRequest) => {
      try {
        await backend.mergePullRequest(path, pr);
      } finally {
        await refresh(projects ?? [], true);
      }
    },
    factoryOf: factories.control,
    dismissSession,
    notifies,
    toggleNotifications,
  };
}

async function readProject(
  path: string,
  now: number,
  reading: Promise<Session[]>,
  previous: Reading | undefined,
  force: boolean,
): Promise<Reading> {
  const sessions = await reading.catch(() => previous?.sessions ?? []);
  const isFresh = previous && now - previous.pullRequestsReadAt < every().pullRequests;
  if (isFresh && !force) return { ...previous, sessions };

  try {
    const pullRequests = await backend.pullRequests(path);
    return { sessions, pullRequests, githubNotice: null, pullRequestsReadAt: now };
  } catch (cause) {
    // When offline, show the PRs from the last read along with the notice.
    return {
      sessions,
      pullRequests: previous?.pullRequests ?? null,
      githubNotice: messageOf(cause),
      pullRequestsReadAt: now,
    };
  }
}

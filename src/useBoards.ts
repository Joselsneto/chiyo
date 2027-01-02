import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "./backend";
import { dismiss } from "./domain/dismissed";
import { buildBoard, sortBoards } from "./domain/status";
import type { Project, ProjectBoard, PullRequest, Session } from "./domain/types";
import type { LiveSessions } from "./providers";

const SESSIONS_EVERY_MS = 5_000;
/** GitHub limits calls per hour, so PRs are read less often. */
const PULL_REQUESTS_EVERY_MS = 60_000;

interface Reading {
  sessions: Session[];
  pullRequests: PullRequest[];
  githubNotice: string | null;
  pullRequestsReadAt: number;
}

export function useBoards() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [readings, setReadings] = useState<Record<string, Reading>>({});
  const [dismissed, setDismissed] = useState(backend.loadDismissed);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState<string | null>(null);
  const cache = useRef<Record<string, Reading>>({});
  const reading = useRef(false);

  const refresh = useCallback(async (list: Project[], force = false) => {
    // A slow read must not pile up with the next one.
    if (reading.current && !force) return;
    reading.current = true;
    try {
      const startedAt = Date.now();
      const live = await backend.liveSessions();
      await Promise.all(
        list.map(async ({ path }) => {
          const next = await readProject(path, startedAt, live, cache.current[path], force);
          cache.current = { ...cache.current, [path]: next };
        }),
      );
      setReadings(cache.current);
      setNow(Date.now());
    } finally {
      reading.current = false;
    }
  }, []);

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
    void refresh(projects);
    const timer = setInterval(() => void refresh(projects), SESSIONS_EVERY_MS);
    return () => clearInterval(timer);
  }, [projects, refresh]);

  const boards: ProjectBoard[] = sortBoards(
    (projects ?? []).flatMap((project) => {
      const data = readings[project.path];
      return data
        ? [buildBoard(project, data.sessions, data.pullRequests, data.githubNotice, now, dismissed)]
        : [];
    }),
  );

  const dismissSession = (session: Session) => {
    const next = dismiss(dismissed, session, Date.now());
    setDismissed(next);
    backend.saveDismissed(next);
  };

  return {
    boards,
    now,
    error,
    loading: projects === null || boards.length < projects.length,
    isEmpty: projects?.length === 0,
    refresh: () => refresh(projects ?? [], true),
    addProject: () => change(backend.pickAndAddProject),
    removeProject: (path: string) => change(() => backend.removeProject(path)),
    dismissSession,
  };
}

async function readProject(
  path: string,
  now: number,
  live: LiveSessions | null,
  previous: Reading | undefined,
  force: boolean,
): Promise<Reading> {
  const sessions = await backend.sessions(path, now, live).catch(() => previous?.sessions ?? []);
  const isFresh = previous && now - previous.pullRequestsReadAt < PULL_REQUESTS_EVERY_MS;
  if (isFresh && !force) return { ...previous, sessions };

  try {
    const pullRequests = await backend.pullRequests(path);
    return { sessions, pullRequests, githubNotice: null, pullRequestsReadAt: now };
  } catch (cause) {
    // When offline, show the PRs from the last read along with the notice.
    return {
      sessions,
      pullRequests: previous?.pullRequests ?? [],
      githubNotice: messageOf(cause),
      pullRequestsReadAt: now,
    };
  }
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

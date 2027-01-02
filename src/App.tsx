import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { backend, isDemo } from "./backend";
import { ChangesDialog } from "./ChangesDialog";
import { CopyCommand } from "./CopyCommand";
import { dailyNews } from "./domain/daily";
import type { Item, Project, ProjectBoard, PullRequest, Session, Status } from "./domain/types";
import { waitingItems } from "./domain/status";
import { timeAgo } from "./domain/time";
import { messageOf } from "./factories";
import { FactoryPage } from "./FactoryPage";
import { Limits } from "./Limits";
import { MergeButton } from "./MergeButton";
import { PromptDialog, type Prompting } from "./PromptDialog";
import type { LiveSessions } from "./providers";
import { SessionDialog } from "./SessionDialog";
import { SessionHistory } from "./SessionHistory";
import { useBoards } from "./useBoards";

const STATUS_LABEL: Record<Status, string> = {
  waiting: "Waiting for you",
  problem: "Has a problem",
  working: "Working",
  idle: "Idle",
};

export function App() {
  const {
    boards,
    live,
    limits,
    now,
    error,
    loading,
    isEmpty,
    refresh,
    addProject,
    removeProject,
    dismissSession,
    mergePullRequest,
    factoryOf,
    notifies,
    toggleNotifications,
  } = useBoards();
  const [factoryAt, setFactoryAt] = useState<{ path: string; agentId: string | null } | null>(null);
  const factoryBoard = boards.find(({ project }) => project.path === factoryAt?.path);
  const keepPlace = usePlaceOnBoard(factoryBoard?.project.path);
  const openFactory = (path: string, stepId?: string) => {
    keepPlace();
    const step = factoryOf(path).record.runs[0]?.steps.find(({ id }) => id === stepId);
    setSent(false);
    setFactoryAt({ path, agentId: step?.agentId ?? null });
  };
  const [prompting, setPrompting] = useState<Prompting | null>(null);
  const [sent, setSent] = useState(false);
  /** Not on the PR's row, which can leave the list for the same reason that GitHub refused. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const merge = async ({ name, path }: Project, pr: PullRequest) => {
    setRefusal(null);
    try {
      await mergePullRequest(path, pr);
    } catch (cause) {
      setRefusal(`#${pr.number} in ${name}. ${messageOf(cause)}`);
    }
  };
  const openPrompt = (next: Prompting) => {
    setSent(false);
    setPrompting(next);
  };
  const [opened, setOpened] = useState<Session | null>(null);
  // The board has the latest state of the recent ones. Older ones stay as they were last read.
  const session =
    opened &&
    (boards.flatMap((board) => board.sessions).find(({ id }) => id === opened.id) ?? opened);
  const updateOpened = (read: Session[]) =>
    setOpened((current) => read.find(({ id }) => id === current?.id) ?? current);
  const [changes, setChanges] = useState<{ project: Project; pr: PullRequest } | null>(null);
  const waiting = waitingItems(boards);

  const waitingCount = waiting.length;
  useEffect(() => {
    void backend.showWaitingCount(waitingCount);
  }, [waitingCount]);

  return (
    <main>
      <header hidden={factoryBoard !== undefined}>
        <h1>Chiyo</h1>
        {isDemo && <span className="demo">sample data</span>}
        <div className="actions">
          <button
            type="button"
            className="quiet"
            title="Tells you when something starts waiting for you."
            onClick={toggleNotifications}
          >
            Notifications: {notifies ? "on" : "off"}
          </button>
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setRefusal(null);
              void refresh();
            }}
          >
            Refresh
          </button>
          <button type="button" onClick={() => void addProject()}>
            Add project
          </button>
        </div>
      </header>

      {!factoryBoard && <Limits limits={limits} now={now} />}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {refusal && (
        <p className="error refusal" role="alert">
          {refusal}
        </p>
      )}

      {sent && (
        <p className="muted notice" role="status">
          Sent. It shows up on the board in a few seconds.
        </p>
      )}

      {prompting && (
        <PromptDialog
          prompting={prompting}
          onClose={() => setPrompting(null)}
          onSent={() => {
            setPrompting(null);
            setSent(true);
            void refresh();
          }}
        />
      )}

      {session && (
        <SessionDialog
          key={session.id}
          session={session}
          now={now}
          onClose={() => setOpened(null)}
          onSent={() => void refresh()}
        />
      )}

      {changes && (
        <ChangesDialog
          {...changes}
          latest={findPullRequest(boards, changes.project, changes.pr)}
          onClose={() => setChanges(null)}
        />
      )}

      {factoryBoard && factoryAt && (
        <FactoryPage
          key={factoryAt.path}
          board={factoryBoard}
          control={factoryOf(factoryAt.path)}
          live={live}
          now={now}
          agentId={factoryAt.agentId}
          onBack={() => setFactoryAt(null)}
          onOpen={setOpened}
          onRead={updateOpened}
          onNewSession={() => openPrompt(newSessionIn(factoryBoard.project))}
        />
      )}

      {isEmpty ? (
        <section className="empty">
          <h2>No projects yet</h2>
          <p>Add a project's folder to see its agents and PRs here.</p>
        </section>
      ) : (
        // Still there behind a project's page, so that going back finds it as it was.
        <div hidden={factoryBoard !== undefined}>
          <section aria-labelledby="waiting-title">
            <h2 id="waiting-title">
              {waiting.length > 0 ? `Waiting for you: ${waiting.length}` : "Nothing waiting for you"}
            </h2>
            {waiting.length > 0 && (
              <ul className="waiting">
                {waiting.map(({ project, item }) => (
                  <li key={`${project.path}-${item.id}`}>
                    <div>
                      <span className="project-name">{project.name}</span>
                      <strong>{item.title}</strong>
                      <span className="reason">
                        {item.reason.replace(/\.$/, "")}, {timeAgo(item.since, now)}
                        {whereToAnswer(item)}
                      </span>
                    </div>
                    <ItemAction
                      item={item}
                      onDismiss={dismissSession}
                      onMerge={(pr) => merge(project, pr)}
                      onSeeChanges={(pr) => setChanges({ project, pr })}
                      onOpen={setOpened}
                      onOpenFactory={(stepId) => openFactory(project.path, stepId)}
                    />
                  </li>
                ))}
              </ul>
            )}
            {loading && <p className="muted">Reading projects…</p>}
          </section>

          <section aria-labelledby="projects-title">
            <h2 id="projects-title">Projects</h2>
            <ul className="projects">
              {boards.map((board) => (
                <ProjectCard
                  key={board.project.path}
                  board={board}
                  daily={dailyNews(factoryOf(board.project.path).record, now)}
                  live={live}
                  now={now}
                  onOpen={setOpened}
                  onRead={updateOpened}
                  onOpenFactory={(stepId) => openFactory(board.project.path, stepId)}
                  onNewSession={() => openPrompt(newSessionIn(board.project))}
                  onRemove={() => void removeProject(board.project.path)}
                />
              ))}
            </ul>
          </section>
        </div>
      )}
    </main>
  );
}

const factoryButtonId = (path: string) => `factory ${path}`;

/** Finds the board where it was left. Call the result before opening a project's factory. */
function usePlaceOnBoard(factoryPath: string | undefined): () => void {
  const top = useRef(0);
  const last = useRef<string>(undefined);
  useLayoutEffect(() => {
    // It returns a promise in some browsers, which an effect must not do.
    window.scrollTo?.(0, factoryPath ? 0 : top.current);
    if (!factoryPath && last.current) {
      document.getElementById(factoryButtonId(last.current))?.focus({ preventScroll: true });
    }
    last.current = factoryPath;
  }, [factoryPath]);
  return () => void (top.current = window.scrollY);
}

/** As the board has it now. Null if it is not there anymore. */
function findPullRequest(
  boards: ProjectBoard[],
  { path }: Project,
  { number }: PullRequest,
): PullRequest | null {
  const items = boards.find(({ project }) => project.path === path)?.items ?? [];
  for (const { action } of items) {
    if (action.kind === "open" && action.pr.number === number) return action.pr;
  }
  return null;
}

function newSessionIn({ name, path }: Project): Prompting {
  return {
    key: path,
    title: `New session in ${name}`,
    hint: `What should ${backend.newSessionProvider} do? It runs in the background, with the permissions you already set for it.`,
    send: async (prompt, chosen) => void (await backend.startSession(path, prompt, chosen)),
  };
}

/** Where to answer a waiting session that cannot be answered from here. */
function whereToAnswer({ action }: Item): string | null {
  if (action.kind !== "resume") return null;
  if (action.session.reply === "open-elsewhere") return ". Answer it where it is open.";
  return action.session.reply === "terminal-only" ? ". Answer it in the terminal." : null;
}

function ProjectCard(props: {
  board: ProjectBoard;
  /** What its factory did by itself, or should have done. */
  daily: string | null;
  live: LiveSessions | null;
  now: number;
  onOpen: (session: Session) => void;
  onRead: (sessions: Session[]) => void;
  /** With a step, at the agent that did it. */
  onOpenFactory: (stepId?: string) => void;
  onNewSession: () => void;
  onRemove: () => void;
}) {
  const { board, daily, live, now, onOpen, onRead, onOpenFactory, onNewSession, onRemove } = props;
  const { project, status, lastActivity, githubNotice } = board;
  const [expanded, setExpanded] = useState(false);
  const historyId = useId();
  // Expanded, the card lists every session below, so here they would show up twice.
  const items = expanded
    ? board.items.filter((item) => item.action.kind !== "resume")
    : board.items;
  return (
    <li className="card" data-status={status}>
      <h3>
        <button
          type="button"
          className="expand"
          title={project.path}
          aria-expanded={expanded}
          aria-controls={expanded ? historyId : undefined}
          onClick={() => setExpanded(!expanded)}
        >
          {project.name}
        </button>
      </h3>
      <p className="status">{STATUS_LABEL[status]}</p>
      {items.length > 0 && (
        <ul className="items">
          {items.map((item) => (
            <li key={item.id} data-status={item.status}>
              <ItemTitle item={item} onOpen={onOpen} onOpenFactory={onOpenFactory} />
              <span className="reason">{item.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {daily && <p className="muted">{daily}</p>}
      {githubNotice && <p className="muted">{githubNotice}</p>}
      {expanded && (
        <SessionHistory
          id={historyId}
          board={board}
          live={live}
          now={now}
          onOpen={onOpen}
          onRead={onRead}
        />
      )}
      <footer>
        <span>{lastActivity ? timeAgo(lastActivity, now) : "No recent activity"}</span>
        <button
          type="button"
          className="quiet"
          id={factoryButtonId(project.path)}
          aria-label={`Factory of ${project.name}`}
          onClick={() => onOpenFactory()}
        >
          Factory
        </button>
        <button
          type="button"
          className="quiet"
          aria-label={`New session in ${project.name}`}
          onClick={onNewSession}
        >
          New session
        </button>
        <button
          type="button"
          className="quiet"
          aria-label={`Remove ${project.name} from the board`}
          title="Removes it from the board. Deletes nothing on your computer."
          onClick={onRemove}
        >
          Remove
        </button>
      </footer>
    </li>
  );
}

function ItemTitle(props: {
  item: Item;
  onOpen: (session: Session) => void;
  onOpenFactory: (stepId: string) => void;
}) {
  const { item, onOpen, onOpenFactory } = props;
  const { action, title } = item;
  const open = () => {
    if (action.kind === "open") void backend.openUrl(action.pr.url);
    else if (action.kind === "resume") onOpen(action.session);
    else onOpenFactory(action.stepId);
  };
  return (
    <button type="button" className="item-title link" title={TITLE_HINT[action.kind]} onClick={open}>
      {title}
    </button>
  );
}

const TITLE_HINT: Record<Item["action"]["kind"], string> = {
  open: "Open the PR in the browser",
  resume: "Open the conversation",
  factory: "Open the factory",
};

function ItemAction(props: {
  item: Item;
  onDismiss: (session: Session) => void;
  onMerge: (pr: PullRequest) => Promise<void>;
  onSeeChanges: (pr: PullRequest) => void;
  onOpen: (session: Session) => void;
  onOpenFactory: (stepId: string) => void;
}) {
  const { onDismiss, onMerge, onSeeChanges, onOpen, onOpenFactory } = props;
  const { action, title } = props.item;
  if (action.kind === "open") {
    return (
      <>
        <button
          type="button"
          aria-label={`Changes of #${action.pr.number}`}
          onClick={() => onSeeChanges(action.pr)}
        >
          Changes
        </button>
        <button type="button" onClick={() => void backend.openUrl(action.pr.url)}>
          Open PR
        </button>
        <MergeButton pr={action.pr} onMerge={onMerge} />
      </>
    );
  }
  if (action.kind === "factory") {
    return (
      <button type="button" aria-label={`Open ${title}`} onClick={() => onOpenFactory(action.stepId)}>
        Open
      </button>
    );
  }
  const { session } = action;
  return (
    <>
      <button
        type="button"
        className="quiet"
        aria-label={`Dismiss ${session.title}`}
        title="Hides it until the session has new activity."
        onClick={() => onDismiss(session)}
      >
        Dismiss
      </button>
      <CopyCommand command={session.resumeCommand} />
      <button type="button" aria-label={`Open ${session.title}`} onClick={() => onOpen(session)}>
        Open
      </button>
    </>
  );
}

import { useEffect, useId, useState } from "react";
import { backend, isDemo } from "./backend";
import { CopyCommand } from "./CopyCommand";
import type { Item, Project, ProjectBoard, Session, Status } from "./domain/types";
import { waitingItems } from "./domain/status";
import { timeAgo } from "./domain/time";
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
    now,
    error,
    loading,
    isEmpty,
    refresh,
    addProject,
    removeProject,
    dismissSession,
    notifies,
    toggleNotifications,
  } = useBoards();
  const [prompting, setPrompting] = useState<Prompting | null>(null);
  const [sent, setSent] = useState(false);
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
  const waiting = waitingItems(boards);

  const waitingCount = waiting.length;
  useEffect(() => {
    void backend.showWaitingCount(waitingCount);
  }, [waitingCount]);

  return (
    <main>
      <header>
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
          <button type="button" className="quiet" onClick={() => void refresh()}>
            Refresh
          </button>
          <button type="button" onClick={() => void addProject()}>
            Add project
          </button>
        </div>
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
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

      {isEmpty ? (
        <section className="empty">
          <h2>No projects yet</h2>
          <p>Add a project's folder to see its agents and PRs here.</p>
        </section>
      ) : (
        <>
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
                        {item.reason}, {timeAgo(item.since, now)}
                        {whereToAnswer(item)}
                      </span>
                    </div>
                    <ItemAction item={item} onDismiss={dismissSession} onOpen={setOpened} />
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
                  live={live}
                  now={now}
                  onOpen={setOpened}
                  onRead={updateOpened}
                  onNewSession={() => openPrompt(newSessionIn(board.project))}
                  onRemove={() => void removeProject(board.project.path)}
                />
              ))}
            </ul>
          </section>
        </>
      )}
    </main>
  );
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
  live: LiveSessions | null;
  now: number;
  onOpen: (session: Session) => void;
  onRead: (sessions: Session[]) => void;
  onNewSession: () => void;
  onRemove: () => void;
}) {
  const { board, live, now, onOpen, onRead, onNewSession, onRemove } = props;
  const { project, status, lastActivity, githubNotice } = board;
  const [expanded, setExpanded] = useState(false);
  const historyId = useId();
  // Expanded, the card lists every session below, so here they would show up twice.
  const items = expanded
    ? board.items.filter((item) => item.action.kind === "open")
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
              <ItemTitle item={item} onOpen={onOpen} />
              <span className="reason">{item.reason}</span>
            </li>
          ))}
        </ul>
      )}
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

function ItemTitle({ item, onOpen }: { item: Item; onOpen: (session: Session) => void }) {
  const { action, title } = item;
  if (action.kind === "factory") return <span className="item-title">{title}</span>;
  const isSession = action.kind === "resume";
  return (
    <button
      type="button"
      className="item-title link"
      title={isSession ? "Open the conversation" : "Open the PR in the browser"}
      onClick={() => (isSession ? onOpen(action.session) : void backend.openUrl(action.url))}
    >
      {title}
    </button>
  );
}

function ItemAction(props: {
  item: Item;
  onDismiss: (session: Session) => void;
  onOpen: (session: Session) => void;
}) {
  const { onDismiss, onOpen } = props;
  const { action } = props.item;
  if (action.kind === "open") {
    return (
      <button type="button" onClick={() => void backend.openUrl(action.url)}>
        Open PR
      </button>
    );
  }
  if (action.kind === "factory") return null;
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

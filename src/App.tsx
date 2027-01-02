import { useState } from "react";
import { backend, isDemo } from "./backend";
import type { Item, Project, ProjectBoard, Session, Status } from "./domain/types";
import { timeAgo } from "./domain/time";
import { NewSession } from "./NewSession";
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
    now,
    error,
    loading,
    isEmpty,
    refresh,
    addProject,
    removeProject,
    dismissSession,
  } = useBoards();
  const [starting, setStarting] = useState<Project | null>(null);
  const [started, setStarted] = useState(false);
  const openNewSession = (project: Project) => {
    setStarted(false);
    setStarting(project);
  };
  const waiting = boards
    .flatMap((board) =>
      board.items
        .filter((item) => item.status === "waiting")
        .map((item) => ({ project: board.project.name, path: board.project.path, item })),
    )
    .sort((a, b) => a.item.since - b.item.since);

  return (
    <main>
      <header>
        <h1>Chiyo</h1>
        {isDemo && <span className="demo">sample data</span>}
        <div className="actions">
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

      {started && (
        <p className="muted notice" role="status">
          Sent to {backend.newSessionProvider}. It shows up on the board in a few seconds.
        </p>
      )}

      {starting && (
        <NewSession
          project={starting}
          onClose={() => setStarting(null)}
          onStarted={() => {
            setStarting(null);
            setStarted(true);
            void refresh();
          }}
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
                {waiting.map(({ project, path, item }) => (
                  <li key={`${path}-${item.id}`}>
                    <div>
                      <span className="project-name">{project}</span>
                      <strong>{item.title}</strong>
                      <span className="reason">
                        {item.reason}, {timeAgo(item.since, now)}
                      </span>
                    </div>
                    <ItemAction item={item} onDismiss={dismissSession} />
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
                  now={now}
                  onNewSession={() => openNewSession(board.project)}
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

function ProjectCard(props: {
  board: ProjectBoard;
  now: number;
  onNewSession: () => void;
  onRemove: () => void;
}) {
  const { board, now, onNewSession, onRemove } = props;
  const { project, status, items, lastActivity, githubNotice } = board;
  return (
    <li className="card" data-status={status}>
      <h3 title={project.path}>{project.name}</h3>
      <p className="status">{STATUS_LABEL[status]}</p>
      {items.length > 0 && (
        <ul className="items">
          {items.map((item) => (
            <li key={item.id} data-status={item.status}>
              <ItemTitle item={item} />
              <span className="reason">{item.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {githubNotice && <p className="muted">{githubNotice}</p>}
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

function ItemTitle({ item }: { item: Item }) {
  const { action, title } = item;
  if (action.kind !== "open") return <span className="item-title">{title}</span>;
  return (
    <button
      type="button"
      className="item-title link"
      title="Open the PR in the browser"
      onClick={() => void backend.openUrl(action.url)}
    >
      {title}
    </button>
  );
}

function ItemAction(props: { item: Item; onDismiss: (session: Session) => void }) {
  const { item, onDismiss } = props;
  const [copy, setCopy] = useState<"ready" | "done" | "failed">("ready");
  const { action } = item;
  if (action.kind === "open") {
    return (
      <button type="button" onClick={() => void backend.openUrl(action.url)}>
        Open PR
      </button>
    );
  }
  const { session } = action;
  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(session.resumeCommand);
      setCopy("done");
      setTimeout(() => setCopy("ready"), 2000);
    } catch {
      setCopy("failed");
    }
  };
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
      {copy === "failed" ? (
        // The system denied clipboard access, so show the command to be copied by hand.
        <code className="command">{session.resumeCommand}</code>
      ) : (
        <button type="button" title={session.resumeCommand} onClick={() => void copyCommand()}>
          {copy === "done" ? "Copied, paste in terminal" : "Copy command"}
        </button>
      )}
    </>
  );
}

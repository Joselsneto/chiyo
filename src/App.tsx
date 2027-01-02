import { useEffect, useId, useState } from "react";
import { backend, isDemo } from "./backend";
import type { Item, Project, ProjectBoard, Reply, Session, Status } from "./domain/types";
import { waitingItems } from "./domain/status";
import { timeAgo } from "./domain/time";
import { PromptDialog, type Prompting } from "./PromptDialog";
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
                    <ItemAction
                      item={item}
                      onDismiss={dismissSession}
                      onReply={(session, reply) => openPrompt(replyTo(session, reply))}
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
                  now={now}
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
    send: (prompt) => backend.startSession(path, prompt),
  };
}

function replyTo({ id, title, state, provider }: Session, reply: Reply): Prompting {
  return {
    key: id,
    title,
    message: reply.lastMessage,
    hint:
      state === "permission"
        ? "Your answer cancels this action. To allow it, close this and use Copy command."
        : `Your answer to ${provider}. It goes on in the background.`,
    send: (prompt) => backend.reply(reply, prompt),
  };
}

/** Why there is no Reply button, when there is something the person can do about it. */
function whereToAnswer({ action }: Item): string | null {
  if (action.kind !== "resume") return null;
  if (action.session.reply === "open-elsewhere") return ". Answer it where it is open.";
  return action.session.reply === "terminal-only" ? ". Answer it in the terminal." : null;
}

function ProjectCard(props: {
  board: ProjectBoard;
  now: number;
  onNewSession: () => void;
  onRemove: () => void;
}) {
  const { board, now, onNewSession, onRemove } = props;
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
              <ItemTitle item={item} />
              <span className="reason">{item.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {githubNotice && <p className="muted">{githubNotice}</p>}
      {expanded && <SessionHistory id={historyId} board={board} now={now} />}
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

function ItemAction(props: {
  item: Item;
  onDismiss: (session: Session) => void;
  onReply: (session: Session, reply: Reply) => void;
}) {
  const { item, onDismiss, onReply } = props;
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
  const { reply } = session;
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
      {reply && typeof reply === "object" && (
        <button
          type="button"
          aria-label={`Reply to ${session.title}`}
          onClick={() => onReply(session, reply)}
        >
          Reply
        </button>
      )}
    </>
  );
}

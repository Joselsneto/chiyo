import { useEffect, useState } from "react";
import { backend } from "./backend";
import { groupSessions } from "./domain/history";
import { timeAgo } from "./domain/time";
import type { History, ProjectBoard, Session, SessionState } from "./domain/types";
import type { LiveSessions } from "./providers";

const STATE_LABEL: Record<SessionState, string> = {
  question: "needs your answer",
  permission: "asks for permission",
  finished: "ended its turn",
  working: "working",
  stalled: "went quiet before finishing",
};

export const stateLabel = ({ state, limit }: Session): string =>
  limit ? "stopped by a usage limit" : STATE_LABEL[state];

/** Everything that runs or ran in a project. Mounted only while its card is expanded. */
export function SessionHistory(props: {
  id: string;
  board: ProjectBoard;
  /** From the board's last refresh. Null if it could not tell what is running. */
  live: LiveSessions | null;
  now: number;
  onOpen: (session: Session) => void;
  /** An older session that is open is only kept up to date by what is read here. */
  onRead: (sessions: Session[]) => void;
}) {
  const { id, board, live, now, onOpen, onRead } = props;
  const { project, sessions } = board;
  const [history, setHistory] = useState<History | null>(null);
  const [failed, setFailed] = useState(false);

  // The board keeps its own sessions up to date. Only when one enters or leaves it
  // can what was read here be missing something. What was read without knowing who has each
  // session open is read once more, as soon as that is known.
  const onBoard = sessions
    .map((session) => session.id)
    .sort()
    .join();
  const [basis, setBasis] = useState({ onBoard, live });
  if (basis.onBoard !== onBoard || (!basis.live && live)) setBasis({ onBoard, live });
  useEffect(() => {
    let current = true;
    backend.history(project.path, Date.now(), basis.live).then(
      (next) => {
        if (!current) return;
        setHistory(next);
        setFailed(false);
        onRead(next.sessions);
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [project.path, basis]);

  const { running, before } = groupSessions(sessions, history?.sessions ?? [], now);
  const isEmpty = running.length + before.length === 0;
  return (
    // Focusable so that the keyboard can scroll it.
    <div id={id} className="history" role="region" aria-label={`Sessions in ${project.name}`} tabIndex={0}>
      <Group title="Running" sessions={running} now={now} onOpen={onOpen} />
      <Group title="Ran before" sessions={before} now={now} onOpen={onOpen} />
      {!history && !failed && <p className="muted">Reading earlier sessions…</p>}
      {failed && <p className="muted">Could not read the earlier sessions.</p>}
      {history && isEmpty && <p className="muted">No sessions in this project yet.</p>}
      {history?.hasMore && (
        <p className="muted">Only the most recent sessions are listed. There are older ones.</p>
      )}
    </div>
  );
}

function Group(props: {
  title: string;
  sessions: Session[];
  now: number;
  onOpen: (session: Session) => void;
}) {
  const { title, sessions, now, onOpen } = props;
  if (sessions.length === 0) return null;
  return (
    <>
      <h4>{title}</h4>
      <ul className="items">
        {sessions.map((session) => (
          <li key={session.id}>
            <button type="button" className="item-title link" onClick={() => onOpen(session)}>
              {session.title}
            </button>
            <span className="reason">
              {session.provider}, {stateLabel(session)}, {timeAgo(session.lastActivity, now)}
            </span>
            {session.branch && <span className="reason branch">{session.branch}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

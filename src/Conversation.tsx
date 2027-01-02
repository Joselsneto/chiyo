import { useLayoutEffect, useRef } from "react";
import { groupActions } from "./domain/conversation";
import type { Message, Stretch } from "./domain/types";
import { Markdown } from "./Markdown";

/** More actions in a row than this are folded, except for the last ones. */
const MAX_ACTIONS = 5;
const LAST_ACTIONS = 3;
/** Within this distance, in pixels, the person is reading the end. */
const NEAR_END = 40;

/** Only for reading: nothing in it runs or loads anything. */
export function Conversation(props: {
  stretch: Stretch;
  provider: string;
  /** Sent, but not in the conversation yet. */
  sent: string | null;
  onReadEarlier: () => void;
}) {
  const { stretch, provider, sent, onReadEarlier } = props;
  const { messages, start } = stretch;
  const log = useRef<HTMLDivElement>(null);
  const view = useRef({ start: Infinity, height: 0, atEnd: true });

  useLayoutEffect(() => {
    const { current: element } = log;
    if (!element) return;
    const { start: previousStart, height, atEnd } = view.current;
    const gotEarlier = start < previousStart && previousStart !== Infinity;
    if (gotEarlier) element.scrollTop += element.scrollHeight - height;
    else if (atEnd || start > previousStart) element.scrollTop = element.scrollHeight;
    view.current = { start, height: element.scrollHeight, atEnd: isAtEnd(element) };
  }, [start, messages, sent]);

  const groups = groupActions(messages);
  return (
    <div
      ref={log}
      className="conversation"
      role="log"
      aria-label="Conversation"
      // Focusable so that the keyboard can scroll it.
      tabIndex={0}
      onScroll={(event) => {
        view.current.atEnd = isAtEnd(event.currentTarget);
      }}
    >
      {start > 0 && (
        <button
          type="button"
          className="quiet"
          onClick={() => {
            // The button goes away at the beginning, and would take the focus with it.
            log.current?.focus({ preventScroll: true });
            onReadEarlier();
          }}
        >
          Show earlier messages
        </button>
      )}
      {messages.length === 0 && !sent && <p className="muted">Nothing to show in this part.</p>}
      {groups.map((group) => {
        const [first] = group;
        if (!first) return null;
        if (first.from === "action") return <Actions key={first.id} actions={group} />;
        const isPerson = first.from === "person";
        return <Said key={first.id} who={isPerson ? "You" : provider} isPerson={isPerson} text={first.text} />;
      })}
      {sent && <Said who="You" isPerson text={sent} />}
    </div>
  );
}

const isAtEnd = (element: HTMLElement) =>
  element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_END;

function Said({ who, isPerson, text }: { who: string; isPerson: boolean; text: string }) {
  return (
    <div className="said" data-from={isPerson ? "person" : "agent"}>
      <strong>{who}</strong>
      {/* A prompt is shown as it was typed. */}
      {isPerson ? <p>{text}</p> : <Markdown text={text} />}
    </div>
  );
}

function Actions({ actions }: { actions: Message[] }) {
  const folded = actions.length > MAX_ACTIONS ? actions.slice(0, -LAST_ACTIONS) : [];
  return (
    <div className="did">
      {folded.length > 0 && (
        <details>
          <summary>{folded.length} more actions</summary>
          <ActionList actions={folded} />
        </details>
      )}
      <ActionList actions={actions.slice(folded.length)} />
    </div>
  );
}

function ActionList({ actions }: { actions: Message[] }) {
  return (
    <ul>
      {actions.map(({ id, text }) => (
        <li key={id}>{text}</li>
      ))}
    </ul>
  );
}

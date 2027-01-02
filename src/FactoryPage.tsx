import { useRef, useState } from "react";
import { AgentPanel } from "./AgentPanel";
import { backend } from "./backend";
import { BacklogList } from "./BacklogList";
import { backlogOf } from "./domain/backlog";
import { activeRun, sessionOf } from "./domain/factory";
import { DailyStart } from "./DailyStart";
import type { FactoryControl } from "./domain/factory-control";
import type { Item, ProjectBoard, Session } from "./domain/types";
import { addAgent, connect, placeAgent, removeAgent, startLine } from "./factoryEdits";
import { Floor, type FloorEditing } from "./Floor";
import { machineState } from "./machineState";
import type { LiveSessions } from "./providers";
import { READY_LINES, type ReadyLine } from "./readyAgents";
import { RunBar } from "./RunBar";
import { RunLog } from "./RunLog";
import { SessionHistory } from "./SessionHistory";
import { useFactoryEditor } from "./useFactoryEditor";

/** One project: its factory at work, and the rest of what goes on in it. */
export function FactoryPage(props: {
  board: ProjectBoard;
  control: FactoryControl;
  live: LiveSessions | null;
  now: number;
  /** Who the person came for, if it was because of one agent. */
  agentId: string | null;
  onBack: () => void;
  onOpen: (session: Session) => void;
  onRead: (sessions: Session[]) => void;
  onNewSession: () => void;
}) {
  const { board, control, live, now, agentId, onBack, onOpen, onRead, onNewSession } = props;
  const { project, items } = board;
  const { record } = control;
  const { runs, chats } = record;
  const [selected, setSelected] = useState(agentId);
  const [wantsToEdit, setWantsToEdit] = useState(false);
  const editor = useFactoryEditor(project.path, control);
  const { undo } = editor;
  // The sessions of an earlier run may no longer be on the board.
  const [older, setOlder] = useState<Session[]>([]);
  const sessions = [...board.sessions, ...older];

  const active = activeRun(record);
  const isEditing = !active || wantsToEdit;
  const factory = isEditing ? editor.factory : active.factory;
  const run = active && isEditing ? null : (runs[0] ?? null);
  const agent = factory.agents.find(({ id }) => id === selected);

  const page = useRef<HTMLDivElement>(null);
  /** What gets the focus may only be there after the screen updates. */
  const focus = (selector: string) =>
    setTimeout(() => page.current?.querySelector<HTMLElement>(selector)?.focus());
  const bodyOf = (id: string) => `[data-agent="${id}"] .body`;

  const add = (after: string | null) => {
    const { factory: next, id } = addAgent(factory, after);
    editor.edit(next);
    setSelected(id);
  };
  const editing: FloorEditing = {
    onMove: (id, cell) => editor.edit(placeAgent(factory, id, cell)),
    onConnect: (from, to) => {
      editor.edit(connect(factory, from, to));
      setSelected(from);
    },
    onAddAfter: add,
  };

  return (
    <div className="factory" ref={page}>
      <header>
        <button type="button" onClick={onBack} autoFocus>
          Back
        </button>
        <h1>{project.name}</h1>
        <div className="actions">
          {active && (
            <button type="button" className="quiet" onClick={() => setWantsToEdit(!wantsToEdit)}>
              {wantsToEdit ? "Back to the run" : "Edit for the next run"}
            </button>
          )}
          {isEditing && factory.agents.length > 0 && (
            <button type="button" onClick={() => add(null)}>
              Add agent
            </button>
          )}
        </div>
      </header>

      {active && wantsToEdit && (
        <p className="muted notice">
          What you change is for the next run. The one going on keeps the factory it started with.
        </p>
      )}
      {control.error && (
        <p className="error" role="alert">
          {control.error}
        </p>
      )}
      {editor.error && (
        <div className="notice offer" role="alert">
          <p className="error">Your last change was not saved. {editor.error}</p>
          <button type="button" onClick={() => editor.save().catch(() => {})}>
            Save again
          </button>
        </div>
      )}
      {undo && isEditing && (
        <div className="notice offer undo" role="status">
          <p className="muted">{undo.what}</p>
          <button
            type="button"
            onClick={() => {
              editor.edit(undo.factory);
              focus(undo.focus);
            }}
          >
            Undo
          </button>
        </div>
      )}

      {factory.agents.length > 0 && (
        <RunBar
          path={project.path}
          {...{ factory, record, sessions, now }}
          onRun={async (task, startAt) => {
            await editor.save();
            await control.run(task, startAt);
            editor.forgetUndo();
            focus(".run button");
          }}
          onStop={async () => {
            await control.stop();
            focus(".run textarea");
          }}
          onSelect={(id) => {
            setSelected(id);
            focus(".panel");
          }}
        />
      )}

      {(editor.factory.agents.length > 0 || backlogOf(record).tasks.length > 0) && (
        <BacklogList
          path={project.path}
          factory={editor.factory}
          record={record}
          onAdd={control.addToBacklog}
          onRemove={async (id) => {
            await control.removeFromBacklog(id);
            focus(".backlog textarea");
          }}
          onTurn={async (on) => {
            // Pausing must not depend on anything else.
            if (on) await editor.save();
            await control.setBacklogOn(on);
            if (on) editor.forgetUndo();
          }}
        />
      )}

      {/* With an error and no agents the factory was not read, and it may have a schedule. */}
      {(editor.factory.agents.length > 0 || !control.error) && (
        <DailyStart
          {...{ record, now }}
          factory={editor.factory}
          onSet={async (daily) => {
            // Turning it off must not depend on anything else.
            if (daily.on) await editor.save();
            await control.setDaily(daily);
          }}
        />
      )}

      <div className="workshop">
        <div>
          {factory.agents.length > 0 ? (
            <Floor
              {...{ factory, run, chats, sessions, selected }}
              onSelect={setSelected}
              editing={isEditing ? editing : null}
            />
          ) : (
            // With an error the factory was not read, and it may not be empty at all.
            !control.error && (
              <EmptyFloor
                onAdd={() => add(null)}
                onStart={(line) => {
                  editor.edit(startLine(line), {
                    what: `Added "${line.name}".`,
                    focus: `.nothing li:nth-child(${READY_LINES.indexOf(line) + 1}) button`,
                  });
                  focus(".run textarea");
                }}
              />
            )
          )}

          <div className="beside">
            <section aria-labelledby="log-title">
              <h2 id="log-title">What was done</h2>
              <RunLog {...{ runs, sessions, now, onOpen }} />
            </section>
            <section aria-labelledby="rest-title">
              <h2 id="rest-title">PRs and sessions</h2>
              <PullRequests items={items} />
              <SessionHistory
                id="project-sessions"
                {...{ board, live, now, onOpen }}
                onRead={(read) => {
                  setOlder(read);
                  onRead(read);
                }}
              />
              <button type="button" onClick={onNewSession}>
                New session
              </button>
            </section>
          </div>
        </div>

        {agent && (
          <AgentPanel
            key={agent.id}
            {...{ agent, factory, run, sessions, onOpen }}
            chatId={chats[agent.id]}
            state={machineState(
              agent.id,
              factory,
              run,
              sessions,
              sessionOf({ sessionId: chats[agent.id] ?? null }, sessions),
            )}
            onDecide={(stepId, decision) =>
              control.decide(stepId, decision).finally(() => focus(".panel"))
            }
            onTalk={async (prompt) => {
              await editor.save();
              await control.talk(agent.id, prompt);
            }}
            onEdit={isEditing ? editor.edit : null}
            onRemove={() => {
              editor.edit(removeAgent(factory, agent.id), {
                what: `Removed ${agent.name}.`,
                focus: bodyOf(agent.id),
              });
              setSelected(null);
              focus(".undo button");
            }}
            onClose={() => {
              setSelected(null);
              focus(bodyOf(agent.id));
            }}
          />
        )}
      </div>
    </div>
  );
}

function EmptyFloor(props: { onAdd: () => void; onStart: (line: ReadyLine) => void }) {
  const { onAdd, onStart } = props;
  return (
    <section className="nothing">
      <h2>This factory is empty</h2>
      <p className="muted">
        Start with a line that is ready to run. All of it can be changed.
      </p>
      <ul>
        {READY_LINES.map((line) => (
          <li key={line.name}>
            <button type="button" onClick={() => onStart(line)}>
              <strong>{line.name}</strong>
              <span className="muted">{line.when}</span>
              <span>{line.agents.map(([name]) => name).join(", ")}</span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="quiet" onClick={onAdd}>
        Or add one agent
      </button>
    </section>
  );
}

function PullRequests({ items }: { items: Item[] }) {
  return (
    <ul className="items">
      {items.map(
        ({ id, status, title, reason, action }) =>
          action.kind === "open" && (
            <li key={id} data-status={status}>
              <button
                type="button"
                className="item-title link"
                title="Open the PR in the browser"
                onClick={() => void backend.openUrl(action.pr.url)}
              >
                {title}
              </button>
              <span className="reason">{reason}</span>
            </li>
          ),
      )}
    </ul>
  );
}

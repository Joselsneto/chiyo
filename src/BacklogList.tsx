import { useState } from "react";
import { backlogOf } from "./domain/backlog";
import { problemAlone } from "./domain/daily";
import { activeRun, type Factory, type FactoryRecord } from "./domain/factory";
import type { FactoryControl } from "./domain/factory-control";
import { toTitle } from "./domain/title";
import { PromptForm, usePrompt } from "./PromptForm";
import { useAction } from "./useAction";

/** The tasks that the factory goes through one after the other. Closed, it says how many are left. */
export function BacklogList(props: {
  path: string;
  /** The one that would run, and not the one of a run that is going on. */
  factory: Factory;
  record: FactoryRecord;
  /** Each one throws the reason in plain language. */
  onAdd: FactoryControl["addToBacklog"];
  onRemove: FactoryControl["removeFromBacklog"];
  onTurn: FactoryControl["setBacklogOn"];
}) {
  const { path, factory, record, onAdd, onRemove, onTurn } = props;
  const { tasks, on } = backlogOf(record);
  const isRunning = activeRun(record) !== null;
  const problem = tasks.length > 0 ? problemAlone(factory) : null;
  // Only at first: it must not close on the person when its last task starts.
  const [wasOpen] = useState(tasks.length > 0);
  const prompt = usePrompt(`backlog ${path}`, onAdd);
  const { busy, error, act } = useAction();

  return (
    <section className="backlog" aria-label="Backlog">
      <details open={wasOpen}>
        <summary>
          {tasks.length > 0 ? (
            <strong>
              Backlog: {tasks.length} {tasks.length > 1 ? "tasks" : "task"}
            </strong>
          ) : (
            "Backlog"
          )}{" "}
          {problem ? (
            <span data-status="problem">It cannot start. {problem}</span>
          ) : (
            <span className="muted">{whatIsNext(tasks.length, on, isRunning)}</span>
          )}
        </summary>
        {tasks.length > 0 && (
          <ol>
            {tasks.map(({ id, task }) => (
              <li key={id}>
                <p className="task">{task}</p>
                <button
                  type="button"
                  className="quiet"
                  aria-label={`Remove ${toTitle(task)}`}
                  disabled={busy}
                  onClick={() => void act(() => onRemove(id))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {(on || tasks.length > 0) && (
          <button
            type="button"
            className="turn"
            disabled={busy || (!on && problem !== null)}
            onClick={() => void act(() => onTurn(!on))}
          >
            {on ? "Pause the backlog" : isRunning ? "Start after this task" : "Start the backlog"}
          </button>
        )}
        <PromptForm prompt={prompt} hint="Add a task to the backlog" rows={2} action="Add" />
        <p className="muted">
          One task at a time, each one from the start of the factory. A task that waits for you holds
          the ones after it.
        </p>
      </details>
    </section>
  );
}

function whatIsNext(left: number, on: boolean, isRunning: boolean): string {
  if (!on) return left > 0 ? "Not started" : "Empty";
  const when = isRunning ? "when this task ends" : "in a moment";
  return left > 0 ? `The next one starts ${when}` : `Empty. What you add starts ${when}`;
}

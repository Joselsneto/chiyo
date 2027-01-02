import { useState } from "react";
import { CopyCommand } from "./CopyCommand";
import {
  activeRun,
  pausedUntil,
  problemIn,
  startingAgents,
  type Factory,
  type FactoryRecord,
  type Run,
} from "./domain/factory";
import type { FactoryControl } from "./domain/factory-control";
import { timeAgo, timeOfDay } from "./domain/time";
import type { Session } from "./domain/types";
import { branchesOf, stepNowOf, machineState, shippedBy } from "./machineState";
import { PromptForm, usePrompt } from "./PromptForm";
import { useAction } from "./useAction";

/** What is going on in one sentence, or the field that gets it going. */
export function RunBar(props: {
  path: string;
  factory: Factory;
  record: FactoryRecord;
  sessions: Session[];
  now: number;
  /** Throws the reason in plain language. */
  onRun: FactoryControl["run"];
  onStop: FactoryControl["stop"];
  onSelect: (agentId: string) => void;
}) {
  const { path, factory, record, sessions, now, onRun, onStop, onSelect } = props;
  const run = activeRun(record);
  if (!run) return <NewRun {...{ path, factory, onRun, onSelect, now }} last={record.runs[0]} />;

  const agents = run.factory.agents.map(({ id, name }) => ({
    id,
    name,
    startedAt: stepNowOf(run, id)?.startedAt,
    ...machineState(id, run.factory, run, sessions, null),
  }));
  const working = agents.filter(({ status }) => status === "working");
  const until = pausedUntil(run);
  return (
    <div className="run">
      <div className="now">
        {until !== null && (
          <p data-status="idle">
            Paused by the usage limit until {timeOfDay(until)}. It goes on by itself.
          </p>
        )}
        {agents
          .filter(({ status }) => status === "waiting" || status === "problem")
          .map(({ id, name, status, label }) => (
            <p key={id} data-status={status}>
              <strong>{status === "waiting" ? `${name} is waiting for you` : `${name} has a problem`}</strong>
              <button type="button" onClick={() => onSelect(id)}>
                {status === "waiting" ? label : "See what happened"}
              </button>
            </p>
          ))}
        {working.length > 0 && <p data-status="working">{whoWorks(working, now)}</p>}
        <p className="muted task">{run.task}</p>
      </div>
      <Stop onStop={onStop} pauses={record.backlog?.on ?? false} />
    </div>
  );
}

function whoWorks(working: { name: string; startedAt?: number | null }[], now: number): string {
  const names = new Intl.ListFormat("en").format(working.map(({ name }) => name));
  if (working.length > 1) return `${names} are working`;
  const minutes = Math.floor((now - (working[0]?.startedAt ?? now)) / 60_000);
  return `${names} is working${minutes > 0 ? `, ${minutes} min` : ""}`;
}

function NewRun(props: {
  path: string;
  factory: Factory;
  last: Run | undefined;
  now: number;
  onRun: FactoryControl["run"];
  onSelect: (agentId: string) => void;
}) {
  const { path, factory, last, now, onRun, onSelect } = props;
  const { agents } = factory;
  const [startAt, setStartAt] = useState("");
  const needsStart = agents.length > 0 && startingAgents(factory).length === 0;
  const first = agents.some(({ id }) => id === startAt) ? startAt : agents[0]?.id;
  const prompt = usePrompt(`task ${path}`, (task) => onRun(task, needsStart ? first : undefined));
  const problem = problemIn(factory);
  const result = shippedBy(last ?? null).findLast((step) =>
    agents.some(({ id }) => id === step.agentId),
  );
  const branches = last ? branchesOf(last) : [];
  return (
    <div className="run">
      {last?.endedAt && (
        <div className="last">
          <p className="muted">
            {last.stopped ? "You stopped the last task" : "The last task ended"}{" "}
            {timeAgo(last.endedAt, now)}
          </p>
          {result && (
            <button type="button" onClick={() => onSelect(result.agentId)}>
              See the result
            </button>
          )}
          {branches.length > 0 && (
            <>
              <p>
                The work is on the {branches.length > 1 ? "branches" : "branch"}{" "}
                <strong>{new Intl.ListFormat("en").format(branches)}</strong>
              </p>
              <CopyCommand
                command={branches.join(" ")}
                label={branches.length > 1 ? "Copy the names" : "Copy the name"}
              />
            </>
          )}
        </div>
      )}
      <PromptForm
        prompt={prompt}
        hint="What should this factory do?"
        rows={2}
        action="Run"
        blocked={problem !== null}
      >
        {problem && <p className="muted">{problem}</p>}
        {needsStart && !problem && (
          <div className="choices">
            <label>
              Everyone is in a loop. Start at
              <select value={first} onChange={(event) => setStartAt(event.target.value)}>
                {agents.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </PromptForm>
    </div>
  );
}

/** It ends the work of whoever is in the middle of it, so it asks first. */
function Stop({ onStop, pauses }: { onStop: () => Promise<void>; pauses: boolean }) {
  const [asking, setAsking] = useState<boolean | null>(null);
  const { busy, error, act } = useAction();
  if (!asking) {
    return (
      <button type="button" autoFocus={asking === false} onClick={() => setAsking(true)}>
        Stop
      </button>
    );
  }
  return (
    <div className="stop">
      <p>
        Stop the run and the agents working in it?{pauses && " The backlog is paused too."}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="button" className="quiet" disabled={busy} onClick={() => setAsking(false)}>
          Keep going
        </button>
        <button type="button" autoFocus disabled={busy} onClick={() => void act(onStop)}>
          {busy ? "Stopping…" : "Stop it"}
        </button>
      </div>
    </div>
  );
}

import { sessionOf, type Run, type Step } from "./domain/factory";
import { startedByItself } from "./domain/daily";
import { inTokens, spentIn } from "./domain/spending";
import { timeAgo } from "./domain/time";
import type { Session } from "./domain/types";
import { Markdown } from "./Markdown";

const EARLIER_SHOWN = 10;

/** What each agent did, in the last task and in the ones before. */
export function RunLog(props: {
  runs: Run[];
  sessions: Session[];
  now: number;
  onOpen: (session: Session) => void;
}) {
  const { runs, sessions, now, onOpen } = props;
  const [last, ...earlier] = runs;
  if (!last) return <p className="muted">Nothing ran here yet.</p>;
  return (
    <>
      <p className="task">{last.task}</p>
      {last.byItself && <p className="muted">{startedByItself(last, now)}</p>}
      <Steps run={last} sessions={sessions} onOpen={onOpen} />
      <Spent run={last} />
      {earlier.slice(0, EARLIER_SHOWN).map((run) => (
        <details key={run.id} className="earlier">
          <summary>
            {run.task}{" "}
            <span className="muted">
              {timeAgo(run.startedAt, now)}
              {run.byItself && ", by itself"}
            </span>
          </summary>
          <Steps run={run} sessions={sessions} onOpen={onOpen} />
          <Spent run={run} />
        </details>
      ))}
    </>
  );
}

function Steps(props: { run: Run; sessions: Session[]; onOpen: (session: Session) => void }) {
  const { run, sessions, onOpen } = props;
  return (
    <ol className="steps">
      {run.steps.map((step) => {
        const session = sessionOf(step, sessions);
        const name = run.factory.agents.find(({ id }) => id === step.agentId)?.name;
        return (
          <li key={step.id}>
            <div>
              <strong>{name}</strong>
              <span className="reason">{whatHappened(step, run)}</span>
              {step.tokens !== undefined && <span className="reason">{inTokens(step.tokens)}</span>}
              {session && (
                <button
                  type="button"
                  className="link reason"
                  aria-label={`Open the conversation of ${name}`}
                  onClick={() => onOpen(session)}
                >
                  Conversation
                </button>
              )}
            </div>
            {step.result && (
              <details>
                <summary>{firstWords(step.result)}</summary>
                <div className="result">
                  <Markdown text={step.result} />
                </div>
              </details>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Spent({ run }: { run: Run }) {
  const spent = spentIn(run);
  if (!spent) return null;
  return (
    <p className="muted spent">
      {spent.isAll ? "" : "At least "}
      {inTokens(spent.tokens)} in all, not counting the conversation that agents reread before every action
    </p>
  );
}

const NOT_OVER: Record<Exclude<Step["state"], "done" | "failed">, string> = {
  paused: "paused by the usage limit",
  ready: "waiting for others",
  starting: "starting",
  working: "working",
  approval: "waiting for you to look at the result",
  choice: "waiting for you to choose where it goes",
};

function whatHappened({ state, outcome, result, error, startedAt, endedAt }: Step, run: Run): string {
  if (state === "failed") return error ?? "has a problem";
  if (state !== "done") return run.stopped ? "stopped" : NOT_OVER[state];
  if (result === null) return "skipped";
  const minutes = startedAt && endedAt ? Math.max(1, Math.round((endedAt - startedAt) / 60_000)) : 0;
  return [minutes && `${minutes} min`, outcome && `said ${outcome}`].filter(Boolean).join(", ");
}

/** The first line, without the symbols of its formatting. */
const firstWords = (text: string) =>
  (text.split("\n").find((line) => line.trim()) ?? "").replace(/^[#>*\-\s]+|[*`]/g, "");

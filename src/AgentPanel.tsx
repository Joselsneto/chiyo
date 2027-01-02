import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChoiceFields } from "./ChoiceFields";
import {
  isSameOutcome,
  outcomesOf,
  reaches,
  sessionOf,
  type Agent,
  type Belt,
  type Decision,
  type Factory,
  type Run,
  type Step,
} from "./domain/factory";
import type { Session } from "./domain/types";
import {
  addBelt,
  changeAgent,
  changeBelt,
  makeReady,
  placeAgent,
  removeBelt,
} from "./factoryEdits";
import { Markdown } from "./Markdown";
import { lastStepOf, type MachineState } from "./machineState";
import { PromptForm, usePrompt } from "./PromptForm";
import { READY_AGENTS } from "./readyAgents";
import { useAction } from "./useAction";

/** Everything about one agent: what it is doing, what it does, and a way to talk to it alone. */
export function AgentPanel(props: {
  agent: Agent;
  factory: Factory;
  run: Run | null;
  state: MachineState;
  sessions: Session[];
  chatId: string | undefined;
  /** Throws the reason in plain language, and so does `onTalk`. */
  onDecide: (stepId: string, decision: Decision) => Promise<void>;
  onTalk: (prompt: string) => Promise<void>;
  onOpen: (session: Session) => void;
  /** Null while the floor shows a run, which keeps the factory it started with. */
  onEdit: ((factory: Factory) => void) | null;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { agent, factory, run, state, sessions, chatId, onDecide, onTalk, onOpen } = props;
  const { onEdit, onRemove, onClose } = props;
  const { id, name, instructions } = agent;
  const step = lastStepOf(run, id);
  const chat = sessionOf({ sessionId: chatId ?? null }, sessions);
  const talk = usePrompt(`talk ${id}`, onTalk);
  const panel = useRef<HTMLElement>(null);

  // A new agent still has to be told what it does. For the others, the panel is read from the top.
  useEffect(() => {
    if (onEdit && !instructions) {
      const field = panel.current?.querySelector("input");
      // Selecting the text does not focus it in every browser.
      field?.focus();
      field?.select();
    } else panel.current?.focus({ preventScroll: true });
    // In a narrow window it comes after the floor, where it could open without being seen.
    const { top = 0 } = panel.current?.getBoundingClientRect() ?? {};
    if (top > window.innerHeight * 0.8) panel.current?.scrollIntoView?.();
  }, []);

  const closeOnEsc = (event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
  };
  return (
    <aside
      ref={panel}
      className="panel"
      aria-label={name}
      data-status={state.status}
      tabIndex={-1}
      onKeyDown={closeOnEsc}
    >
      <div className="heading">
        <div>
          <h2>{name || "No name"}</h2>
          <p className="status">{state.label}</p>
        </div>
        <button type="button" className="quiet" onClick={onClose}>
          Close
        </button>
      </div>

      {run && step && (
        <StepNow
          key={step.id}
          step={step}
          run={run}
          session={sessionOf(step, sessions)}
          onOpen={onOpen}
          onDecide={(decision) => onDecide(step.id, decision)}
        />
      )}

      {onEdit ? (
        <Settings {...{ agent, factory, onEdit, onRemove }} />
      ) : (
        <section>
          <h3>What it does</h3>
          <p className="instructions">{instructions || "It has no instructions."}</p>
        </section>
      )}

      <section>
        <h3>Talk to it alone</h3>
        {chat && (
          <button type="button" onClick={() => onOpen(chat)}>
            Continue your talk with it
          </button>
        )}
        <PromptForm
          prompt={talk}
          hint="This starts a new conversation, which knows nothing about the run."
          rows={2}
        />
      </section>
    </aside>
  );
}

/** What it did or is doing in the run, and what the person can do about it. */
function StepNow(props: {
  step: Step;
  run: Run;
  session: Session | null;
  onOpen: (session: Session) => void;
  onDecide: (decision: Decision) => Promise<void>;
}) {
  const { step, run, session, onOpen, onDecide } = props;
  const { factory, steps } = run;
  const { agentId, state, result, outcome, error } = step;
  const asksToGoOn = state === "failed" && step.atCeiling;
  const { busy, error: refused, act, clear } = useAction();
  // Why a decision was refused while it worked is no longer true once it ends.
  useEffect(() => (state === "working" ? clear : undefined), [state]);
  const outcomes = outcomesOf(factory, agentId);
  const isOver = run.endedAt !== null;
  const isAlone = steps.every((one) => one === step || one.state === "done");

  const decide = (label: string, decision: Decision) => (
    <button
      key={label}
      type="button"
      disabled={busy}
      onClick={() => void act(() => onDecide(decision))}
    >
      {label}
    </button>
  );
  const passTo = (one: string | null) => {
    const names = receiversOf(factory, agentId, one);
    if (names) return `${one ? `${one}:` : "Pass it on"} to ${names}`;
    const ending = isAlone ? "finish the run" : "finish this part";
    return one ? `${one}: ${ending}` : `Approve and ${ending}`;
  };
  const passOn = (outcomes.length > 0 ? outcomes : [null]).map((one) =>
    decide(passTo(one), { kind: "pass", outcome: one }),
  );
  const goWithout = decide(isAlone ? "End the run here" : "Go on without it", {
    kind: "pass",
    outcome: null,
  });
  const decisions: Partial<Record<Step["state"], ReactNode>> = {
    approval: passOn,
    choice: passOn,
    failed: goWithout,
    paused: goWithout,
  };
  const canDecide = isOver ? undefined : decisions[state];
  return (
    <section>
      {canDecide && state === "choice" && <p>It did not say where its result goes. Choose for it.</p>}
      {canDecide && state === "approval" && (
        <p>{outcome ? `It says: ${outcome}. You decide.` : "Its result moves on when you say so."}</p>
      )}
      {error && <p className={state === "paused" || asksToGoOn ? undefined : "error"}>{error}</p>}
      {canDecide && state === "paused" && (
        <p>It goes on by itself when the limit ends, in the same conversation.</p>
      )}
      {result && (
        // With the run over, its result is what the person came for.
        <details open={isOver || canDecide !== undefined}>
          <summary>Its result</summary>
          {/* Focusable so that the keyboard can scroll it. */}
          <div className="result" tabIndex={0} role="region" aria-label="Its result">
            <Markdown text={result} />
          </div>
        </details>
      )}
      <div className="decisions">
        {canDecide}
        {canDecide && decide(asksToGoOn ? "Go on" : "Try again", { kind: "retry" })}
        {session && (
          <button type="button" onClick={() => onOpen(session)}>
            {canDecide && step.result !== null ? "Ask for a change" : "Open its conversation"}
          </button>
        )}
      </div>
      {refused && (
        <p className="error" role="alert">
          {refused}
        </p>
      )}
    </section>
  );
}

/** Empty when the result leaves the factory. */
function receiversOf({ agents, belts }: Factory, from: string, outcome: string | null): string {
  const names = belts
    .filter((belt) => belt.from === from)
    .filter(({ when }) => when === null || (outcome !== null && isSameOutcome(when, outcome)))
    .flatMap(({ to }) => agents.find(({ id }) => id === to)?.name ?? []);
  return new Intl.ListFormat("en").format(names);
}

const BLANK = "";

const PLACES = [
  ["Left", -1, 0],
  ["Right", 1, 0],
  ["Up", 0, -1],
  ["Down", 0, 1],
] as const;

function Settings(props: {
  agent: Agent;
  factory: Factory;
  onEdit: (factory: Factory) => void;
  onRemove: () => void;
}) {
  const { agent, factory, onEdit, onRemove } = props;
  const { id, name, instructions, chosen, needsApproval, x, y } = agent;
  const change = (part: Partial<Agent>) => onEdit(changeAgent(factory, id, part));
  const [wasBlank] = useState(!instructions);
  const ready = READY_AGENTS.find((one) => one.instructions === instructions);
  return (
    <section className="settings">
      <label>
        Name
        <input value={name} onChange={(event) => change({ name: event.target.value })} />
      </label>
      {wasBlank && (
        <label>
          Start from
          <select
            value={ready?.name ?? BLANK}
            // It would take the place of what the person wrote.
            disabled={!ready && instructions !== ""}
            onChange={({ target }) => {
              const next = READY_AGENTS.find((one) => one.name === target.value);
              onEdit(next ? makeReady(factory, id, next) : changeAgent(factory, id, { instructions: "" }));
            }}
          >
            <option value={BLANK}>Blank</option>
            {READY_AGENTS.map((one) => (
              <option key={one.name}>{one.name}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        What it does
        <textarea
          rows={7}
          value={instructions}
          placeholder="Translate the texts that changed. Keep the tone of the ones that exist."
          onChange={(event) => change({ instructions: event.target.value })}
        />
      </label>
      <ChoiceFields chosen={chosen} onChange={(next) => change({ chosen: next })} />
      <label className="check">
        <input
          type="checkbox"
          checked={needsApproval}
          onChange={(event) => change({ needsApproval: event.target.checked })}
        />
        Show me its result before it moves on
      </label>
      <Deliveries {...{ agent, factory, onEdit }} />
      <h3>Move it</h3>
      <div className="decisions">
        {PLACES.map(([label, dx, dy]) => {
          const moved = placeAgent(factory, id, { x: x + dx, y: y + dy });
          return (
            <button
              key={label}
              type="button"
              disabled={moved === factory}
              onClick={() => onEdit(moved)}
            >
              {label}
            </button>
          );
        })}
      </div>
      <button type="button" className="quiet remove" onClick={onRemove}>
        Remove this agent
      </button>
    </section>
  );
}

const OUT = "";

/** The belts that leave it. What the mouse does by dragging, and more, for the keyboard. */
function Deliveries(props: {
  agent: Agent;
  factory: Factory;
  onEdit: (factory: Factory) => void;
}) {
  const { agent, factory, onEdit } = props;
  const own = factory.belts.filter(({ from }) => from === agent.id);
  const others = factory.agents.filter(({ id }) => id !== agent.id);
  const endsHere = outcomesOf(factory, agent.id).some(
    (outcome) => !own.some(({ when }) => when === null || isSameOutcome(when, outcome)),
  );
  const list = useRef<HTMLUListElement>(null);
  const add = () => {
    // Nobody who already comes before it, or the line would become a loop without being asked to.
    const next = others.find(
      ({ id }) => !own.some(({ to }) => to === id) && !reaches(factory.belts, id, agent.id),
    );
    onEdit(addBelt(factory, { from: agent.id, to: next?.id ?? null, when: null }));
    setTimeout(() => list.current?.querySelector<HTMLElement>("li:last-child select")?.focus());
  };
  const update = (belt: Belt, change: Partial<Belt>) => onEdit(changeBelt(factory, belt, change));
  return (
    <>
      <h3>Delivers to</h3>
      {own.length === 0 && <p className="muted">Nobody yet. Its result leaves the factory.</p>}
      <ul className="deliveries" ref={list}>
        {own.map((belt, index) => (
          <li key={index}>
            <label>
              Who
              <select
                value={belt.to ?? OUT}
                onChange={(event) => update(belt, { to: event.target.value || null })}
              >
                {others.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
                <option value={OUT}>Out of the factory</option>
              </select>
            </label>
            <label>
              Only if it says
              <input
                value={belt.when ?? ""}
                placeholder="anything"
                onChange={(event) => update(belt, { when: event.target.value || null })}
              />
            </label>
            <button
              type="button"
              className="quiet"
              aria-label={`Remove delivery ${index + 1}`}
              onClick={() => onEdit(removeBelt(factory, belt))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {endsHere && (
        <p className="muted">If it is not {own[0]?.when}, its result leaves the factory.</p>
      )}
      <button type="button" onClick={add}>
        Add a delivery
      </button>
    </>
  );
}

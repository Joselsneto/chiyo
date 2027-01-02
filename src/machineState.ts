import { pausedUntil, reaches, sessionOf, type Factory, type Run, type Step } from "./domain/factory";
import { canDecide } from "./domain/factory-run";
import { timeOfDay } from "./domain/time";
import type { Session, Status } from "./domain/types";
import { routeId } from "./floorPlan";

/** What a machine shows, seen from across the room. */
export interface MachineState {
  status: Status;
  /** In the same words as the board. */
  label: string;
  /** Where the box is stopped, if it is at this machine. */
  box: "entrance" | "bench" | "exit" | null;
}

const IDLE: MachineState = { status: "idle", label: "Idle", box: null };

/** Of several turns, the first that waits for the person, or else the first open one, or the last. */
export const stepNowOf = (run: Run | null, agentId: string): Step | null => {
  const own = run?.steps.filter((step) => step.agentId === agentId) ?? [];
  const isForPerson = (step: Step) => canDecide(step) && step.state !== "paused";
  return own.find(isForPerson) ?? own.find(({ state }) => state !== "done") ?? own.at(-1) ?? null;
};

/** `chat` is the agent's session outside a run. It only shows while the run does not need it. */
export function machineState(
  agentId: string,
  { agents, belts }: Factory,
  run: Run | null,
  sessions: Session[],
  chat: Session | null,
): MachineState {
  const step = stepNowOf(run, agentId);
  const isLoose = belts.length > 0 && !belts.some(({ from, to }) => from === agentId || to === agentId);
  const isBlank = !agents.find(({ id }) => id === agentId)?.instructions.trim();
  const label = isLoose ? "Not connected" : isBlank ? "No instructions yet" : IDLE.label;
  const inRun = run && step ? stepState(step, run, sessions) : { ...IDLE, label };
  if (inRun.status !== "idle" || !chat || chat.state === "finished") return inRun;
  return working(chat, null);
}

function stepState(step: Step, run: Run, sessions: Session[]): MachineState {
  if (run.stopped && step.state !== "done") return { ...IDLE, label: "Stopped" };
  switch (step.state) {
    case "ready":
      return { status: "idle", label: awaited(step, run), box: "entrance" };
    case "starting":
      return { status: "working", label: "Starting", box: "bench" };
    case "working":
      return working(sessionOf(step, sessions), ordinal(step, run));
    case "approval":
      return { status: "waiting", label: "Look at the result", box: "exit" };
    case "choice":
      return { status: "waiting", label: "Choose where it goes", box: "exit" };
    case "paused":
      return { status: "idle", label: `Paused until ${timeOfDay(step.resumesAt ?? 0)}`, box: "bench" };
    case "failed":
      if (step.atCeiling) return { status: "waiting", label: "Asks to go on", box: "entrance" };
      return { status: "problem", label: "Has a problem", box: "bench" };
    case "done":
      return { ...IDLE, label: step.result === null ? "Skipped" : "Done" };
  }
}

function working(session: Session | null, time: string | null): MachineState {
  switch (session?.state) {
    case "question":
      return { status: "waiting", label: "Needs your answer", box: "bench" };
    case "permission":
      return { status: "waiting", label: "Asks for permission", box: "bench" };
    case "stalled":
      return { status: "problem", label: "Went quiet", box: "bench" };
    default:
      return { status: "working", label: time ? `Working, ${time} time` : "Working", box: "bench" };
  }
}

function ordinal(step: Step, run: Run): string | null {
  const times = run.steps.filter(({ agentId }) => agentId === step.agentId).indexOf(step) + 1;
  if (times === 1) return null;
  return times === 2 ? "2nd" : times === 3 ? "3rd" : `${times}th`;
}

function awaited(step: Step, run: Run): string {
  const { steps, factory } = run;
  const names = factory.agents
    .filter(({ id }) => id !== step.agentId && reaches(factory.belts, id, step.agentId))
    .filter(({ id }) => steps.some(({ agentId, state }) => agentId === id && state !== "done"))
    .map(({ name }) => name);
  if (names.length > 0) return `Waiting for ${new Intl.ListFormat("en").format(names)}`;
  return pausedUntil(run) === null ? "Waiting for the others" : "Waiting for the usage limit";
}

/** The steps whose result left the factory, in order. */
export function shippedBy(run: Run | null): Step[] {
  const passedOn = new Set(run?.steps.flatMap(({ from }) => from));
  const isOut = ({ id, state, result }: Step) =>
    state === "done" && result !== null && !passedOn.has(id);
  return run?.steps.filter(isOut) ?? [];
}

/** Where the work that left the factory is, when it is not in the project's own folder. */
export function branchesOf(run: Run): string[] {
  const apart = shippedBy(run).filter(({ cwd }) => cwd !== run.path);
  return [...new Set(apart.flatMap(({ branch }) => branch ?? []))];
}

/** Everything that went over a belt in a run, in order. */
export function deliveriesOf(run: Run | null): { id: string; route: string }[] {
  if (!run) return [];
  const agentOf = new Map(run.steps.map(({ id, agentId }) => [id, agentId]));
  const received = run.steps.flatMap(({ id, agentId, from }) =>
    (from.length > 0 ? from : [null]).map((sender) => ({
      id: `${sender ?? "task"} ${id}`,
      route: routeId(sender === null ? null : (agentOf.get(sender) ?? null), agentId),
    })),
  );
  const out = shippedBy(run).map(({ id, agentId }) => ({
    id: `${id} out`,
    route: routeId(agentId, null),
  }));
  return [...received, ...out];
}

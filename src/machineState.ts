import { reaches, sessionOf, type Factory, type Run, type Step } from "./domain/factory";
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

export const lastStepOf = (run: Run | null, agentId: string): Step | null =>
  run?.steps.findLast((step) => step.agentId === agentId) ?? null;

/** `chat` is the agent's session outside a run. It only shows while the run does not need it. */
export function machineState(
  agentId: string,
  { belts }: Factory,
  run: Run | null,
  sessions: Session[],
  chat: Session | null,
): MachineState {
  const step = lastStepOf(run, agentId);
  const isLoose = belts.length > 0 && !belts.some(({ from, to }) => from === agentId || to === agentId);
  const idle = isLoose ? { ...IDLE, label: "Not connected" } : IDLE;
  const inRun = run && step ? stepState(step, run, sessions) : idle;
  if (inRun.status !== "idle" || !chat || chat.state === "finished") return inRun;
  return working(chat, null);
}

function stepState(step: Step, run: Run, sessions: Session[]): MachineState {
  if (run.stopped && step.state !== "done") return { ...IDLE, label: "Stopped" };
  switch (step.state) {
    case "ready":
      return { status: "idle", label: `Waiting for ${awaited(step, run)}`, box: "entrance" };
    case "starting":
      return { status: "working", label: "Starting", box: "bench" };
    case "working":
      return working(sessionOf(step, sessions), ordinal(step, run));
    case "approval":
      return { status: "waiting", label: "Look at the result", box: "exit" };
    case "choice":
      return { status: "waiting", label: "Choose where it goes", box: "exit" };
    case "failed":
      return { status: "problem", label: "Has a problem", box: "bench" };
    case "done":
      return { ...IDLE, label: "Done" };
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

function awaited(step: Step, { steps, factory }: Run): string {
  const names = factory.agents
    .filter(({ id }) => id !== step.agentId && reaches(factory.belts, id, step.agentId))
    .filter(({ id }) => steps.some(({ agentId, state }) => agentId === id && state !== "done"))
    .map(({ name }) => name);
  return names.join(" and ") || "the others";
}

/** Everything that went over a belt in a run, in order. */
export function deliveriesOf(run: Run | null): { id: string; route: string }[] {
  if (!run) return [];
  const agentOf = new Map(run.steps.map(({ id, agentId }) => [id, agentId]));
  const passedOn = new Set(run.steps.flatMap(({ from }) => from));
  return run.steps.flatMap(({ id, agentId, from, state }) => [
    ...(from.length > 0 ? from : [null]).map((sender) => ({
      id: `${run.id} ${sender ?? "task"} ${id}`,
      route: routeId(sender === null ? null : (agentOf.get(sender) ?? null), agentId),
    })),
    ...(state === "done" && !passedOn.has(id)
      ? [{ id: `${run.id} ${id} out`, route: routeId(agentId, null) }]
      : []),
  ]);
}

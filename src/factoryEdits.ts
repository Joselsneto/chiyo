import type { Agent, Belt, Factory } from "./domain/factory";
import type { Point } from "./floorPlan";

/** What the person can change in a factory. Each one returns it as it should be. */

const PLANNER = `Turn the task into a short plan that someone else can follow. Do not change any file.
First read the project's own instructions and the parts the task touches.
Answer with:
- What will be different when it is done.
- Where to change what, step by step.
- How to check that it works.
- What to leave alone.
Choose the smallest change that does the task. If something is unclear, take the simplest reading and say which one.`;

const BUILDER = `Do the task, following the plan if there is one. If you got a review, fix every point in it and nothing else.
Follow the project's own instructions and match the style of what is already there.
Before you finish, check your work the way the plan or the project says. If something still fails, say so plainly.
Answer with what you changed, how you checked it and what you saw, and anything left undone.`;

const REVIEWER = `Check the work against the task. Do not change any file.
Look at everything that changed and repeat the checks yourself, instead of trusting what you were told.
Ask for changes only for a real problem: the task is not done, something broke, or a check fails. Taste is not a reason.
For each problem, say where it is, what is wrong and how you know.
Choose approved when no real problem is left, otherwise choose changes.`;

function newAgent(name: string, { x, y }: Point, instructions = ""): Agent {
  return { id: crypto.randomUUID(), name, instructions, chosen: {}, needsApproval: false, x, y };
}

/** A small line that already works, to start from. */
export function firstLine(): Factory {
  const planner = newAgent("Planner", { x: 0, y: 0 }, PLANNER);
  const builder = newAgent("Builder", { x: 1, y: 0 }, BUILDER);
  const reviewer = newAgent("Reviewer", { x: 2, y: 0 }, REVIEWER);
  return {
    agents: [planner, builder, reviewer],
    belts: [
      { from: planner.id, to: builder.id, when: null },
      { from: builder.id, to: reviewer.id, when: null },
      { from: reviewer.id, to: builder.id, when: "changes" },
      { from: reviewer.id, to: null, when: "approved" },
    ],
  };
}

/** After another agent, it gets that one's result. Without one, it is not connected to anything. */
export function addAgent(factory: Factory, after: string | null): { factory: Factory; id: string } {
  const { agents, belts } = factory;
  const sender = agents.find(({ id }) => id === after);
  const isFree = (x: number, y: number) => !agents.some((agent) => agent.x === x && agent.y === y);
  const x = sender ? sender.x + 1 : 0;
  let y = sender?.y ?? 0;
  while (!isFree(x, y)) y++;

  const names = new Set(agents.map(({ name }) => name));
  let number = agents.length + 1;
  while (names.has(`Agent ${number}`)) number++;

  const agent = newAgent(`Agent ${number}`, { x, y });
  const belt = sender && { from: sender.id, to: agent.id, when: null };
  return {
    factory: { agents: [...agents, agent], belts: belt ? [...belts, belt] : belts },
    id: agent.id,
  };
}

export function changeAgent(factory: Factory, id: string, change: Partial<Agent>): Factory {
  return {
    ...factory,
    agents: factory.agents.map((agent) => (agent.id === id ? { ...agent, ...change } : agent)),
  };
}

export function removeAgent({ agents, belts }: Factory, id: string): Factory {
  return {
    agents: agents.filter((agent) => agent.id !== id),
    belts: belts.filter(({ from, to }) => from !== id && to !== id),
  };
}

/** Where a machine can really go: at most one cell beyond the others, or the floor would be endless. */
export function nearestCell({ agents }: Factory, id: string, { x, y }: Point): Point {
  const others = agents.filter((agent) => agent.id !== id);
  const within = (value: number, taken: number[]) =>
    Math.min(Math.max(0, value), Math.max(-1, ...taken) + 1);
  return {
    x: within(
      x,
      others.map((agent) => agent.x),
    ),
    y: within(
      y,
      others.map((agent) => agent.y),
    ),
  };
}

/** Whoever was in that cell goes to where the other one came from. */
export function placeAgent(factory: Factory, id: string, cell: Point): Factory {
  const { x, y } = nearestCell(factory, id, cell);
  const moved = factory.agents.find((agent) => agent.id === id);
  if (!moved || (moved.x === x && moved.y === y)) return factory;
  const there = factory.agents.find((agent) => agent.x === x && agent.y === y);
  const swapped = there ? changeAgent(factory, there.id, { x: moved.x, y: moved.y }) : factory;
  return changeAgent(swapped, id, { x, y });
}

/** Two belts between the same agents are only useful for two outcomes, and that is not a drag. */
export function connect(factory: Factory, from: string, to: string | null): Factory {
  const isConnected = factory.belts.some((belt) => belt.from === from && belt.to === to);
  return isConnected ? factory : addBelt(factory, { from, to, when: null });
}

export const addBelt = (factory: Factory, belt: Belt): Factory => ({
  ...factory,
  belts: [...factory.belts, belt],
});

export const changeBelt = (factory: Factory, old: Belt, change: Partial<Belt>): Factory => ({
  ...factory,
  belts: factory.belts.map((belt) => (belt === old ? { ...belt, ...change } : belt)),
});

export const removeBelt = (factory: Factory, old: Belt): Factory => ({
  ...factory,
  belts: factory.belts.filter((belt) => belt !== old),
});

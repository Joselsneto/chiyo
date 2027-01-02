import type { Agent, Belt, Factory } from "./domain/factory";
import type { Point } from "./floorPlan";
import { READY_AGENTS, type ReadyAgent, type ReadyLine } from "./readyAgents";

/** What the person can change in a factory. Each one returns it as it should be. */

function newAgent(name: string, { x, y }: Point, instructions = ""): Agent {
  return { id: crypto.randomUUID(), name, instructions, chosen: {}, needsApproval: false, x, y };
}

export function startLine({ agents: places, belts }: ReadyLine): Factory {
  const agents = places.map(([name, x, y]) =>
    newAgent(name, { x, y }, READY_AGENTS.find((ready) => ready.name === name)?.instructions),
  );
  const idOf = (name: string | null) => agents.find((agent) => agent.name === name)?.id ?? null;
  return {
    agents,
    belts: belts.map(([from, to, when = null]) => ({ from: idOf(from)!, to: idOf(to), when })),
  };
}

/** The agent becomes like a ready one. A name that the person gave it stays. */
export function makeReady(factory: Factory, id: string, { name, instructions }: ReadyAgent): Factory {
  const others = factory.agents.filter((agent) => agent.id !== id);
  const current = factory.agents.find((agent) => agent.id === id)?.name.trim() ?? "";
  const given = ["", "Agent", ...READY_AGENTS.map((ready) => ready.name)];
  if (!given.includes(current.replace(/ \d+$/, ""))) return changeAgent(factory, id, { instructions });
  const names = new Set(others.map((agent) => agent.name));
  let free = name;
  for (let number = 2; names.has(free); number++) free = `${name} ${number}`;
  return changeAgent(factory, id, { name: free, instructions });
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

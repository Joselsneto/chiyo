import type { Agent, Factory } from "./factory";

/**
 * A factory in short form, for tests: "A>B B-changes>A B-approved>dock C". `dock` is where results
 * leave, and a name alone is an agent without belts.
 */
export function drawn(drawing: string, over: Record<string, Partial<Agent>> = {}): Factory {
  const names = new Set<string>();
  const belts = drawing.split(" ").flatMap((part) => {
    const [, from = "", when = null, to = null] = /^(\w+)(?:-([^>]+))?(?:>(\w+))?$/.exec(part) ?? [];
    for (const name of [from, to]) if (name && name !== "dock") names.add(name);
    return to ? [{ from, to: to === "dock" ? null : to, when }] : [];
  });
  const agents = [...names].map((id, x) => ({
    id,
    name: id,
    instructions: `Do ${id}.`,
    chosen: {},
    needsApproval: false,
    x,
    y: 0,
    ...over[id],
  }));
  return { agents, belts };
}

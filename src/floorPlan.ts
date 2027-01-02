import type { Agent, Factory } from "./domain/factory";
import { outcomesOf } from "./domain/factory";

/** Where everything stands on the floor, in pixels. One machine per cell, and belts in the aisles. */

export const CELL = { width: 244, height: 262 };
export const MACHINE = { width: 152, height: 184 };
/** The strip on each side where tasks come in and results leave. */
export const DOCK = 64;
/** From the top of a cell to the middle of the belts that go through its machine. */
const BELT_Y = 99;
const LEFT = DOCK + 8;
const AISLE_Y = 227;
const LANE = 23;
const CORNER = 13;
/** From the middle of a machine to where a belt comes up to it, or leaves it, from below. */
const PORT = 32;

export interface Point {
  x: number;
  y: number;
}

/** A belt as it is drawn. Two that join the same agents are drawn as one. */
export interface Route {
  id: string;
  /** Null is the loading dock. */
  from: string | null;
  /** Null is the shipping dock. */
  to: string | null;
  /** The outcomes it carries. Empty carries any. */
  outcomes: string[];
  path: string;
  /** The last stretch, where the arrow goes. */
  end: [Point, Point];
  sign: Sign | null;
}

/** Where a belt passes over another one it has nothing to do with. */
export interface Bridge extends Point {
  /** The one on top. There it always goes up or down. */
  route: string;
}

/** `x` and `y` are its middle. */
export interface Sign extends Point {
  text: string;
  /** At most. What the text really takes is only known on the screen. */
  width: number;
}

export interface Plan {
  width: number;
  height: number;
  columns: number;
  rows: number;
  routes: Route[];
  bridges: Bridge[];
}

export const routeId = (from: string | null, to: string | null) => `${from ?? ""}>${to ?? ""}`;

/** The top left corner of the machine in a cell. */
export const placeOf = ({ x, y }: Point): Point => ({
  x: LEFT + x * CELL.width + (CELL.width - MACHINE.width) / 2,
  y: y * CELL.height,
});

/** The cell under a point of the floor. */
export const cellAt = ({ x, y }: Point): Point => ({
  x: Math.floor((x - LEFT) / CELL.width),
  y: Math.floor(y / CELL.height),
});

const columnsOf = ({ agents }: Factory) => Math.max(1, ...agents.map(({ x }) => x + 1));
const widthFor = (columns: number) => LEFT * 2 + columns * CELL.width;
export const widthOf = (factory: Factory) => widthFor(columnsOf(factory));

/**
 * `starts` are the agents that get the task itself.
 * `spare` leaves that many empty cells to the right and below, for a machine to be moved to.
 */
export function planFloor(factory: Factory, starts: string[], spare = 0): Plan {
  const { agents } = factory;
  const columns = columnsOf(factory) + spare;
  const rows = Math.max(1, ...agents.map(({ y }) => y + 1)) + spare;
  const lines = linesOf(factory, starts);
  const taken = new Set(agents.map(({ x, y }) => `${x},${y}`));
  const drafts = lines.map((line) => ({ line, turns: turnsOf(line, columns, taken) }));
  const lanes = lanesOf(drafts);
  const signs: Sign[] = [];
  const drawn = drafts.map(({ line, turns }, index) => ({
    line,
    points: pointsOf(turns, lanes[index] ?? []),
  }));
  const routes = drawn.map(
    ({ line, points }): Route => ({
      id: line.id,
      from: line.from?.id ?? null,
      to: line.to?.id ?? null,
      outcomes: line.outcomes,
      path: roundedPath(points),
      end: points.slice(-2) as [Point, Point],
      sign: signOf(
        line.outcomes,
        points,
        drawn.filter((other) => other.line !== line).map((other) => other.points),
        signs,
      ),
    }),
  );
  return {
    width: widthFor(columns),
    height: rows * CELL.height + 20,
    columns,
    rows,
    routes,
    bridges: bridgesOf(drawn),
  };
}

interface Line {
  id: string;
  from: Agent | null;
  to: Agent | null;
  outcomes: string[];
}

/** The belts, plus the ones nobody has to draw: from the loading dock and to the shipping dock. */
function linesOf(factory: Factory, starts: string[]): Line[] {
  const { agents, belts } = factory;
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const lines = new Map<string, Line>();
  const add = (from: Agent | null, to: Agent | null, when: string | null) => {
    const id = routeId(from?.id ?? null, to?.id ?? null);
    const line = lines.get(id) ?? { id, from, to, outcomes: [] };
    if (when) line.outcomes.push(when);
    lines.set(id, line);
  };
  for (const { from, to, when } of belts) {
    const source = byId.get(from);
    const target = to === null ? null : byId.get(to);
    if (source && target !== undefined) add(source, target, when);
  }
  for (const agent of agents) {
    const own = belts.filter(({ from }) => from === agent.id);
    if (starts.includes(agent.id)) add(null, agent, null);
    if (own.length === 0 && (starts.includes(agent.id) || belts.some(({ to }) => to === agent.id))) {
      add(agent, null, null);
    }
    // An answer that none of its belts carries also leaves.
    const carried = own.map(({ when }) => when);
    if (own.length > 0 && !carried.includes(null)) {
      outcomesOf(factory, agent.id)
        .filter((outcome) => !carried.includes(outcome))
        .forEach((outcome) => add(agent, null, outcome));
    }
  }
  return [...lines.values()];
}

const isJoined = (a: Line, b: Line) => a.from === b.from || a.to === b.to;

function bridgesOf(drawn: { line: Line; points: Point[] }[]): Bridge[] {
  const stretches = drawn.flatMap(({ line, points }) =>
    points.slice(1).map((q, index) => ({ line, p: points[index]!, q })),
  );
  const isInside = (value: number, a: number, b: number) =>
    value > Math.min(a, b) && value < Math.max(a, b);
  return stretches
    .filter(({ p, q }) => p.x === q.x)
    .flatMap(({ line, p: { x, y }, q }) =>
      stretches
        .filter((other) => other.p.y === other.q.y && !isJoined(line, other.line))
        .filter(({ p, q: end }) => isInside(x, p.x, end.x) && isInside(p.y, y, q.y))
        .map(({ p }) => ({ x, y: p.y, route: line.id })),
    );
}

/** A stretch of a belt. In an aisle it can move aside to let others through. */
interface Stretch {
  along: "x" | "y";
  at: number;
  aisle?: string;
}

interface Turns {
  start: Point;
  stretches: Stretch[];
  end: Point;
}

/** The first and last aisles are next to a dock, which would cover their belts. */
const FROM_DOCK = 12;
const rowAisle = (row: number): Stretch => ({
  along: "x",
  at: row * CELL.height + AISLE_Y,
  aisle: `row ${row}`,
});
const beltY = (row: number) => row * CELL.height + BELT_Y;
const middle = (column: number) => LEFT + (column + 0.5) * CELL.width;

function turnsOf({ from, to }: Line, columns: number, taken: Set<string>): Turns {
  const row = (from ?? to)?.y ?? 0;
  const a = from ?? { x: -1, y: row };
  const b = to ?? { x: columns, y: row };
  const isClear = (y: number) => {
    for (let x = a.x + 1; x < b.x; x++) if (taken.has(`${x},${y}`)) return false;
    return true;
  };
  const exit = { x: from ? middle(a.x) + MACHINE.width / 2 : DOCK, y: beltY(a.y) };
  const entry = {
    x: to ? middle(b.x) - MACHINE.width / 2 : widthFor(columns) - DOCK,
    y: beltY(b.y),
  };
  const columnAisle = (column: number): Stretch => {
    const aside = column === 0 ? FROM_DOCK : column === columns ? -FROM_DOCK : 0;
    return { along: "y", at: LEFT + column * CELL.width + aside, aisle: `column ${column}` };
  };
  const level = (y: number): Stretch => ({ along: "x", at: beltY(y) });

  if (b.x > a.x) {
    const between = (...stretches: Stretch[]) => ({ start: exit, stretches, end: entry });
    if (a.y === b.y && isClear(a.y)) return between(level(a.y));
    if (a.y !== b.y && isClear(a.y)) return between(level(a.y), columnAisle(b.x), level(b.y));
    if (a.y !== b.y && isClear(b.y)) return between(level(a.y), columnAisle(a.x + 1), level(b.y));
    return between(
      level(a.y),
      columnAisle(a.x + 1),
      rowAisle(b.y > a.y ? b.y - 1 : b.y),
      columnAisle(b.x),
      level(b.y),
    );
  }

  // Going back, it passes in front of the machines instead of around them.
  const below = (cell: Point, side: number) => ({
    x: middle(cell.x) + side * PORT,
    y: cell.y * CELL.height + MACHINE.height,
  });
  const down: Stretch = { along: "y", at: below(a, 1).x };
  const up: Stretch = { along: "y", at: below(b, -1).x };
  if (b.y > a.y) {
    return {
      start: below(a, 1),
      stretches: [down, rowAisle(a.y), columnAisle(b.x), level(b.y)],
      end: entry,
    };
  }
  return b.y === a.y
    ? { start: below(a, 1), stretches: [down, rowAisle(a.y), up], end: below(b, -1) }
    : {
        start: exit,
        stretches: [level(a.y), columnAisle(a.x + 1), rowAisle(b.y), up],
        end: below(b, -1),
      };
}

/**
 * How far each stretch moves aside. Belts that leave the same agent, or arrive at the same one, can
 * share a lane, because there they really are one belt that splits or joins.
 */
function lanesOf(drafts: { line: Line; turns: Turns }[]): number[][] {
  const used: { aisle: string; lane: number; lo: number; hi: number; line: Line }[] = [];
  return drafts.map(({ line, turns }) => {
    const points = pointsOf(turns, []);
    return turns.stretches.map(({ along, aisle }, index) => {
      if (!aisle) return 0;
      const [p, q] = [points[index]!, points[index + 1]!];
      const lo = Math.min(p[along], q[along]) - LANE;
      const hi = Math.max(p[along], q[along]) + LANE;
      const isFree = (lane: number) =>
        !used.some(
          (one) =>
            one.aisle === aisle &&
            one.lane === lane &&
            one.lo < hi &&
            one.hi > lo &&
            !isJoined(one.line, line),
        );
      // With more belts than lanes the last ones overlap, which is better than crossing a machine.
      const lane = [0, 1, -1].find(isFree) ?? 0;
      used.push({ aisle, lane, lo, hi, line });
      return lane * LANE;
    });
  });
}

/** The corners: where each stretch meets the next. */
function pointsOf({ start, stretches, end }: Turns, offsets: number[]): Point[] {
  const at = (index: number) => (stretches[index]?.at ?? 0) + (offsets[index] ?? 0);
  const corners = stretches
    .slice(1)
    .map(({ along }, index) =>
      along === "y" ? { x: at(index + 1), y: at(index) } : { x: at(index), y: at(index + 1) },
    );
  return [start, ...corners, end];
}

function roundedPath(points: Point[]): string {
  return points
    .map((corner, index) => {
      const previous = points[index - 1];
      const next = points[index + 1];
      if (!previous) return `M${corner.x} ${corner.y}`;
      if (!next) return `L${corner.x} ${corner.y}`;
      const before = towards(corner, previous);
      const after = towards(corner, next);
      return `L${before.x} ${before.y}Q${corner.x} ${corner.y} ${after.x} ${after.y}`;
    })
    .join("");
}

function towards(corner: Point, other: Point): Point {
  const length = lengthOf(corner, other) || 1;
  const share = Math.min(CORNER, length / 2) / length;
  return {
    x: corner.x + (other.x - corner.x) * share,
    y: corner.y + (other.y - corner.y) * share,
  };
}

const lengthOf = (p: Point, q: Point) => Math.hypot(q.x - p.x, q.y - p.y);

const SIGN_HEIGHT = 22;
const SIGN_MAX = 160;
/** Between two machines there is only room over the belt, and no more than the gap. */
const SIGN_RISE = 24;
const SIGN_MAX_BETWEEN = CELL.width - MACHINE.width - 2;

/** At the height where belts go in and out of the machines. */
const isLevel = (p: Point, q: Point) => p.y === q.y && p.y % CELL.height === BELT_Y;

const isOn = (points: Point[], { x, y }: Point) =>
  points.slice(1).some((q, index) => {
    const p = points[index]!;
    const isWithin = (value: number, a: number, b: number) =>
      value >= Math.min(a, b) && value <= Math.max(a, b);
    return isWithin(x, p.x, q.x) && isWithin(y, p.y, q.y);
  });

/**
 * As close to the end of its belt as there is room, but not where it shares the way with another
 * one, which would seem to carry that outcome too.
 */
function signOf(
  outcomes: string[],
  points: Point[],
  others: Point[][],
  placed: Sign[],
): Sign | null {
  if (outcomes.length === 0) return null;
  const text = outcomes.join(" or ");
  const width = Math.min(SIGN_MAX, text.length * 7 + 18);
  const spots = points
    .slice(1)
    .map((q, index) => ({ p: points[index]!, q }))
    .filter(({ p, q }) => isLevel(p, q) || lengthOf(p, q) > CELL.width / 2)
    .reverse()
    .map(({ p, q }) => {
      const on = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const isShared = others.some((other) => isOn(other, on));
      if (!isLevel(p, q)) return { ...on, width, isShared };
      const between = Math.min(width, SIGN_MAX_BETWEEN);
      // A stretch that turns in the middle of the gap is shorter than the gap.
      const x = lengthOf(p, q) < between ? q.x - between / 2 - 1 : on.x;
      return { x, y: on.y - SIGN_RISE, width: between, isShared };
    });
  const overlaps = (spot: Point & { width: number }) =>
    placed.some(
      (one) =>
        Math.abs(one.x - spot.x) < (one.width + spot.width) / 2 + 4 &&
        Math.abs(one.y - spot.y) < SIGN_HEIGHT + 2,
    );
  const free = spots.filter((one) => !overlaps(one));
  const spot = free.find(({ isShared }) => !isShared) ?? free[0] ?? spots[0];
  if (!spot) return null;
  const sign = { x: spot.x, y: spot.y, width: spot.width, text };
  placed.push(sign);
  return sign;
}

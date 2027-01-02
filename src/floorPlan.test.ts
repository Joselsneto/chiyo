import { describe, expect, it } from "vitest";
import { startingAgents } from "./domain/factory";
import { drawn } from "./domain/factory-drawing";
import { MACHINE, placeOf, planFloor } from "./floorPlan";

type Places = Record<string, [x: number, y: number]>;

const plan = (drawing: string, places: Places = {}) => {
  const factory = drawn(
    drawing,
    Object.fromEntries(Object.entries(places).map(([id, [x, y]]) => [id, { x, y }])),
  );
  return { ...planFloor(factory, startingAgents(factory).map(({ id }) => id)), factory };
};

/** The points a path goes through, close enough to each other to find what it touches. */
function pointsOf(path: string) {
  const numbers = path.match(/-?[\d.]+/g)!.map(Number);
  const corners = Array.from({ length: numbers.length / 2 }, (_, i) => ({
    x: numbers[2 * i]!,
    y: numbers[2 * i + 1]!,
  }));
  return corners.slice(1).flatMap((to, i) =>
    Array.from({ length: 21 }, (_, step) => ({
      x: corners[i]!.x + ((to.x - corners[i]!.x) * step) / 20,
      y: corners[i]!.y + ((to.y - corners[i]!.y) * step) / 20,
    })),
  );
}

describe("planFloor", () => {
  it("draws the way in and the way out that nobody has to connect", () => {
    expect(plan("A>B").routes.map(({ id }) => id)).toEqual(["A>B", ">A", "B>"]);
  });

  it("leaves out of the line an agent that was not connected yet", () => {
    expect(plan("A>B C").routes.some(({ from, to }) => from === "C" || to === "C")).toBe(false);
    expect(plan("C").routes.map(({ id }) => id)).toEqual([">C", "C>"]);
  });

  it("says on a belt which outcomes it carries, and draws two belts between the same agents once", () => {
    const { routes } = plan("A>B B-changes>A B-again>A B-approved>dock");
    expect(routes.map(({ id, sign }) => [id, sign?.text])).toEqual([
      ["A>B", undefined],
      ["B>A", "changes or again"],
      ["B>", "approved"],
    ]);
  });

  it("does not put an outcome where another agent's belt shares the way", () => {
    const places: Places = { A: [0, 0], B: [1, 1], C: [2, 0] };
    const { routes } = plan("A>B B>C C-changes>B", places);
    const [shared, sign] = ["A>B", "C>B"].map((id) => routes.find((one) => one.id === id)!);
    const isNear = pointsOf(shared!.path).some(
      ({ x, y }) => Math.abs(x - sign!.sign!.x) < 30 && Math.abs(y - sign!.sign!.y) < 30,
    );
    expect(isNear).toBe(false);
  });

  it("shows where a result goes when the only outcome does not apply", () => {
    const { routes } = plan("A>B B-changes>A");
    expect(routes.find(({ id }) => id === "B>")?.sign?.text).toBe("done");
  });

  it("never takes a belt through a machine", () => {
    const layouts: [string, Places][] = [
      ["A>B B>C C-changes>B C-approved>dock", {}],
      ["A>C A>B B>C C-back>A", {}],
      ["A>D D-no>A B>D C>D", { A: [0, 0], B: [0, 1], C: [1, 1], D: [3, 1] }],
      ["A>B B>C C>D D-again>A", { A: [1, 1], B: [1, 0], C: [0, 0], D: [0, 1] }],
      [
        "P>U P>E P>W U>T T-broken>U T>J E>J W>S S>J J>R R-small>F F>J R-over>P R-approved>N",
        {
          P: [0, 1], U: [1, 0], E: [1, 1], W: [1, 2], T: [2, 0],
          J: [3, 1], S: [2, 2], R: [4, 1], N: [4, 2], F: [3, 2],
        },
      ],
    ];
    for (const [drawing, places] of layouts) {
      const { routes, factory } = plan(drawing, places);
      for (const { id, path } of routes) {
        const touched = factory.agents.filter((agent) => {
          const { x, y } = placeOf(agent);
          return pointsOf(path).some(
            (point) =>
              point.x > x && point.x < x + MACHINE.width && point.y > y + 60 && point.y < y + MACHINE.height,
          );
        });
        expect([id, touched.map(({ name }) => name)]).toEqual([id, []]);
      }
    }
  });

  it("makes a belt pass over another one it has nothing to do with", () => {
    const places: Places = { A: [0, 0], B: [1, 1], C: [2, 0] };
    expect(plan("A>B B>C C-changes>B", places).bridges).toMatchObject([{ route: "B>C" }]);
    expect(plan("A>B B>C", places).bridges).toEqual([]);
  });
});

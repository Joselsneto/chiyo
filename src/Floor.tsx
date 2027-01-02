import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { backend } from "./backend";
import { sessionOf, startingAgents, type Agent, type Factory, type Run } from "./domain/factory";
import type { Session } from "./domain/types";
import { cellAt, DOCK, MACHINE, placeOf, planFloor, widthOf, type Plan, type Point } from "./floorPlan";
import { nearestCell, placeAgent } from "./factoryEdits";
import { Box, Machine } from "./Machine";
import { deliveriesOf, machineState, shippedBy } from "./machineState";
import { useDragging, type Drag } from "./useDragging";

/** With less than this the names stop being readable, so the floor scrolls instead. */
const MIN_ZOOM = 0.72;
const SHIPPED_SHOWN = 5;
/** What a dock needs, in pixels, for a text to fit in it. */
const TEXT_ROOM = 120;

/** What the person can change by hand. */
export interface FloorEditing {
  onMove: (agentId: string, cell: Point) => void;
  /** To null is out of the factory. */
  onConnect: (from: string, to: string | null) => void;
  onAddAfter: (agentId: string) => void;
}

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** The project's agents as machines, the belts between them, and where the work is now. */
export function Floor(props: {
  factory: Factory;
  run: Run | null;
  chats: Record<string, string>;
  sessions: Session[];
  selected: string | null;
  onSelect: (agentId: string) => void;
  /** Null when it is only for looking. */
  editing: FloorEditing | null;
}) {
  const { factory, run, chats, sessions, selected, onSelect, editing } = props;
  const floor = useRef<HTMLDivElement>(null);

  const pointOf = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => {
    const box = floor.current!.getBoundingClientRect();
    const scale = box.width / plan.width || 1;
    return { x: (clientX - box.left) / scale, y: (clientY - box.top) / scale };
  };
  const { drag, handlers } = useDragging(pointOf, (done) => {
    if (done.kind === "machine") return editing?.onMove(done.agentId, cellUnder(done, factory));
    const over = agentAt(factory, done.to);
    if (over && over.id !== done.agentId) editing?.onConnect(done.agentId, over.id);
    else if (isOnShipping(done.to, plan)) editing?.onConnect(done.agentId, null);
  });

  // The belts already follow a machine while it is being moved.
  const moving = drag?.kind === "machine" ? drag : null;
  const cell = moving && cellUnder(moving, factory);
  const shown = useMemo(
    () => (moving && cell ? placeAgent(factory, moving.agentId, cell) : factory),
    [factory, moving?.agentId, cell?.x, cell?.y],
  );
  // When everything is in a loop, only the run knows who got the task.
  const starters = run?.steps.filter(({ from }) => from.length === 0).map((step) => step.agentId);
  const starts = (starters ?? startingAgents(shown).map(({ id }) => id)).join();
  const plan = useMemo(
    () => planFloor(shown, starts.split(","), moving ? 1 : 0),
    [shown, starts, moving !== null],
  );
  // The floor grows while a machine is moved, but what is under the pointer must stay there.
  const { view, zoom, spare } = useFittingZoom(widthOf(factory));

  const deliveries = deliveriesOf(run);
  // What had already arrived when the page opened does not travel again.
  const [arrived] = useState(() => new Set(deliveries.map(({ id }) => id)));
  const isSeen = useIsPageSeen();
  const onTheWay = deliveries.filter(({ id }) => !arrived.has(id));
  const shipped = shippedBy(run);

  useEffect(() => {
    const machine = floor.current?.querySelector(`[data-agent="${selected}"]`);
    machine?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected]);

  const pulling = drag?.kind === "belt" ? drag : null;
  const over = pulling && agentAt(factory, pulling.to);
  return (
    <div className="floor-view" ref={view}>
      {/* It takes the room of the scaled floor. With "zoom" the boxes leave their belts in WebKit. */}
      <div style={{ width: plan.width * zoom, height: plan.height * zoom, marginLeft: spare }}>
        <div
          ref={floor}
          className="floor"
          role="group"
          aria-label="Factory floor"
          data-dragging={drag?.kind}
          data-still={!isSeen || undefined}
          style={{ width: plan.width, height: plan.height, transform: `scale(${zoom})` }}
        >
          <Dock side="in" label="Tasks in" text={run?.task} spare={spare} />
          <Dock
            side="out"
            label="Results out"
            text={shipped.at(-1)?.result}
            spare={spare}
            boxes={Math.min(shipped.length, SHIPPED_SHOWN)}
            isTarget={pulling !== null && !over && isOnShipping(pulling.to, plan)}
          />
          {cell && <div className="cell" style={{ left: placeOf(cell).x, top: placeOf(cell).y }} />}
          <svg className="belts" width={plan.width} height={plan.height} aria-hidden="true">
            <Belts
              plan={plan}
              used={new Set(deliveries.map(({ route }) => route))}
              moving={new Set(onTheWay.map(({ route }) => route))}
              onSelect={onSelect}
            />
            {onTheWay.map(({ id, route }) => {
              const path = plan.routes.find((one) => one.id === route)?.path;
              return (
                path && (
                  <g key={id} className="travels" style={{ offsetPath: `path("${path}")` }}>
                    <Box x={0} y={0} />
                  </g>
                )
              );
            })}
          </svg>
          {shown.agents.map((agent) => {
            const { id, name } = agent;
            const state = machineState(id, shown, run, sessions, sessionOf({ sessionId: chats[id] ?? null }, sessions));
            const isHeld = moving?.agentId === id;
            const at = isHeld ? heldAt(moving, factory) : placeOf(agent);
            return (
              <div
                key={id}
                className="machine"
                data-agent={id}
                data-status={state.status}
                data-selected={selected === id || undefined}
                data-target={(over?.id === id && over.id !== pulling?.agentId) || undefined}
                data-held={isHeld || undefined}
                data-expects={onTheWay.some(({ route }) => route.endsWith(`>${id}`)) || undefined}
                style={{ left: at.x, top: at.y }}
              >
                <button
                  type="button"
                  className="body"
                  aria-label={`${name}: ${state.label}`}
                  aria-pressed={selected === id}
                  title={editing ? `${name}. Drag it, or use the arrow keys, to move it.` : name}
                  {...(editing && handlers("machine", id))}
                  onKeyDown={(event) => {
                    const step = ARROWS[event.key];
                    if (!step || !editing) return;
                    event.preventDefault();
                    editing.onMove(id, { x: agent.x + step.x, y: agent.y + step.y });
                  }}
                  onClick={() => onSelect(id)}
                >
                  <Machine name={name} detail={detailOf(agent)} state={state} />
                </button>
                {editing && (
                  <button
                    type="button"
                    className="exit"
                    aria-label={`Add an agent after ${name}`}
                    title="Drag it to another agent to connect them, or click to add the next one."
                    {...handlers("belt", id)}
                    onClick={() => editing.onAddAfter(id)}
                  />
                )}
              </div>
            );
          })}
          {/* Over the machines, so that none of them hides where a belt leads. */}
          <div className="signs" aria-hidden="true">
            {plan.routes.map(
              ({ id, sign }) =>
                sign && (
                  <span
                    key={id}
                    title={sign.text}
                    style={{ left: sign.x, top: sign.y, maxWidth: sign.width }}
                  >
                    {sign.text}
                  </span>
                ),
            )}
            {pulling && (
              <svg width={plan.width} height={plan.height}>
                <path className="pulled" d={pulledPath(factory, pulling)} />
              </svg>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Each of these goes under the next, for all the belts at once. */
const LAYERS = [["skirt"], ["rail"], ["bed", "rollers"]];

/** All of them are one surface, so that belts that split or join do not look cut. */
function Belts(props: {
  plan: Plan;
  /** Something went over them in this run. */
  used: Set<string>;
  moving: Set<string>;
  onSelect: (agentId: string) => void;
}) {
  const { plan, used, moving, onSelect } = props;
  // The used ones last, so that the others do not cover them where they share the way.
  const routes = [...plan.routes].sort((a, b) => Number(used.has(a.id)) - Number(used.has(b.id)));
  const layers = (id: string, path: string, names: string[]) =>
    names.map((name) => (
      <path
        key={`${name} ${id}`}
        className={name}
        d={path}
        data-used={used.has(id) || undefined}
        data-moving={moving.has(id) || undefined}
      />
    ));
  return (
    <>
      {LAYERS.flatMap((layer) => routes.flatMap(({ id, path }) => layers(id, path, layer)))}
      {plan.bridges.map(({ x, y, route }) => (
        <g key={`${route} ${x} ${y}`}>
          {layers(route, `M${x} ${y - 15}V${y + 18}`, ["gap", "rail", "bed", "rollers"])}
        </g>
      ))}
      {routes.map(({ id, from, path, end: [p, q] }) => (
        <g key={id}>
          <path
            className="arrow"
            d="M-5 -6L3 0L-5 6"
            data-used={used.has(id) || undefined}
            transform={`translate(${q.x} ${q.y}) rotate(${angleOf(p, q)}) translate(-16 0)`}
          />
          {from && <path className="press" d={path} onClick={() => onSelect(from)} />}
        </g>
      ))}
    </>
  );
}

const angleOf = (p: Point, q: Point) => (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;

function Dock(props: {
  side: "in" | "out";
  label: string;
  text: string | null | undefined;
  /** It takes the space the machines do not need. */
  spare: number;
  boxes?: number;
  isTarget?: boolean;
}) {
  const { side, label, text, spare, boxes = 0, isTarget } = props;
  return (
    <div
      className="dock"
      data-side={side}
      data-target={isTarget || undefined}
      style={{ width: DOCK + spare, [side === "in" ? "left" : "right"]: -spare }}
    >
      <span>{label}</span>
      {text && DOCK + spare >= TEXT_ROOM && <p>{text}</p>}
      {boxes > 0 && (
        <svg width="30" height={boxes * 20 + 6} aria-hidden="true">
          {Array.from({ length: boxes }, (_, index) => (
            <Box key={index} x={15} y={(boxes - index) * 20 - 8} />
          ))}
        </svg>
      )}
    </div>
  );
}

/** The top left corner of a machine while the pointer holds it. */
function heldAt({ agentId, from, to }: Drag, { agents }: Factory): Point {
  const { x, y } = placeOf(agents.find(({ id }) => id === agentId) ?? { x: 0, y: 0 });
  return { x: x + to.x - from.x, y: y + to.y - from.y };
}

function cellUnder(drag: Drag, factory: Factory): Point {
  const { x, y } = heldAt(drag, factory);
  const under = cellAt({ x: x + MACHINE.width / 2, y: y + MACHINE.height / 2 });
  return nearestCell(factory, drag.agentId, under);
}

function agentAt({ agents }: Factory, point: Point): Agent | null {
  const cell = cellAt(point);
  return agents.find(({ x, y }) => x === cell.x && y === cell.y) ?? null;
}

const isOnShipping = ({ x, y }: Point, { width, height }: { width: number; height: number }) =>
  x > width - DOCK && x < width && y > 0 && y < height;

function pulledPath({ agents }: Factory, { agentId, to }: Drag): string {
  const { x, y } = placeOf(agents.find(({ id }) => id === agentId) ?? { x: 0, y: 0 });
  return `M${x + MACHINE.width} ${y + 99}L${to.x} ${to.y}`;
}

/** What the person chose for it, as in "Opus, High". */
function detailOf({ chosen }: Agent): string {
  const labels = backend.newSessionChoices.flatMap(
    ({ id, options }) => options.find(({ value }) => value === chosen[id])?.label ?? [],
  );
  return labels.join(", ") || "Default model";
}

/** A hidden window would go on drawing what nobody sees. */
function useIsPageSeen(): boolean {
  const [isSeen, setIsSeen] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const update = () => setIsSeen(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return isSeen;
}

/** Shows the whole floor, as long as that does not make the names too small. */
function useFittingZoom(width: number) {
  const view = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Infinity);
  useLayoutEffect(() => {
    const element = view.current;
    if (!element) return;
    const measure = () => setRoom(element.clientWidth || Infinity);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const zoom = Math.min(1, Math.max(MIN_ZOOM, room / width));
  return { view, zoom, spare: Number.isFinite(room) ? Math.max(0, (room - width * zoom) / 2) : 0 };
}

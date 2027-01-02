import type { MachineState } from "./machineState";

/**
 * A bench with two puppet arms, held by strings from a control bar. The strings say as much as the
 * lamp: they pull while it works, hold up a sign when it needs the person, and one of them is cut
 * when it cannot go on.
 */
export function Machine(props: { name: string; detail: string; state: MachineState }) {
  const { name, detail, state } = props;
  const { status, label, box } = state;
  const calls = status === "waiting" || status === "problem";
  return (
    <>
      <svg className="art" viewBox="0 0 152 184" aria-hidden="true">
        <rect className="shade" x="2" y="176" width="148" height="9" rx="3" />
        <rect className="top" x="1" y="84" width="150" height="34" rx="4" />
        <rect className="bed" x="1" y="90" width="150" height="18" />
        <path className="rollers" d="M5 99H148" />
        {box && <Box x={box === "entrance" ? 22 : box === "exit" ? 124 : 76} y={99} />}
        {box === "exit" && <path className="gate" d="M145 84V112" />}
        <Arm side="left" />
        <Arm side="right" />
        <g className="bar">
          <path d="M36 22H116" />
          <circle cx="50" cy="22" r="2.5" />
          <circle cx="102" cy="22" r="2.5" />
        </g>
        <rect className="front" x="1" y="114" width="150" height="66" rx="4" />
        <Lamp status={status} label={label} />
      </svg>
      {calls && <span className="sign">{label}</span>}
      <span className="plate">
        <strong>{name}</strong>
        {!calls && <span className="label">{label}</span>}
        <span className="detail">{detail}</span>
      </span>
    </>
  );
}

function Arm({ side }: { side: "left" | "right" }) {
  return (
    <g transform={side === "right" ? "matrix(-1 0 0 1 152 0)" : undefined}>
      <g className={`puppet ${side}`}>
        <path className="string" d="M50 22V72" />
        <path className="string cut" d="M50 22V34Q50 42 45 46" />
        <g className="arm">
          <path d="M20 90L31 65L50 72" />
          <path className="hand" d="M50 70V80" />
          <circle cx="20" cy="90" r="4" />
          <circle cx="31" cy="65" r="4" />
          <circle cx="50" cy="71" r="3.5" />
        </g>
      </g>
    </g>
  );
}

/** What moves between the agents: a parcel tied with string, seen from above like all the rest. */
export function Box({ x, y }: { x: number; y: number }) {
  return (
    <g className="box" transform={`translate(${x} ${y})`}>
      <rect className="side" x="-11" y="-9" width="22" height="18" rx="2" />
      <rect className="lid" x="-11" y="-10" width="22" height="12" rx="2" />
      <path className="twine" d="M0 -10V9M-11 -4H11" />
    </g>
  );
}

/** The shape inside says the same as the color. */
function Lamp({ status, label }: Pick<MachineState, "status" | "label">) {
  return (
    <g className="lamp">
      <circle cx="76" cy="14" r="9" />
      {status === "waiting" && <path className="mark" d="M76 9V15M76 18.5V19" />}
      {status === "problem" && <path className="mark" d="M72.5 10.5L79.5 17.5M79.5 10.5L72.5 17.5" />}
      {status === "working" && <path className="mark" d="M73.5 10L80 14L73.5 18Z" />}
      {label === "Done" && <path className="mark" d="M72 14.5L75 17.5L80.5 11" />}
      {label === "Skipped" && <path className="mark" d="M72 14H80" />}
    </g>
  );
}

import { backend } from "./backend";
import { timeOfDay } from "./domain/time";
import type { Limit } from "./domain/types";

/** From here on, the person may want to choose what to spend it on. */
const LOW_PERCENT = 25;

/** How much of the plan is left. It fills like a battery, so an empty bar is an empty plan. */
export function Limits({ limits, now }: { limits: Limit[]; now: number }) {
  if (limits.length === 0) return null;
  const provider = backend.newSessionProvider;
  return (
    <ul className="limits" aria-label={`What is left of ${provider}'s usage limits`}>
      <li aria-hidden>{provider}</li>
      {limits.map(({ name, percentLeft, renewsAt }) => (
        <li key={name} className={percentLeft <= LOW_PERCENT ? "low" : undefined}>
          {name}
          <span className="bar" aria-hidden>
            <span style={{ width: `${percentLeft}%` }} />
          </span>
          {percentLeft}% left{renewsAt !== null && `, renews ${timeOfDay(renewsAt, now)}`}
        </li>
      ))}
    </ul>
  );
}

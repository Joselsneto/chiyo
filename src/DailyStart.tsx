import { useRef, useState, type FormEvent } from "react";
import { dailyNews, nextStart, problemAlone } from "./domain/daily";
import type { Factory, FactoryRecord } from "./domain/factory";
import type { FactoryControl } from "./domain/factory-control";
import { parseTime, timeOfDay } from "./domain/time";
import { useAction } from "./useAction";

const MORNING = "09:00";

/** The task that the factory starts by itself every day. Closed, it says when that is next. */
export function DailyStart(props: {
  /** The one that would run, and not the one of a run that is going on. */
  factory: Factory;
  record: FactoryRecord;
  now: number;
  /** Throws the reason in plain language. */
  onSet: FactoryControl["setDaily"];
}) {
  const { factory, record, now, onSet } = props;
  const { daily } = record;
  // Null is what is saved, which another Chiyo can change too.
  const [task, setTask] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const { busy, error, act, clear } = useAction();
  const field = useRef<HTMLTextAreaElement>(null);
  const timeField = useRef<HTMLInputElement>(null);

  const shownTask = task ?? daily?.task ?? "";
  const shownTime = time ?? daily?.time ?? MORNING;
  const readTime = parseTime(shownTime);
  const problem = problemAlone(factory);
  const isSaved = daily?.on && shownTask === daily.task && readTime === daily.time;
  const canSet = !busy && !isSaved && !problem && shownTask.trim() !== "";
  const news = dailyNews(record, now);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSet) return;
    // The button is about to be disabled, and the keyboard would be left nowhere.
    (readTime ? field : timeField).current?.focus();
    void act(async () => {
      await onSet({ task: shownTask, time: readTime ?? "", on: true });
      setTask(null);
      setTime(null);
    });
  };

  return (
    <section className="daily" aria-label="Every day">
      <details>
        <summary>
          {daily?.on ? <strong>Every day at {daily.time}</strong> : "Start every day at a set time"}{" "}
          {!daily?.on && <span className="muted">Off</span>}
          {daily?.on && !problem && (
            <span className="muted">
              Next start: {timeOfDay(nextStart(daily, now), now)}, if Chiyo is open
            </span>
          )}
          {daily?.on && problem && <span data-status="problem">It cannot start. {problem}</span>}
        </summary>
        <form onSubmit={onSubmit}>
          <label>
            What should this factory do every day?
            <textarea
              ref={field}
              rows={2}
              value={shownTask}
              readOnly={busy}
              onChange={(event) => setTask(event.target.value)}
            />
          </label>
          <p className="muted">
            It starts without asking you, with the permissions your agents already have. Chiyo has to
            be open (on a Mac, the menu bar is enough) and the computer awake. If not, or if the last
            task did not end, it waits for the next day.
          </p>
          {problem && !daily?.on && <p>{problem}</p>}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <div className="choices">
              <label>
                At
                {/* In WebKit, typing 0745 in a field made for times gives 23:00. */}
                <input
                  ref={timeField}
                  autoComplete="off"
                  placeholder="07:45"
                  value={shownTime}
                  readOnly={busy}
                  onChange={(event) => {
                    clear();
                    setTime(event.target.value);
                  }}
                  onBlur={() => time !== null && readTime && setTime(readTime)}
                />
              </label>
            </div>
            {daily?.on && (
              <button
                type="button"
                className="quiet"
                disabled={busy}
                onClick={() => {
                  field.current?.focus();
                  void act(() => onSet({ ...daily, on: false }));
                }}
              >
                Turn off
              </button>
            )}
            <button type="submit" disabled={!canSet}>
              {daily?.on ? "Save" : "Turn on"}
            </button>
          </div>
        </form>
      </details>
      {news && <p className="muted">{news}</p>}
    </section>
  );
}

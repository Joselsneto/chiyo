import { useEffect, useRef, useState } from "react";
import type { FactoryControl } from "./domain/factory-control";
import type { Agent, Factory } from "./domain/factory";
import { removeAgent } from "./factoryEdits";

/** Kept after leaving the page, so that a change that could not be saved is not lost. */
const unsaved = new Map<string, Factory>();

/** The project's factory as the person is leaving it. Every change shows at once and is saved. */
export function useFactoryEditor(path: string, control: FactoryControl) {
  const [edited, setEdited] = useState<Factory | null>(unsaved.get(path) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ agent: Agent; factory: Factory } | null>(null);
  const latest = useRef(control);
  latest.current = control;
  const queue = useRef(Promise.resolve());
  const factory = edited ?? control.record.factory;

  /** One at a time, and only the last one of those that were waiting. Throws if it is not saved. */
  const save = (): Promise<void> => {
    const saving = queue.current.then(async () => {
      const next = unsaved.get(path);
      if (!next) return;
      try {
        await latest.current.save(next);
      } catch (cause) {
        setError(String(cause));
        throw cause;
      }
      setError(null);
      if (unsaved.get(path) !== next) return;
      unsaved.delete(path);
      // From here on it comes from the record, which another Chiyo can change too.
      setEdited(null);
    });
    queue.current = saving.catch(() => {});
    return saving;
  };

  // What could not be saved before leaving the page is tried again, and if it fails, said again.
  useEffect(() => void save().catch(() => {}), []);

  const edit = (next: Factory) => {
    if (next === factory) return;
    setRemoved(null);
    setEdited(next);
    unsaved.set(path, next);
    // The reason is already on the screen.
    save().catch(() => {});
  };

  /** The person can take it back until the next change. */
  const remove = (agent: Agent) => {
    edit(removeAgent(factory, agent.id));
    setRemoved({ agent, factory });
  };

  return { factory, edit, remove, removed, save, error };
}

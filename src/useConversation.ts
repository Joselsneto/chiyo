import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "./backend";
import { join } from "./domain/conversation";
import type { Session, Stretch } from "./domain/types";

const RETRY_MS = 5_000;

/** The end of a session's conversation, kept up to date while it is on the screen. */
export function useConversation({ transcript, lastActivity }: Session) {
  const { format, file } = transcript;
  const [stretch, setStretch] = useState<Stretch | null>(null);
  /** Failed reads since the last one that got to the end of the conversation. */
  const [failures, setFailures] = useState(0);
  const latest = useRef<Stretch | null>(null);
  const queue = useRef(Promise.resolve());

  const read = useCallback(
    (part: "new" | "earlier") => {
      // One at a time, because each one starts where the other ended.
      queue.current = queue.current.then(async () => {
        const shown = latest.current;
        if (part === "earlier" && !shown?.start) return;
        const range = shown && (part === "new" ? { after: shown.end } : { before: shown.start });
        try {
          const next = await backend.conversation({ format, file }, range ?? {});
          latest.current = join(shown, next);
          setStretch(latest.current);
          // Earlier messages do not make up for new ones that could not be read.
          if (part === "new") setFailures(0);
        } catch {
          setFailures((count) => count + 1);
        }
      });
    },
    [format, file],
  );

  // The board already notices when a session is written to.
  useEffect(() => read("new"), [read, lastActivity]);

  // A stopped session may never be written to again. Each failure waits for its own retry, so a slow
  // read does not pile them up.
  useEffect(() => {
    if (failures === 0) return;
    const timer = setTimeout(() => read("new"), RETRY_MS);
    return () => clearTimeout(timer);
  }, [read, failures]);

  return { stretch, failed: failures > 0, readEarlier: () => read("earlier") };
}

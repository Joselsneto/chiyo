import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "./backend";
import { join } from "./domain/conversation";
import type { Session, Stretch } from "./domain/types";

/** The end of a session's conversation, kept up to date while it is on the screen. */
export function useConversation({ transcript, lastActivity }: Session) {
  const { format, file } = transcript;
  const [stretch, setStretch] = useState<Stretch | null>(null);
  const [failed, setFailed] = useState(false);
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
          setFailed(false);
        } catch {
          setFailed(true);
        }
      });
    },
    [format, file],
  );

  // The board already notices when a session is written to.
  useEffect(() => read("new"), [read, lastActivity]);

  return { stretch, failed, readEarlier: () => read("earlier") };
}

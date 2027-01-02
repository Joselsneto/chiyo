import { useState } from "react";
import type { PullRequest } from "./domain/types";
import { useAction } from "./useAction";

/** Asks once more, because a merge cannot be taken back. */
export function MergeButton(props: {
  pr: PullRequest;
  /** Shows by itself why it did not work. */
  onMerge: (pr: PullRequest) => Promise<void>;
}) {
  const { pr, onMerge } = props;
  const { busy, act } = useAction();
  /** The commit it was asked about. If another one arrives, the person has to look again. */
  const [asked, setAsked] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);

  if (asked !== pr.commit && !busy) {
    return (
      <button
        key="ask"
        type="button"
        aria-label={`Merge #${pr.number}`}
        // So that the keyboard goes on from here, and not from the top of the page.
        autoFocus={cancelled}
        onClick={() => {
          setCancelled(false);
          setAsked(pr.commit);
        }}
      >
        Merge
      </button>
    );
  }
  const merge = async () => {
    await onMerge(pr);
    setAsked(null);
  };
  return (
    <>
      <button
        type="button"
        className="confirm"
        aria-label={`${busy ? "Merging…" : "Confirm merge"} #${pr.number}`}
        disabled={busy}
        onClick={() => void act(merge)}
      >
        {busy ? "Merging…" : "Confirm merge"}
      </button>
      {/* Last, where "Merge" was, so that a double click or a second Enter merges nothing. */}
      <button
        type="button"
        className="quiet"
        autoFocus
        disabled={busy}
        onClick={() => {
          setCancelled(true);
          setAsked(null);
        }}
      >
        Cancel
      </button>
    </>
  );
}

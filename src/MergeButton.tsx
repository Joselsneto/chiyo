import { useState } from "react";
import type { PullRequest } from "./domain/types";
import { useAction } from "./useAction";

/** Asks once more, because a merge cannot be taken back. */
export function MergeButton(props: {
  pr: PullRequest;
  onMerge: (pr: PullRequest) => Promise<void>;
}) {
  const { pr, onMerge } = props;
  const { busy, error, act, clear } = useAction();
  /** The commit it was asked about. If another one arrives, the person has to look again. */
  const [asked, setAsked] = useState<string | null>(null);

  if (asked !== pr.commit && !busy) {
    return (
      <>
        <button
          key="ask"
          type="button"
          aria-label={`Merge #${pr.number}`}
          onClick={() => {
            clear();
            setAsked(pr.commit);
          }}
        >
          Merge
        </button>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </>
    );
  }
  const merge = async () => {
    try {
      await onMerge(pr);
    } finally {
      setAsked(null);
    }
  };
  return (
    <>
      <button
        type="button"
        className="confirm"
        aria-label={`Confirm the merge of #${pr.number}`}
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
        onClick={() => setAsked(null)}
      >
        Cancel
      </button>
    </>
  );
}

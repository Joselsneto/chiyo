import type { FileChange, PullRequest } from "./types";

/** One file of GitHub's comparison. The list in Rust must match this one. */
interface RawFile {
  filename: string;
  previous_filename: string | null;
  status: string;
  additions: number;
  deletions: number;
  patch: string | null;
}

/**
 * - gap: lines that did not change were left out here. Its text says what comes next, if known.
 * - ending: about the line before it, and not a line of the file
 */
export interface Line {
  kind: "added" | "removed" | "same" | "gap" | "ending";
  /** Where it is in the file, or where it was if it was removed. */
  number: number | null;
  text: string;
}

/** What the PR says that it changes in all. */
type Totals = Pick<PullRequest, "changedFiles" | "additions" | "deletions">;

export function parseChanges(json: string, totals: Totals): FileChange[] {
  const raw = JSON.parse(json) as RawFile[];
  // When there is too much to compare, GitHub sends the last files as if no line of them changed.
  const isComplete = linesOf(raw) >= linesOf([totals]);
  return raw.map((file) => ({
    path: file.filename,
    note: noteOf(file),
    counts: isComplete || file.patch !== null || linesOf([file]) > 0 ? countsOf(file) : null,
    patch: file.patch,
  }));
}

const countsOf = ({ additions, deletions }: RawFile) => ({ additions, deletions });

const linesOf = (all: { additions: number; deletions: number }[]) =>
  all.reduce((sum, { additions, deletions }) => sum + additions + deletions, 0);

/** What GitHub did not send, which it does not say. Null if everything came. */
export function whatIsMissing(files: FileChange[], totals: Totals): string | null {
  const missing = totals.changedFiles - files.length;
  if (missing > 0) return `${missing} of the ${totals.changedFiles} files`;
  const shown = files.flatMap(({ counts, patch }) => (counts && patch !== null ? [counts] : []));
  const lines = linesOf([totals]) - linesOf(shown);
  return lines > 0 ? `${lines} of the ${linesOf([totals])} changed lines` : null;
}

function noteOf({ status, previous_filename }: RawFile): string | null {
  switch (status) {
    case "added":
      return "new";
    case "removed":
      return "deleted";
    case "renamed":
    case "copied":
      return `${status} from ${previous_filename}`;
    default:
      return null;
  }
}

/** Why a file has no lines to show. */
export function whyNoLines({ counts }: FileChange): string {
  if (!counts) return "GitHub did not say what changed in it. Use Open PR to see it.";
  return linesOf([counts]) > 0
    ? "GitHub did not send its lines, because they are too many. Use Open PR to see them."
    : "No line of text changed, as in an image, an empty file or one that was only renamed.";
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)/;

export function parsePatch(patch: string): Line[] {
  let before = 0;
  let after = 0;
  return patch.split("\n").flatMap((line): Line[] => {
    // Every line of the file comes after a sign, so none can look like one of these.
    const hunk = HUNK.exec(line);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      const isStart = before <= 1 && after <= 1;
      return isStart ? [] : [{ kind: "gap", number: null, text: hunk[3] ?? "" }];
    }
    const text = line.slice(1);
    switch (line[0]) {
      case "+":
        return [{ kind: "added", number: after++, text }];
      case "-":
        return [{ kind: "removed", number: before++, text }];
      case "\\":
        return [{ kind: "ending", number: null, text: "No line break at the end" }];
      default:
        before++;
        return [{ kind: "same", number: after++, text }];
    }
  });
}

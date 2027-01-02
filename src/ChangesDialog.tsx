import { useEffect, useRef, useState } from "react";
import { backend } from "./backend";
import { parsePatch, whatIsMissing, whyNoLines, type Line } from "./domain/changes";
import type { FileChange, Project, PullRequest } from "./domain/types";
import { useAction } from "./useAction";

/** What a PR changes. Only for reading: nothing in it runs or loads anything. */
export function ChangesDialog(props: {
  project: Project;
  /** As it was on the screen when the person asked for its changes. */
  pr: PullRequest;
  /** As it is on the board now. */
  latest: PullRequest | null;
  onClose: () => void;
}) {
  const { project, latest, onClose } = props;
  /** Stays the same when another commit arrives, until the person asks for that one. */
  const [pr, setPr] = useState(props.pr);
  const [files, setFiles] = useState<FileChange[] | null>(null);
  const { busy, error, act } = useAction();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const read = (wanted: PullRequest) =>
    act(async () => {
      // The button that was pressed goes away, and would take the focus with it.
      list.current?.focus();
      setPr(wanted);
      setFiles(null);
      setFiles(await backend.changes(project.path, wanted));
    });

  useEffect(() => {
    dialog.current?.showModal();
    void read(props.pr);
    // Only when it opens. After that, only the person's clicks read.
  }, []);

  const missing = files && whatIsMissing(files, pr);
  return (
    <dialog ref={dialog} className="session" aria-labelledby="changes-title" onClose={onClose}>
      <div className="heading">
        <div>
          <h2 id="changes-title">
            #{pr.number} {pr.title}
          </h2>
          <p className="reason">
            {project.name}, {pr.changedFiles} {pr.changedFiles === 1 ? "file" : "files"} changed, commit{" "}
            {pr.commit.slice(0, 7)}
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={() => void backend.openUrl(pr.url)}>
            Open PR
          </button>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </div>

      {latest && latest.commit !== pr.commit && (
        <div className="blocked" role="status">
          <p>This PR has a newer commit, which is not what you see here.</p>
          <button type="button" disabled={busy} onClick={() => void read(latest)}>
            Show the newer one
          </button>
        </div>
      )}
      {missing && (
        <p className="incomplete" role="status">
          {missing} are missing here, because GitHub did not send them. Use Open PR to see them all.
        </p>
      )}
      {error && (
        <div className="blocked">
          <p className="error" role="alert">
            Could not read the changes. {error}
          </p>
          <button type="button" onClick={() => void read(pr)}>
            Try again
          </button>
        </div>
      )}

      {/* Focusable so that the keyboard can scroll it. */}
      <div ref={list} className="changes" role="region" aria-label="Changed files" tabIndex={0}>
        {busy && <p className="muted">Reading the changes…</p>}
        {files?.length === 0 && !missing && <p className="muted">It changes no files.</p>}
        {files?.map((file) => <ChangedFile key={file.path} file={file} />)}
      </div>
    </dialog>
  );
}

function ChangedFile({ file }: { file: FileChange }) {
  const { path, note, counts, patch } = file;
  const [isOpen, setIsOpen] = useState(false);
  return (
    <details onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary>
        <span className="path">
          {path} {note && <span className="muted">{note}</span>}
        </span>
        {counts ? (
          <>
            <span className="count" data-kind="added">
              +{counts.additions}
            </span>
            <span className="count" data-kind="removed">
              −{counts.deletions}
            </span>
          </>
        ) : (
          <span className="muted">not sent</span>
        )}
      </summary>
      {/* Drawn only now, because all the files at once would freeze the screen. */}
      {isOpen && (patch === null ? <p className="muted">{whyNoLines(file)}</p> : <Lines patch={patch} />)}
    </details>
  );
}

const SIGN: Record<Line["kind"], string> = {
  added: "+",
  removed: "−",
  same: " ",
  gap: "⋯",
  ending: " ",
};

function Lines({ patch }: { patch: string }) {
  return (
    <div className="lines">
      {parsePatch(patch).map(({ kind, number, text }, index) => (
        <div key={index} data-kind={kind}>
          <span className="number">{number}</span>
          <span className="sign">{SIGN[kind]}</span>
          <span>{text}</span>
        </div>
      ))}
    </div>
  );
}

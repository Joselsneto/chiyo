import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { backend } from "./backend";
import type { Project } from "./domain/types";

/** Kept after closing, so an accidental Esc does not lose what was written. */
const drafts = new Map<string, string>();

export function NewSession(props: {
  project: Project;
  onClose: () => void;
  onStarted: () => void;
}) {
  const { project, onClose, onStarted } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const [prompt, setPrompt] = useState(drafts.get(project.path) ?? "");
  const [sending, setSending] = useState(false);
  // Two fast clicks can both come before the screen updates, and each would start an agent.
  const isSending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const canSend = !sending && prompt.trim() !== "";

  useEffect(() => dialog.current?.showModal(), []);

  const write = (text: string) => {
    drafts.set(project.path, text);
    setPrompt(text);
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSend || isSending.current) return;
    isSending.current = true;
    setSending(true);
    setError(null);
    try {
      await backend.startSession(project.path, prompt);
      drafts.delete(project.path);
      onStarted();
    } catch (cause) {
      setError(String(cause));
      setSending(false);
      isSending.current = false;
    }
  };

  const sendOnCommandEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="new-session-title"
      // Closing while it is being sent would hide whether it worked.
      onCancel={(event) => sending && event.preventDefault()}
      onClose={onClose}
    >
      <form onSubmit={(event) => void send(event)}>
        <h2 id="new-session-title">New session in {project.name}</h2>
        <label className="muted" htmlFor="new-session-prompt">
          {backend.newSessionProvider} runs it in the background, with the permissions you already
          set for it.
        </label>
        <textarea
          id="new-session-prompt"
          rows={7}
          autoFocus
          placeholder="What should it do?"
          value={prompt}
          readOnly={sending}
          onChange={(event) => write(event.target.value)}
          onKeyDown={sendOnCommandEnter}
        />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="quiet"
            disabled={sending}
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button type="submit" disabled={!canSend}>
            {sending ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

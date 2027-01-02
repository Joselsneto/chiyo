import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

/** Kept after closing, so an accidental Esc does not lose what was written. */
const drafts = new Map<string, string>();

export interface Prompting {
  /** What the draft belongs to. */
  key: string;
  title: string;
  hint: string;
  /** What is being answered, if anything. */
  message?: string | null;
  /** Throws the reason in plain language if it was not sent. */
  send: (prompt: string) => Promise<void>;
}

export function PromptDialog(props: {
  prompting: Prompting;
  onClose: () => void;
  onSent: () => void;
}) {
  const { prompting, onClose, onSent } = props;
  const { key, title, hint, message } = prompting;
  const dialog = useRef<HTMLDialogElement>(null);
  const [prompt, setPrompt] = useState(drafts.get(key) ?? "");
  const [sending, setSending] = useState(false);
  // Two fast clicks can both come before the screen updates, and each would start an agent.
  const isSending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const canSend = !sending && prompt.trim() !== "";

  useEffect(() => dialog.current?.showModal(), []);

  const write = (text: string) => {
    drafts.set(key, text);
    setPrompt(text);
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSend || isSending.current) return;
    isSending.current = true;
    setSending(true);
    setError(null);
    try {
      await prompting.send(prompt);
      drafts.delete(key);
      onSent();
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
      aria-labelledby="prompt-title"
      // Closing while it is being sent would hide whether it worked.
      onCancel={(event) => sending && event.preventDefault()}
      onClose={onClose}
    >
      <form onSubmit={(event) => void send(event)}>
        <h2 id="prompt-title">{title}</h2>
        {message && <p className="message">{message}</p>}
        <label className="muted" htmlFor="prompt">
          {hint}
        </label>
        <textarea
          id="prompt"
          rows={7}
          autoFocus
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

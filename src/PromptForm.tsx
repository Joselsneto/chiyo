import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";

/** Kept after closing, so an accidental Esc does not lose what was written. */
const drafts = new Map<string, string>();

/**
 * What is being written and sent. `key` is what the draft belongs to.
 * `send` throws the reason in plain language if the prompt was not sent.
 */
export function usePrompt(key: string, send: (prompt: string) => Promise<void>) {
  const [prompt, setPrompt] = useState(drafts.get(key) ?? "");
  const [sending, setSending] = useState(false);
  // Two fast clicks can both come before the screen updates, and each would start an agent.
  const isSending = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const write = (text: string) => {
    drafts.set(key, text);
    setPrompt(text);
  };

  const submit = async () => {
    if (isSending.current || prompt.trim() === "") return;
    isSending.current = true;
    setSending(true);
    setError(null);
    try {
      await send(prompt);
      write("");
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSending(false);
      isSending.current = false;
    }
  };

  return { prompt, write, submit, sending, error };
}

/**
 * For the dialog around the form: closing while it is being sent would hide whether it worked.
 * A second Esc closes a dialog without asking, unless the key itself is stopped. That is done on the
 * document because the focus can be on nothing, and then the key never goes through the dialog.
 */
export function useStayOpenWhile(sending: boolean) {
  useEffect(() => {
    if (!sending) return;
    const stopEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
    };
    document.addEventListener("keydown", stopEsc, true);
    return () => document.removeEventListener("keydown", stopEsc, true);
  }, [sending]);

  return { onCancel: (event: SyntheticEvent) => sending && event.preventDefault() };
}

export function PromptForm(props: {
  prompt: ReturnType<typeof usePrompt>;
  hint: string;
  rows: number;
  /** It can be written, but not sent yet. */
  blocked?: boolean;
  /** What the button that sends says. */
  action?: string;
  /** More buttons, before the one that sends. */
  children?: ReactNode;
}) {
  const { hint, rows, blocked = false, action = "Send", children } = props;
  const { prompt, write, submit, sending, error } = props.prompt;
  const id = useId();
  const canSend = !blocked && !sending && prompt.trim() !== "";

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSend) return;
    // The button is about to be disabled, and the keyboard would be left nowhere.
    event.currentTarget.querySelector("textarea")?.focus();
    void submit();
  };

  const sendOnCommandEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <form onSubmit={onSubmit}>
      <label className="muted" htmlFor={id}>
        {hint}
      </label>
      <textarea
        id={id}
        rows={rows}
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
        {children}
        <button type="submit" disabled={!canSend}>
          {sending ? "Sending…" : action}
        </button>
      </div>
    </form>
  );
}

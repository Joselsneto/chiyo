import { useEffect, useRef } from "react";
import { PromptForm, usePrompt } from "./PromptForm";

export interface Prompting {
  /** What the draft belongs to. */
  key: string;
  title: string;
  hint: string;
  /** Throws the reason in plain language if it was not sent. */
  send: (prompt: string) => Promise<void>;
}

export function PromptDialog(props: {
  prompting: Prompting;
  onClose: () => void;
  onSent: () => void;
}) {
  const { prompting, onClose, onSent } = props;
  const { key, title, hint, send } = prompting;
  const dialog = useRef<HTMLDialogElement>(null);
  const prompt = usePrompt(key, async (text) => {
    await send(text);
    onSent();
  });

  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="prompt-title"
      // Closing while it is being sent would hide whether it worked.
      onCancel={(event) => prompt.sending && event.preventDefault()}
      onClose={onClose}
    >
      <h2 id="prompt-title">{title}</h2>
      <PromptForm prompt={prompt} hint={hint} rows={7}>
        <button
          type="button"
          className="quiet"
          disabled={prompt.sending}
          onClick={() => dialog.current?.close()}
        >
          Cancel
        </button>
      </PromptForm>
    </dialog>
  );
}

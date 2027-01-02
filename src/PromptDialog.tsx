import { useEffect, useRef, useState } from "react";
import { backend } from "./backend";
import { ChoiceFields } from "./ChoiceFields";
import type { Chosen } from "./domain/types";
import { PromptForm, useStayOpenWhile, usePrompt } from "./PromptForm";

export interface Prompting {
  /** What the draft belongs to. */
  key: string;
  title: string;
  hint: string;
  /** Throws the reason in plain language if it was not sent. */
  send: (prompt: string, chosen: Chosen) => Promise<void>;
}

export function PromptDialog(props: {
  prompting: Prompting;
  onClose: () => void;
  onSent: () => void;
}) {
  const { prompting, onClose, onSent } = props;
  const { key, title, hint, send } = prompting;
  const dialog = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState(backend.loadChosen);
  const prompt = usePrompt(key, async (text) => {
    await send(text, chosen);
    onSent();
  });

  const choose = (next: Chosen) => {
    backend.saveChosen(next);
    setChosen(next);
  };

  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="prompt-title"
      {...useStayOpenWhile(prompt.sending)}
      onClose={onClose}
    >
      <h2 id="prompt-title">{title}</h2>
      <PromptForm prompt={prompt} hint={hint} rows={7}>
        <ChoiceFields chosen={chosen} disabled={prompt.sending} onChange={choose} />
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

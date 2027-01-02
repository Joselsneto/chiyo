import { useEffect, useRef, useState } from "react";
import { backend } from "./backend";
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

  const choose = (id: string, value: string) => {
    const { [id]: _, ...others } = chosen;
    const next = value ? { ...others, [id]: value } : others;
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
        <div className="choices">
          {backend.newSessionChoices.map(({ id, label, options }) => (
            <label key={id}>
              {label}
              <select
                value={chosen[id] ?? ""}
                disabled={prompt.sending}
                onChange={(event) => choose(id, event.target.value)}
              >
                <option value="">Default</option>
                {options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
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

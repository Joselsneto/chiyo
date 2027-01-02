import { useEffect, useRef, useState } from "react";
import { backend } from "./backend";
import { Conversation } from "./Conversation";
import { CopyCommand } from "./CopyCommand";
import { timeAgo } from "./domain/time";
import type { NoReply, Session } from "./domain/types";
import { PromptForm, usePrompt } from "./PromptForm";
import { STATE_LABEL } from "./SessionHistory";
import { useConversation } from "./useConversation";

/** Why a session cannot be continued from here, and whether the terminal can do it. */
const BLOCKED: Record<
  Exclude<NoReply, "working">,
  { reason: (provider: string) => string; inTerminal: boolean }
> = {
  "open-elsewhere": {
    reason: () => "It is open in a terminal or another app. Continue it there.",
    inTerminal: false,
  },
  "terminal-only": {
    reason: (provider) =>
      `${provider} did not record what it is asking for, so it can only be answered in the terminal.`,
    inTerminal: true,
  },
  unknown: {
    reason: () =>
      "Could not check whether it is open elsewhere, so it cannot be continued from here now.",
    inTerminal: false,
  },
  "folder-gone": {
    reason: () => "The folder it worked in was deleted, so it cannot be continued.",
    inTerminal: false,
  },
  unsupported: {
    reason: (provider) => `${provider} sessions can only be continued in the terminal.`,
    inTerminal: true,
  },
};

/** A session's conversation, and the field that continues it. */
export function SessionDialog(props: {
  session: Session;
  now: number;
  onClose: () => void;
  onSent: () => void;
}) {
  const { session, now, onClose, onSent } = props;
  const { id, title, provider, state, branch, lastActivity, reply, resumeCommand } = session;
  const { stretch, failed, readEarlier } = useConversation(session);
  const dialog = useRef<HTMLDialogElement>(null);

  // What was sent takes some seconds to show up in the conversation. Until then the session may
  // still look stopped, and sending again would send it twice.
  const lastRequest = stretch?.messages.findLast(({ from }) => from === "person")?.id;
  const [sent, setSent] = useState<{ text: string; after: string | undefined } | null>(null);
  const arriving = sent && sent.after === lastRequest ? sent.text : null;

  const prompt = usePrompt(id, async (text) => {
    if (typeof reply !== "object") throw "It cannot be continued from here now. Nothing was sent.";
    await backend.reply(reply, text);
    setSent({ text, after: lastRequest });
    onSent();
  });

  // Some prompts, such as a few commands, never show up as they were written.
  useEffect(() => {
    if (reply === "working") setSent(null);
  }, [reply]);

  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector("textarea")?.focus();
  }, []);

  const isBusy = reply === "working" || arriving !== null;
  const blocked = typeof reply === "string" && reply !== "working" ? BLOCKED[reply] : null;
  return (
    <dialog
      ref={dialog}
      className="session"
      data-state={state}
      aria-labelledby="session-title"
      // Closing while it is being sent would hide whether it worked.
      onCancel={(event) => prompt.sending && event.preventDefault()}
      onClose={onClose}
    >
      <div className="heading">
        <div>
          <h2 id="session-title">{title}</h2>
          <p className="reason">
            {provider}, {STATE_LABEL[state]}, {timeAgo(lastActivity, now)}
          </p>
          {branch && <p className="reason branch">{branch}</p>}
        </div>
        <button
          type="button"
          className="quiet"
          disabled={prompt.sending}
          onClick={() => dialog.current?.close()}
        >
          Close
        </button>
      </div>

      {stretch && (
        <Conversation
          stretch={stretch}
          provider={provider}
          sent={arriving}
          onReadEarlier={readEarlier}
        />
      )}
      {!stretch && !failed && <p className="muted conversation">Reading the conversation…</p>}
      {failed && (
        <p className="error" role="alert">
          Could not read {stretch ? "the latest part of" : ""} this conversation.
        </p>
      )}

      {/* A prompt being sent or written stays on the screen while the agent works. */}
      {blocked && !prompt.sending ? (
        <div className="blocked">
          <p>{blocked.reason(provider)}</p>
          {blocked.inTerminal && <CopyCommand command={resumeCommand} />}
        </div>
      ) : (
        <PromptForm
          prompt={prompt}
          hint={isBusy ? busyHint(provider, arriving) : hint(session)}
          rows={3}
          blocked={isBusy}
        >
          {state === "permission" && !isBusy && <CopyCommand command={resumeCommand} />}
        </PromptForm>
      )}
    </dialog>
  );
}

function busyHint(provider: string, arriving: string | null): string {
  return arriving
    ? "Sent. It goes on in the background, and the answer shows up here."
    : `${provider} is working. You can send the next prompt when it ends its turn.`;
}

function hint({ state, provider }: Session): string {
  return state === "permission"
    ? "Your answer cancels this action. To allow it, copy the command and use the terminal."
    : `Your next prompt to ${provider}. It goes on in the background.`;
}

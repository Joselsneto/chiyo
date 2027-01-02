import { useState } from "react";

/** Copies something to use in the terminal: the command that resumes a session, if not told otherwise. */
export function CopyCommand({ command, label = "Copy command" }: { command: string; label?: string }) {
  const [copy, setCopy] = useState<"ready" | "done" | "failed">("ready");
  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopy("done");
      setTimeout(() => setCopy("ready"), 2000);
    } catch {
      setCopy("failed");
    }
  };
  // The system denied clipboard access, so show the command to be copied by hand.
  if (copy === "failed") return <code className="command">{command}</code>;
  return (
    <button type="button" title={command} onClick={() => void copyCommand()}>
      {copy === "done" ? "Copied, paste in terminal" : label}
    </button>
  );
}

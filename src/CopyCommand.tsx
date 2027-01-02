import { useState } from "react";

/** Copies the command that resumes a session in the terminal. */
export function CopyCommand({ command }: { command: string }) {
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
      {copy === "done" ? "Copied, paste in terminal" : "Copy command"}
    </button>
  );
}

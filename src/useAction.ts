import { useRef, useState } from "react";

/** For a button that must not act twice, and shows why it did not work. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Two fast clicks can both come before the screen updates.
  const isBusy = useRef(false);

  const act = async (action: () => Promise<void>) => {
    if (isBusy.current) return;
    isBusy.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
      isBusy.current = false;
    }
  };

  return { busy, error, act, clear: () => setError(null) };
}

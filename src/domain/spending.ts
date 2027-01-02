import type { Run } from "./factory";

/** The tokens of a whole run, as far as they are known. Null if none are. */
export function spentIn({ steps, endedAt }: Run): { tokens: number; isAll: boolean } | null {
  const known = steps.flatMap((step) => step.tokens ?? step.earlierTokens ?? []);
  if (known.length === 0) return null;
  return {
    tokens: known.reduce((sum, tokens) => sum + tokens, 0),
    isAll:
      endedAt !== null &&
      steps.every(({ startedAt, tokens, earlierTokens }) =>
        startedAt === null ? earlierTokens !== null : tokens !== undefined,
      ),
  };
}

/** As in "84k tokens". Rounded down, so that "at least" stays true. */
export function inTokens(count: number): string {
  if (count < 1_000) return `${count} tokens`;
  if (count < 1_000_000) return `${Math.floor(count / 1_000)}k tokens`;
  return `${Math.floor(count / 100_000) / 10}M tokens`;
}

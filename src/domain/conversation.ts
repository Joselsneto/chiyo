import type { Message, Stretch } from "./types";

/** Adds what was read to what is on the screen. What does not touch it takes its place. */
export function join(current: Stretch | null, next: Stretch): Stretch {
  if (current && next.start === current.end) {
    return {
      messages: [...current.messages, ...next.messages],
      start: current.start,
      end: next.end,
    };
  }
  if (current && next.end === current.start) {
    return {
      messages: [...next.messages, ...current.messages],
      start: next.start,
      end: current.end,
    };
  }
  return next;
}

/** Actions in a row become one group. Any other message is alone in its own. */
export function groupActions(messages: Message[]): Message[][] {
  const groups: Message[][] = [];
  for (const message of messages) {
    const last = groups.at(-1);
    if (message.from === "action" && last?.[0]?.from === "action") last.push(message);
    else groups.push([message]);
  }
  return groups;
}

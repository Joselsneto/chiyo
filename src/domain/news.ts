import { waitingItems } from "./status";
import type { Item, Project, ProjectBoard } from "./types";

type Waiting = { project: Project; item: Item };

/**
 * What started waiting for the person between two reads. Something seen for the first time is
 * not news: it was already there when Chiyo opened, or when its project was added.
 */
export function newlyWaiting(before: ProjectBoard[], after: ProjectBoard[]): Waiting[] {
  return waitingItems(after).filter(({ project, item }) => {
    const previous = before.find((board) => board.project.path === project.path);
    if (!previous || (item.action.kind === "open" && !previous.knowsPullRequests)) return false;
    return !previous.items.some(({ id, status }) => id === item.id && status === "waiting");
  });
}

/** One notification for everything, however many items there are. Null if there are none. */
export function notificationFor(news: Waiting[]): { title: string; body: string } | null {
  const [first] = news;
  if (!first) return null;
  if (news.length === 1) {
    return { title: first.project.name, body: `${first.item.title}\n${first.item.reason}` };
  }
  return {
    title: `${news.length} new items waiting for you`,
    body: [...new Set(news.map(({ project }) => project.name))].join(", "),
  };
}

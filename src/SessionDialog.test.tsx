// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";
import { App } from "./App";
import { backend } from "./backend";
import type { Message, Session } from "./domain/types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const DRAFT = '--version "quoted" $(whoami)\nsecond line';
const REPLY = { id: "s1", cwd: "/game" };
let root: Root;
let session: Session;
let messages: Message[];
let reply: Mock<typeof backend.reply>;
let conversation: Mock<typeof backend.conversation>;

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((one) => one.textContent === label)!;
const click = (element: HTMLElement) => act(async () => element.click());
const textarea = () => find<HTMLTextAreaElement>("dialog textarea");
const sendButton = () => find<HTMLButtonElement>("dialog button[type=submit]");
const shown = () => [...document.querySelectorAll(".said p, .did li")].map((one) => one.textContent);

function add(from: Message["from"], text: string) {
  messages.push({ id: String(messages.length), from, text });
  session = { ...session, lastActivity: session.lastActivity + 1 };
}

/** Whether the key was stopped. The test environment does not close a dialog by itself. */
function pressEsc(focused: HTMLElement) {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  focused.dispatchEvent(event);
  return event.defaultPrevented;
}

async function type(text: string) {
  await act(async () => {
    // React only notices a change made through the original setter.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      textarea(),
      text,
    );
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  messages = [];
  session = {
    id: "s1",
    provider: "Claude Code",
    state: "finished",
    title: "Create level",
    branch: null,
    lastActivity: Date.now(),
    resumeCommand: "claude --resume s1",
    reply: REPLY,
    transcript: { format: "claude-code", file: "/s1.jsonl" },
  };
  for (let n = 1; n <= 4; n++) add(n % 2 ? "person" : "agent", `message ${n}`);
  vi.spyOn(backend, "listProjects").mockResolvedValue([{ name: "game", path: "/game" }]);
  vi.spyOn(backend, "sessions").mockImplementation(async () => [session]);
  vi.spyOn(backend, "pullRequests").mockResolvedValue([]);
  reply = vi.spyOn(backend, "reply").mockResolvedValue();
  // Two messages at a time.
  conversation = vi.spyOn(backend, "conversation").mockImplementation(async (_, { after, before }) => {
    const end = before ?? messages.length;
    const start = after ?? Math.max(end - 2, 0);
    return { messages: messages.slice(start, end), start, end };
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<App />));
});

afterEach(async () => {
  if (textarea()) await type("");
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

it("reads the conversation only while it is open, from the end and then back", async () => {
  await click(button("Refresh"));
  expect(conversation).not.toHaveBeenCalled();

  await click(button("Open"));
  expect(shown()).toEqual(["message 3", "message 4"]);
  await click(button("Show earlier messages"));
  expect(shown()).toEqual(["message 1", "message 2", "message 3", "message 4"]);
  expect(button("Show earlier messages")).toBeUndefined();

  await click(button("Close"));
  conversation.mockClear();
  add("agent", "message 5");
  await click(button("Refresh"));
  expect(conversation).not.toHaveBeenCalled();
});

it("sends a prompt once and shows it and the answer, without closing", async () => {
  await click(button("Open"));
  await type(DRAFT);
  await act(async () => {
    sendButton().click();
    sendButton().click();
  });
  expect(reply.mock.calls).toEqual([[REPLY, DRAFT]]);
  expect(textarea().value).toBe("");
  expect(shown()).toEqual(["message 3", "message 4", DRAFT]);

  // The board still says it is stopped, so sending now would send twice.
  await type("again");
  expect(sendButton().disabled).toBe(true);

  add("person", DRAFT);
  session = { ...session, state: "working", reply: "working" };
  await click(button("Refresh"));
  expect(shown()).toEqual(["message 3", "message 4", DRAFT]);
  expect(sendButton().disabled).toBe(true);

  add("agent", "done");
  session = { ...session, state: "finished", reply: REPLY };
  await click(button("Refresh"));
  expect(shown()).toEqual(["message 3", "message 4", DRAFT, "done"]);
  expect(textarea().value).toBe("again");
  expect(sendButton().disabled).toBe(false);
});

it("does not show the prompt twice when it gets there before the sending ends", async () => {
  let finish = () => {};
  reply.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  await click(button("Open"));
  await type("go");
  await click(sendButton());
  add("person", "go");
  session = { ...session, state: "working", reply: "working" };
  await click(button("Refresh"));
  await act(async () => finish());
  expect(shown()).toEqual(["message 3", "message 4", "go"]);
});

it("keeps what is being typed through a refresh, a failed send and closing", async () => {
  reply.mockRejectedValue("This session is now open in a terminal.");
  await click(button("Open"));
  const field = textarea();
  await type(DRAFT);
  add("agent", "message 5");
  await click(button("Refresh"));
  expect(textarea()).toBe(field);
  expect(field.value).toBe(DRAFT);

  await click(sendButton());
  expect(find("dialog [role=alert]").textContent).toBe("This session is now open in a terminal.");
  expect(field.value).toBe(DRAFT);
  expect(sendButton().disabled).toBe(false);

  await click(button("Close"));
  await click(button("Open"));
  expect(textarea().value).toBe(DRAFT);
});

it("keeps the field, the text and the error when the session stops taking prompts", async () => {
  reply.mockRejectedValue("This session is now open in a terminal.");
  await click(button("Open"));
  const field = textarea();
  await type(DRAFT);
  await click(sendButton());
  for (const reason of ["open-elsewhere", "unknown"] as const) {
    session = { ...session, reply: reason };
    await click(button("Refresh"));
    expect(textarea()).toBe(field);
    expect(field.value).toBe(DRAFT);
    expect(sendButton().disabled).toBe(true);
    expect(find("dialog label").textContent).toContain("open");
    expect(find("dialog [role=alert]").textContent).toContain("now open in a terminal");
  }
  await click(button("Close"));
  await click(button("Open"));
  expect(textarea().value).toBe(DRAFT);
});

it("can send again after a prompt that never shows up", async () => {
  await click(button("Open"));
  await type("/context");
  vi.useFakeTimers();
  await click(sendButton());
  await type("next");
  expect(sendButton().disabled).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  vi.useRealTimers();
  expect(sendButton().disabled).toBe(false);
});

it("Esc does not close it while sending, wherever the focus is", async () => {
  let fail = () => {};
  reply.mockReturnValue(new Promise((_, reject) => (fail = () => reject("It did not work."))));
  await click(button("Open"));
  await type("go");
  expect(pressEsc(textarea())).toBe(false);
  await click(sendButton());
  for (const focused of [textarea(), find("dialog"), document.body]) {
    expect(pressEsc(focused)).toBe(true);
  }
  await act(async () => fail());
  expect(pressEsc(document.body)).toBe(false);
});

it("goes on from the field after sending with the button", async () => {
  await click(button("Open"));
  await type("go");
  sendButton().focus();
  await click(sendButton());
  expect(document.activeElement).toBe(textarea());
});

it("can be read when it cannot be continued, and says why", async () => {
  session = { ...session, reply: "open-elsewhere" };
  await click(button("Refresh"));
  await click(button("Open"));
  expect(shown()).toEqual(["message 3", "message 4"]);
  expect(textarea()).toBeNull();
  expect(find(".blocked").textContent).toContain("open in a terminal or another app");
});

it("folds a long run of actions, but not the last ones", async () => {
  for (let n = 1; n <= 8; n++) add("action", `action ${n}`);
  conversation.mockResolvedValue({ messages, start: 0, end: messages.length });
  await click(button("Refresh"));
  await click(button("Open"));
  expect(find("summary").textContent).toBe("5 more actions");
  const last = [...document.querySelectorAll(".did > ul li")].map((one) => one.textContent);
  expect(last).toEqual(["action 6", "action 7", "action 8"]);
});

it("keeps what was read when reading again fails", async () => {
  await click(button("Open"));
  conversation.mockRejectedValue("gone");
  add("agent", "message 5");
  await click(button("Refresh"));
  expect(shown()).toEqual(["message 3", "message 4"]);
  expect(find("dialog .error").textContent).toContain("Could not read");
});

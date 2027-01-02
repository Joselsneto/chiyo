// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend } from "./backend";
import { NewSession } from "./NewSession";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PROMPT = '--version "quoted" $(whoami)\nsecond line';
const project = { name: "game", path: "/projects/game" };
const onClose = vi.fn();
const onStarted = vi.fn();
let root: Root;

const find = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const textarea = () => find<HTMLTextAreaElement>("textarea");
const sendButton = () => find<HTMLButtonElement>("button[type=submit]");

async function open() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<NewSession {...{ project, onClose, onStarted }} />));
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

beforeEach(open);
afterEach(async () => {
  await type("");
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  onClose.mockClear();
  onStarted.mockClear();
});

it("sends the text exactly as written, only once even with a double click", async () => {
  let finish = () => {};
  const start = vi
    .spyOn(backend, "startSession")
    .mockReturnValue(new Promise((resolve) => (finish = resolve)));
  await type(PROMPT);
  await act(async () => {
    sendButton().click();
    sendButton().click();
  });
  await act(async () => sendButton().click());
  expect(start.mock.calls).toEqual([["/projects/game", PROMPT]]);
  expect(onStarted).not.toHaveBeenCalled();

  await act(async () => finish());
  expect(onStarted).toHaveBeenCalledOnce();
});

it("keeps the text and shows the reason when it fails", async () => {
  vi.spyOn(backend, "startSession").mockRejectedValue("Workspace not trusted.");
  await type(PROMPT);
  await act(async () => sendButton().click());
  expect(find("[role=alert]").textContent).toBe("Workspace not trusted.");
  expect(textarea().value).toBe(PROMPT);
  expect(sendButton().disabled).toBe(false);
  expect(onStarted).not.toHaveBeenCalled();
});

it("does not send an empty prompt", async () => {
  expect(sendButton().disabled).toBe(true);
  await type("  \n ");
  expect(sendButton().disabled).toBe(true);
});

it("brings back what was written if it was closed by accident", async () => {
  await type(PROMPT);
  await act(async () => root.unmount());
  await open();
  expect(textarea().value).toBe(PROMPT);
});

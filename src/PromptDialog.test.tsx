// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend } from "./backend";
import type { Chosen } from "./domain/types";
import { PromptDialog } from "./PromptDialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PROMPT = '--version "quoted" $(whoami)\nsecond line';
const send = vi.fn<(prompt: string, chosen: Chosen) => Promise<void>>();
const onClose = vi.fn();
const onSent = vi.fn();
const prompting = { key: "s1", title: "Create level", hint: "Your answer", send };
let root: Root;

const find = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const textarea = () => find<HTMLTextAreaElement>("textarea");
const select = (label: string) =>
  [...document.querySelectorAll("label")]
    .find((element) => element.firstChild?.textContent === label)!
    .querySelector("select")!;
const sendButton = () => find<HTMLButtonElement>("button[type=submit]");

async function open() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<PromptDialog {...{ prompting, onClose, onSent }} />));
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

async function choose(label: string, value: string) {
  await act(async () => {
    select(label).value = value;
    select(label).dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(open);
afterEach(async () => {
  await type("");
  backend.saveChosen({});
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.resetAllMocks();
});

it("sends the text exactly as written, only once even with a double click", async () => {
  let finish = () => {};
  send.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  await type(PROMPT);
  await act(async () => {
    sendButton().click();
    sendButton().click();
  });
  await act(async () => sendButton().click());
  expect(send.mock.calls).toEqual([[PROMPT, {}]]);
  expect(onSent).not.toHaveBeenCalled();

  await act(async () => finish());
  expect(onSent).toHaveBeenCalledOnce();
});

it("keeps the text and shows the reason when it fails", async () => {
  send.mockRejectedValue("Workspace not trusted.");
  await type(PROMPT);
  await act(async () => sendButton().click());
  expect(find("[role=alert]").textContent).toBe("Workspace not trusted.");
  expect(textarea().value).toBe(PROMPT);
  expect(sendButton().disabled).toBe(false);
  expect(onSent).not.toHaveBeenCalled();
});

it("Esc does not close it while sending, even with the focus on nothing", async () => {
  let fail = () => {};
  send.mockReturnValue(new Promise((_, reject) => (fail = () => reject("Workspace not trusted."))));
  const pressEsc = () => {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await type(PROMPT);
  expect(pressEsc()).toBe(false);
  sendButton().focus();
  await act(async () => sendButton().click());
  expect(pressEsc()).toBe(true);
  await act(async () => fail());
  expect(pressEsc()).toBe(false);
  expect(document.activeElement).toBe(textarea());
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

it("sends what was chosen, and starts from it the next time", async () => {
  expect([select("Model").value, select("Effort").value]).toEqual(["", ""]);
  await choose("Model", "sonnet");
  await choose("Effort", "low");
  await choose("Model", "");
  await choose("Model", "haiku");
  await choose("Effort", "");
  await act(async () => root.unmount());
  await open();
  expect([select("Model").value, select("Effort").value]).toEqual(["haiku", ""]);

  await type(PROMPT);
  await act(async () => sendButton().click());
  expect(send.mock.calls).toEqual([[PROMPT, { model: "haiku" }]]);
});

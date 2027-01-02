// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend } from "./backend";
import { Markdown } from "./Markdown";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let page: HTMLElement;

beforeEach(() => {
  page = document.createElement("div");
  root = createRoot(page);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

const show = (text: string) => act(async () => root.render(<Markdown text={text} />));
const texts = (selector: string) =>
  [...page.querySelectorAll(selector)].map((one) => one.textContent);

it("formats what agents write", async () => {
  await show(
    "## Done\n\n**Two** `files`:\n\n1. one\n2. two\n\n```ts\nconst a = 1;\n  b();\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |",
  );
  expect(texts("h2")).toEqual(["Done"]);
  expect(texts("p strong")).toEqual(["Two"]);
  expect(texts("p code")).toEqual(["files"]);
  expect(texts("ol li")).toEqual(["one", "two"]);
  expect(texts("pre code")).toEqual(["const a = 1;\n  b();\n"]);
  expect(texts("th, td")).toEqual(["a", "b", "1", "2"]);
});

it("keeps single line breaks", async () => {
  await show("first\nsecond");
  expect(page.querySelectorAll("p br")).toHaveLength(1);
});

it("shows HTML as text and loads no image", async () => {
  await show('<img src="https://x.test/a.png"> <b>hi</b>\n\n![chart](https://x.test/b.png)');
  expect(page.querySelector("img, b")).toBeNull();
  expect(page.textContent).toContain("<b>hi</b>");
  expect(page.textContent).toContain("chart (https://x.test/b.png)");
});

it("opens GitHub links outside the app, and only says where the others point to", async () => {
  const openUrl = vi.spyOn(backend, "openUrl").mockResolvedValue();
  await show(
    "[PR](https://github.com/a/b/pull/1) [evil](https://github.com.evil.test/) [App](App.tsx:12) https://x.test [js](javascript:alert)",
  );
  expect(page.querySelector("a")).toBeNull();
  expect(texts("button")).toEqual(["PR"]);
  page.querySelector("button")!.click();
  expect(openUrl).toHaveBeenCalledExactlyOnceWith("https://github.com/a/b/pull/1");
  expect(page.textContent).toBe(
    "PR evil (https://github.com.evil.test/) App (App.tsx:12) https://x.test js (javascript:alert)",
  );
});

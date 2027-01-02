import { memo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { backend } from "./backend";

/** The only addresses the app may open. The same as in `src-tauri/capabilities/default.json`. */
const CAN_OPEN = "https://github.com/";

const PLUGINS = [remarkGfm, remarkBreaks];

const COMPONENTS: Components = {
  a: ({ href = "", children }) =>
    href.startsWith(CAN_OPEN) ? (
      // Not an `<a>`, which could take the whole window to the address.
      <button
        type="button"
        className="link"
        title={href}
        onClick={() => void backend.openUrl(href)}
      >
        {children}
      </button>
    ) : (
      <WithAddress address={href}>{children}</WithAddress>
    ),
  // Loading an image would tell its server that it was seen.
  img: ({ src, alt }) => (
    <WithAddress address={typeof src === "string" ? src : ""}>{alt || "image"}</WithAddress>
  ),
};

/** What cannot be opened from here still says where it points to. */
function WithAddress({ address, children }: { address: string; children: ReactNode }) {
  const isShown = !address || address.startsWith("#") || String(children).includes(address);
  return (
    <>
      {children}
      {!isShown && ` (${address})`}
    </>
  );
}

/**
 * Formatted text that runs and loads nothing: HTML in it shows up as it was written.
 * Kept while the text is the same, because the dialog is drawn again at every key typed.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={PLUGINS}
        components={COMPONENTS}
        // No address gets to the page, so a file path does not have to look like a safe one.
        urlTransform={(address) => address}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

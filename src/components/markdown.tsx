import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { isTooComplex } from "@/lib/markdown-limits";

// Section titles are second-level headings, so headings inside the text start below them.
const COMPONENTS: Components = {
  h1: "h3",
  h2: "h4",
  h3: "h5",
  h4: "h6",
  h5: "h6",
  h6: "h6",
  a: ({ href, children }) => (
    <a href={href} rel="noopener noreferrer nofollow">
      {children}
    </a>
  ),
  input: ({ checked }) => <span>{checked ? "☑" : "☐"}</span>,
};

/**
 * Shows card text. HTML in the text is not interpreted, and images are left out,
 * because loading them would tell other servers who reads the card.
 */
export function Markdown({ text }: { text: string }) {
  if (isTooComplex(text)) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          This text is too complex to format, so it is shown as it was written.
        </p>
        <p className="wrap-anywhere whitespace-pre-wrap">{text}</p>
      </div>
    );
  }
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        disallowedElements={["img"]}
        components={COMPONENTS}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

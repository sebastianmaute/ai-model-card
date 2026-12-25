import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { Markdown } from "@/components/markdown";
import { withinLimit } from "../speed";

/** The app stops formatting after some time on the clock, which also counts waiting for other programs. */
const patience = vi.hoisted(() => ({ factor: 1 }));
vi.mock("@/lib/time-limit", async (original) => {
  const { withinTime } = await original<typeof import("@/lib/time-limit")>();
  return { withinTime: <T,>(milliseconds: number, run: () => T) => withinTime(milliseconds * patience.factor, run) };
});

const render = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

test.each([
  "<script>alert(1)</script>",
  "[x](javascript:alert(1))",
  '<img src=x onerror="alert(1)">',
  "![x](https://x.test/a.png)",
  "[x](data:text/html,<script>alert(1)</script>)",
  "<https://x.test/><iframe src='https://x.test'></iframe>",
])("dangerous or remote content is removed: %s", (bad) => {
  const html = render(bad).toLowerCase();
  for (const s of ["<script", 'href="javascript', 'href="data', "<img", "<iframe"]) expect(html).not.toContain(s);
});

test("tables, lists and links are shown", () => {
  const html = render("| a | b |\n|---|---|\n| 1 | 2 |\n\n- item\n\n[docs](https://x.test/docs)");
  expect(html).toContain("<td>1</td>");
  expect(html).toContain("<li>item</li>");
  expect(html).toContain('href="https://x.test/docs"');
});

test("headings stay below the section title", () => {
  const html = render("# Big\n\n## Smaller");
  expect(html).toContain("<h3>Big</h3>");
  expect(html).toContain("<h4>Smaller</h4>");
});

test("task lists are text, without unlabelled checkboxes", () => {
  const html = render("- [x] done\n- [ ] open");
  expect(html).not.toContain("<input");
  expect(html).toContain("☑");
  expect(html).toContain("☐");
});

const nested = (levels: number) => Array.from({ length: levels }, (_, level) => `${"  ".repeat(level)}- a`).join("\n");

test.each([
  ["list markers in one line", `${"- ".repeat(2_000)}a`],
  ["quotes in one line", `${">".repeat(5_000)}a`],
  ["mixed markers in one line", `${"> - 1. ".repeat(1_000)}a`],
  ["many lines with deep lists", `${"- ".repeat(20)}a\n`.repeat(2_000)],
  ["indented lists", nested(300)],
  ["emphasis", "*a_".repeat(10_000)],
  ["emphasis in lines", "*a_\n".repeat(10_000)],
  ["emphasis in lines that look like a table", "|*a_\n".repeat(10_000)],
  ["emphasis in many paragraphs", `${"*a_".repeat(1_500)}\n\n`.repeat(20)],
  ["strikethrough", "~a~~".repeat(20_000)],
  ["brackets", "[a](".repeat(25_000)],
  ["footnotes", "[^a]".repeat(25_000)],
  ["code", Array.from({ length: 440 }, (_, i) => "`".repeat(i + 1)).join(" ")],
  ["table columns", `${"|a".repeat(25_000)}\n${"|-".repeat(25_000)}`],
  ["short rows below a wide table header", `${"|a".repeat(300)}\n${"|-".repeat(300)}\n${"a\n".repeat(10_000)}`],
  ["web addresses", "www.a.b ".repeat(12_000)],
  ["HTML", "<a ".repeat(33_000)],
  ["underlined headings", "a\n=\n".repeat(25_000)],
  ["underlined headings with empty lines", "a\n=\n\n".repeat(20_000)],
  ["underlined headings with some empty lines", `${"a\n=\n".repeat(1_000)}\n`.repeat(24)],
  ["as many underlined headings as allowed", "a\n=\n\n".repeat(1_000)],
  ["one open bracket", `[${"a\n".repeat(49_000)}`],
  ["nested brackets", `${"[".repeat(200)}${"a\n".repeat(49_000)}${"]".repeat(200)}`],
  ["a bracket that seems closed", `[\`]\`${" a".repeat(45_000)}`],
  ["punctuation after a web address", `www.a.b${"!".repeat(90_000)}a`],
  ["many wide tables", `${"|a".repeat(130)}\n${"|-".repeat(130)}\n${"a\n".repeat(140)}\n`.repeat(120)],
  ["HTML in lines", "<a\n".repeat(33_000)],
  ["as much HTML in lines as allowed, in many paragraphs", `${"<a\n".repeat(1_000)}\n`.repeat(33)],
  ["underlined headings in quotes", "> a\n> -\n".repeat(12_000)],
])("hard to format text is still shown, and quickly: %s", (_name, text) => {
  // Computing time of this thread, because the clock also counts waiting for other programs.
  const start = process.threadCpuUsage();
  expect(render(text).length).toBeGreaterThan(100);
  const { user, system } = process.threadCpuUsage(start);
  expect((user + system) / 1_000).toBeLessThan(withinLimit(2_000));
}, 120_000);

test("text that is not formatted is complete and says so", () => {
  const text = `<b>Start</b>\n${"- ".repeat(100)}end`;
  const html = render(text);
  expect(html).toContain("too complex to format");
  expect(html).toContain(`&lt;b&gt;Start&lt;/b&gt;\n${"- ".repeat(100)}end`);
});

test("long but ordinary text is formatted", () => {
  const paragraphs = "This is **bold** and [a](https://x.test) text with `code`.\n\n".repeat(1_500);
  const table = `| a | b |\n|---|---|\n${"| **1** | [x](https://x.test) |\n".repeat(500)}`;
  const headings = "Title\n=====\nText\n\n".repeat(500);
  patience.factor = 20;
  try {
    for (const text of [paragraphs, table, headings, nested(10)]) {
      const start = process.threadCpuUsage();
      expect(render(text)).not.toContain("too complex to format");
      const { user, system } = process.threadCpuUsage(start);
      // The limit of the app, in computing time.
      expect((user + system) / 1_000).toBeLessThan(withinLimit(1_000));
    }
  } finally {
    patience.factor = 1;
  }
});

test("a text that took too long is not tried again at once", () => {
  const text = `[${"b\n".repeat(49_000)}`;
  render(text);
  const start = performance.now();
  expect(render(text)).toContain("too complex to format");
  expect(performance.now() - start).toBeLessThan(withinLimit(500));
}, 120_000);

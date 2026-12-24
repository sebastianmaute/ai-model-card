import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Markdown } from "@/components/markdown";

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

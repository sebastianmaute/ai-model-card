import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { expect, test } from "vitest";

const forward = (path: string): string => path.replaceAll("\\", "/");
const DOCUMENTS = [...globSync("*.md"), ...globSync("docs/*.md"), ...globSync("docs/codemaps/*.md")].map(forward);
const CODEMAPS = DOCUMENTS.filter((file) => file.startsWith("docs/codemaps/"));

const textOf = (file: string): string => readFileSync(file, "utf8").replaceAll(/^```[\s\S]*?^```/gm, "");

/** As GitHub makes them from headings. */
const anchorOf = (heading: string): string =>
  heading.toLowerCase().replaceAll(/[^\p{L}\p{N}\s_-]/gu, "").trim().replaceAll(/\s/g, "-");
const anchorsOf = (file: string): string[] =>
  [...textOf(file).matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => anchorOf(heading));

function brokenLinks(file: string): string[] {
  // Both "[text](link "title")" and "[name]: link".
  const pattern = /(?:\]\(|^ {0,3}\[[^\]]+\]:\s*)<?(?!https?:|mailto:)([^)\s>]+)/gm;
  const links = [...textOf(file).matchAll(pattern)].map(([, link]) => link);
  return links.filter((link) => {
    const [path, anchor] = link.split("#");
    const target = path === "" ? file : forward(join(dirname(file), decodeURIComponent(path)));
    if (!existsSync(target)) return true;
    return anchor !== undefined && target.endsWith(".md") && !anchorsOf(target).includes(anchor);
  });
}

/** Lists files with their purpose. The one about tests only names the helpers. */
const SOURCE_CODEMAPS = CODEMAPS.filter((file) => !file.endsWith("/tests.md"));

/** Each heading names a folder, and each row below it a file in it. */
function filesIn(codemap: string): string[] {
  let folder = "";
  return textOf(codemap).split(/\r?\n/).flatMap((row) => {
    folder = /^#+ `([^`]+)`/.exec(row)?.[1] ?? folder;
    const file = /^\| `([^`]+\.\w+)` \|/.exec(row)?.[1];
    return file ? [posix.join(folder, file)] : [];
  });
}

test("links between documents lead somewhere", () => {
  expect(DOCUMENTS.length).toBeGreaterThan(15);
  expect(DOCUMENTS.flatMap((file) => brokenLinks(file).map((link) => `${file}: ${link}`))).toEqual([]);
});

test("the codemaps list every source file once, and no others", () => {
  // The files in components/ui come from shadcn/ui.
  const sources = [...globSync("src/**/*.{ts,tsx,css}"), ...globSync("scripts/*"), ...globSync("tools/*")]
    .map(forward)
    .filter((file) => !file.startsWith("src/components/ui/"));
  expect(SOURCE_CODEMAPS.flatMap(filesIn).toSorted()).toEqual(sources.toSorted());
});

const unique = (names: readonly string[]): string[] => [...new Set(names)].toSorted();

test("the reference explains every setting, and no others", () => {
  const example = readFileSync(".env.example", "utf8");
  const settings = [...example.matchAll(/^(?:# )?([A-Z][A-Z_]+)=/gm)].map(([, name]) => name);
  const rows = [...textOf("docs/reference.md").matchAll(/^\| `([A-Z][A-Z_]+)` \|/gm)].map(([, name]) => name);
  expect(rows.toSorted()).toEqual(unique(settings));
  const known = [...readFileSync("src/lib/env.ts", "utf8").matchAll(/^ {2}([A-Z][A-Z_]+): z/gm)].map(([, name]) => name);
  expect(known.length).toBeGreaterThan(10);
  expect(known.filter((name) => !rows.includes(name))).toEqual([]);
});

test("the documents only name commands that exist, and the tables leave none out", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
  const builtIn = ["install", "exec", "audit", "vitest"];
  // Also in blocks of code, where most commands are.
  const text = DOCUMENTS.map((file) => readFileSync(file, "utf8")).join("\n");
  const named = unique([...text.matchAll(/\bpnpm (?:run )?([a-z][a-z0-9:-]*)/g)].map(([, name]) => name));
  expect(named.filter((name) => !builtIn.includes(name) && !Object.hasOwn(scripts, name))).toEqual([]);
  const tables = ["docs/reference.md", "CONTRIBUTING.md"].map((file) => readFileSync(file, "utf8")).join("\n");
  const cells = [...tables.matchAll(/^\| (`pnpm [^|]+) \|/gm)].map(([, cell]) => cell).join(" ");
  const listed = unique([...cells.matchAll(/\bpnpm ([a-z][a-z0-9:-]*)/g)].map(([, name]) => name));
  expect(listed).toEqual(Object.keys(scripts).toSorted());
});

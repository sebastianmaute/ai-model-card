import { globSync, readFileSync } from "node:fs";
import ts from "typescript";
import { expect, test } from "vitest";

const PUBLIC = [/[\\/]login[\\/]page\.tsx$/, /[\\/]api[\\/]auth[\\/]/];
const isPublic = (file: string) => PUBLIC.some((pattern) => pattern.test(file));

type EntryPoint = { name: string; body: string };

/** Every exported function of a file, with its source text. */
function exportedFunctions(file: string): EntryPoint[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  return source.statements.flatMap((statement): EntryPoint[] => {
    const isExported =
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (!isExported) return [];
    if (ts.isFunctionDeclaration(statement))
      return [{ name: `${file}: ${statement.name?.text ?? "default"}`, body: statement.getText() }];
    if (ts.isVariableStatement(statement))
      return statement.declarationList.declarations
        .filter((d) => d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)))
        .map((d) => ({ name: `${file}: ${d.name.getText()}`, body: d.getText() }));
    return [];
  });
}

const pages = globSync("src/app/**/page.tsx");
const routes = globSync("src/app/**/route.ts");
const actions = globSync("src/**/*.{ts,tsx}").filter((file) => /^\s*["']use server["']/m.test(readFileSync(file, "utf8")));

const without = (check: string, files: string[]) =>
  files.flatMap(exportedFunctions).filter(({ body }) => !body.includes(check)).map(({ name }) => name);

test("every entry point checks the user", () => {
  const visited = [...pages, ...routes].filter((file) => !isPublic(file));
  expect(visited.length).toBeGreaterThanOrEqual(7);
  expect(without("await requireActor()", visited)).toEqual([]);
  // A redirect would throw away what someone typed, so actions answer with an error instead.
  expect(actions.length).toBeGreaterThanOrEqual(3);
  expect(without("return runAsActor(async (actor) =>", actions)).toEqual([]);
});

test("server actions live in their own files, one file per area", () => {
  // The check above sees whole files, so an action inside a component would escape it.
  for (const file of actions) expect(file).toMatch(/[\\/]actions\.ts$/);
});

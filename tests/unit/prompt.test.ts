import { PassThrough } from "node:stream";
import { expect, test } from "vitest";
import { ask } from "../../scripts/prompt";

function terminal() {
  const input = new PassThrough();
  const output = new PassThrough();
  let shown = "";
  output.on("data", (chunk: Buffer) => (shown += chunk.toString()));
  return { input, output, shown: () => shown };
}

test("a visible answer is returned without surrounding spaces", async () => {
  const { input, output } = terminal();
  const answer = ask("Email: ", { input, output });
  input.write(" ana@x.test \n");
  expect(await answer).toBe("ana@x.test");
});

test("a hidden answer is returned but never shown", async () => {
  const { input, output, shown } = terminal();
  const answer = ask("Password: ", { input, output, isHidden: true });
  for (const key of "secret pass \r") input.write(key);
  expect(await answer).toBe("secret pass ");
  expect(shown()).toContain("Password: ");
  expect(shown().replace("Password: ", "")).not.toMatch(/[a-z]/);
});

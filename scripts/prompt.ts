import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

type PromptOptions = Readonly<{
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  isHidden?: boolean;
}>;

/** Asks one question. A hidden answer is not shown while it is typed, and keeps its spaces. */
export async function ask(question: string, { input, output, isHidden = false }: PromptOptions): Promise<string> {
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const reader = createInterface({ input, output: isHidden ? silent : output, terminal: true });
  try {
    if (!isHidden) return (await reader.question(question)).trim();
    output.write(question);
    const answer = await reader.question("");
    output.write("\n");
    return answer;
  } finally {
    reader.close();
  }
}

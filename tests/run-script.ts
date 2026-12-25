import { execFile } from "node:child_process";
import { promisify } from "node:util";

export type ScriptOutput = Readonly<{ code: number; output: string }>;

/** Everything that contacts others is off, and nothing is trusted, whatever the .env file of this computer says. */
const OFFLINE = {
  TIMESTAMP_URL: "",
  TIMESTAMP_CERTIFICATES: "",
  EVIDENCE_CERTIFICATE_FILE: "",
  BLOCKCHAIN_ANCHORING: "off",
  VULNERABILITY_SOURCE: "off",
};

/** Runs a command of the app like a user would. */
export async function runScript(
  script: string,
  settings: Readonly<Record<string, string>>,
  ...parameters: readonly string[]
): Promise<ScriptOutput> {
  const args = ["--import", "tsx", script, ...parameters];
  const env = { ...process.env, ...OFFLINE, ...settings };
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, args, { env });
    return { code: 0, output: stdout + stderr };
  } catch (error) {
    const { code, stdout, stderr } = error as { code: number; stdout: string; stderr: string };
    return { code, output: stdout + stderr };
  }
}

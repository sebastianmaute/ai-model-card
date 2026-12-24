import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { DamagedSettings, SettingsChanges } from "@/components/settings-tables";
import type { SettingsHistoryRow } from "@/services/settings";

const row = (settings: SettingsHistoryRow["settings"]): SettingsHistoryRow => ({
  id: String(settings === null),
  at: new Date("2026-12-24T12:00:00Z"),
  actorName: "Ada Admin",
  settings,
});
const nothing = row({ timestampUrl: null, trustedSigners: null, certificates: [] });
const damaged = row(null);

test("a damaged change does not look as if the admin had chosen nothing", () => {
  const html = renderToStaticMarkup(<SettingsChanges changes={[damaged]} />);
  expect(html).toContain("Damaged");
  expect(html).not.toContain("None");
  expect(renderToStaticMarkup(<SettingsChanges changes={[nothing]} />)).not.toContain("Damaged");
});

test("only if the newest settings are damaged, there is a warning", () => {
  const warning = (...changes: SettingsHistoryRow[]) => renderToStaticMarkup(<DamagedSettings changes={changes} />);
  expect(warning(damaged, nothing)).toContain("The settings saved in the app are damaged");
  expect(warning(damaged)).toContain("evidence packages are signed without it");
  expect(warning(nothing, damaged)).toBe("");
  expect(warning()).toBe("");
});

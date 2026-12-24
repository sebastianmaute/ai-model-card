import { expect, test } from "vitest";
import { severityOf } from "@/sources/severity";

const v3 = (score: string) => ({ severity: [{ type: "CVSS_V3", score }] });
const word = (severity: string) => ({ database_specific: { severity } });
const CRITICAL = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H";
const LOW = "CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N";

test.each([
  ["a word", [word("MODERATE")], "medium"],
  ["a word in lower case", [word("critical")], "critical"],
  ["the highest word", [word("LOW"), word("HIGH")], "high"],
  ["a word before a vector", [{ ...word("LOW"), ...v3(CRITICAL) }], "low"],
  ["a word of another advisory before a vector", [v3(CRITICAL), word("MODERATE")], "medium"],
  ["Ubuntu's own word", [{ severity: [{ type: "CVSS_V3", score: CRITICAL }, { type: "Ubuntu", score: "medium" }] }], "medium"],
  ["Ubuntu's negligible", [{ severity: [{ type: "Ubuntu", score: "negligible" }] }], "low"],
  ["CVSS 3.1", [v3(CRITICAL)], "critical"],
  ["CVSS 3.0", [v3("CVSS:3.0/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N")], "medium"],
  ["the highest vector", [v3(LOW), v3(CRITICAL)], "critical"],
  ["a low vector", [v3(LOW)], "low"],
  ["CVSS 4.0", [{ severity: [{ type: "CVSS_V4", score: "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N" }] }], "critical"],
  ["CVSS 2", [{ severity: [{ type: "CVSS_V2", score: "AV:N/AC:L/Au:N/C:P/I:P/A:P" }] }], "high"],
  ["nothing", [{}], "unknown"],
  ["an unknown word", [word("SCARY")], "unknown"],
  ["Debian's urgency", [{ affected: [{ ecosystem_specific: { urgency: "not yet assigned" } }] }], "unknown"],
  ["an incomplete vector", [v3("CVSS:3.1/AV:N/AC:X")], "unknown"],
  ["a damaged vector", [v3("damaged")], "unknown"],
  ["an empty vector", [v3("")], "unknown"],
  ["wrong types", [{ severity: "x", database_specific: 5 }, { severity: [null, 1, { type: 1, score: [] }] }], "unknown"],
])("%s", (_name, advisories, expected) => expect(severityOf(advisories)).toBe(expected));

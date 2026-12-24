/** Optional facts about a version, mainly for AI bills of materials. Empty text means "not given". */
export type Details = Readonly<{
  license: string;
  baseModel: string;
  /** One dataset per line, each optionally followed by its web address. */
  datasets: string;
  downloadUrl: string;
  sha256: string;
  logLocation: string;
  logRetentionMonths: number | null;
}>;

export type Dataset = Readonly<{ name: string; url: string | null }>;

export const emptyDetails: Details = {
  license: "",
  baseModel: "",
  datasets: "",
  downloadUrl: "",
  sha256: "",
  logLocation: "",
  logRetentionMonths: null,
};

export const isWebAddress = (text: string): boolean => /^https?:\/\/\S+$/i.test(text) && URL.canParse(text);
export const isSecureAddress = (text: string): boolean => isWebAddress(text) && /^https:/i.test(text);

function parseDataset(line: string): Dataset {
  const lastWord = line.split(/\s+/).at(-1) ?? "";
  if (!isWebAddress(lastWord)) return { name: line, url: null };
  return { name: line.slice(0, -lastWord.length).trim() || lastWord, url: lastWord };
}

export function parseDatasets(text: string): readonly Dataset[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map(parseDataset);
}

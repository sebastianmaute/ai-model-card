/** Today as `YYYY-MM-DD` in UTC, the calendar that approvals are checked against. */
export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" });

/** Formats a `YYYY-MM-DD` date, for example "31 Dec 2027". */
export function formatDate(date: string): string {
  return dateFormat.format(new Date(`${date}T00:00:00Z`));
}

export function formatDateTime(date: Date): string {
  return `${dateFormat.format(date)}, ${timeFormat.format(date)} UTC`;
}

/**
 * Opens a page of this app with a full load. Used when the session begins or
 * ends, so that nothing of another session stays in the browser's memory.
 */
export function loadPage(path: string): void {
  window.location.assign(path);
}

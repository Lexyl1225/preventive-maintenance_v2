/** Where EPM serves the Project Tracker: a same-origin proxy that signs the user in with their EPM session. */
export const TRACKER_APP_BASE = "/api/v1/project-tracker/app/";
export const TRACKER_HOME = "user_index.html";
export const TRACKER_ROUTE = "/project-tracker";
/** Dispatched on window to reload the embedded tracker. */
export const TRACKER_RELOAD_EVENT = "epm-tracker:reload";

const LAST_EPM_PATH = "epm:lastPath";

/** Only plain tracker pages (e.g. `gantt_chart.html?id=3`) are accepted from the address bar. */
export function trackerPage(value: string | null | undefined): string | null {
  return value && /^[A-Za-z0-9_-]+\.html(\?[^#]*)?$/.test(value) ? value : null;
}

/** The EPM page to return to when switching back from the tracker. */
export function lastEpmPath(): string {
  try {
    return sessionStorage.getItem(LAST_EPM_PATH) || "/";
  } catch {
    return "/";
  }
}

export function rememberEpmPath(path: string): void {
  try {
    sessionStorage.setItem(LAST_EPM_PATH, path);
  } catch {
    /* storage unavailable: switching back goes to the dashboard */
  }
}

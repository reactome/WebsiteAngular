/**
 * The release date the site shows (the home page's numbers, the release line):
 * the day the release went live on this deployment, where the server says it,
 * else the graph's own date (its DBInfo), which is the day the graph was built,
 * days before the release went live (specs/035 T084).
 *
 * The server says it in one line of the page, `window.__RELEASE_LIVE`
 * (serve-prod.js, from content-node's health report, from what the release
 * switch writes). It names its release, and is taken only for the release the
 * database says it serves: after a rollback to a release that went live before
 * the day was recorded, or on a deployment whose graph is not the release its
 * settings name, the graph's date is shown.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A date alone ("2026-09-18") is read as midnight UTC, which is the day before
 * west of Greenwich: read as that day, wherever the reader is.
 */
function calendarDay(text: string | null | undefined): Date | undefined {
  const match = text ? DAY.exec(text) : null;
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : undefined;
}

function isLive(said: unknown): said is { release: string; date: string } {
  if (typeof said !== 'object' || said === null) return false;
  const { release, date } = said as Record<string, unknown>;
  return typeof release === 'string' && typeof date === 'string';
}

/**
 * The day to show: `live`'s, when it is the day `version` went live, else the
 * graph's date; undefined while neither is known.
 */
export function shownReleaseDate(
  graphDate: string | null | undefined,
  version: string,
  live: unknown
): Date | undefined {
  if (version && isLive(live) && live.release === version) {
    const day = calendarDay(live.date);
    if (day) return day;
  }
  return calendarDay(graphDate);
}

/** What the server put in the page, or undefined where there is no page. */
export function releaseLiveSaid(): unknown {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { __RELEASE_LIVE?: unknown }).__RELEASE_LIVE;
}

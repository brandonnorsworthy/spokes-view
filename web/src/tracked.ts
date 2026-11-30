/** URL parameter that opens the Tracked page. */
export const TRACKED_PARAM = "tracked";

export function trackedUrl(server: string): string {
  return `/?${new URLSearchParams({ server, [TRACKED_PARAM]: "1" }).toString()}`;
}

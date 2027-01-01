import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VersionIndicator, indicatorFor } from "./Versions";

const html = (info: Parameters<typeof VersionIndicator>[0]["info"], on = true): string =>
  renderToStaticMarkup(createElement(VersionIndicator, { label: "Spokes", info, updateCheck: on }));

describe("VersionIndicator", () => {
  it("current: a check, Up to date", () => {
    const out = html({ version: "0.44.0", latest: "0.44.0", status: "current" });
    expect(out).toContain("Spokes 0.44.0");
    expect(out).toContain("ver-current");
    expect(out).toContain('title="Up to date"');
    expect(out).toContain("<svg");
    expect(out).not.toContain("<a ");
  });
  it("outdated: an up arrow and a link to the release in a new tab", () => {
    const out = html({
      version: "0.43.0",
      latest: "0.44.0",
      status: "outdated",
      url: "https://github.com/o/r/releases/tag/v0.44.0",
    });
    expect(out).toContain('title="0.44.0 is available"');
    expect(out).toContain('href="https://github.com/o/r/releases/tag/v0.44.0"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain("M6 10V2.5");
  });
  it("newer: a check, Newer than the latest release", () => {
    const out = html({ version: "0.45.0", latest: "0.44.0", status: "newer" });
    expect(out).toContain('title="Newer than the latest release"');
    expect(out).toContain("<svg");
    expect(out).not.toContain("<a ");
  });
  it("unknown: grey, no icon, and says why", () => {
    const off = html({ version: "0.44.0", latest: null, status: "unknown" }, false);
    expect(off).toContain('title="Update check off"');
    expect(off).not.toContain("<svg");
    const failed = html({ version: null, latest: null, status: "unknown" });
    expect(failed).toContain('title="Couldn&#x27;t check for updates"');
    expect(failed).toContain("Spokes ?");
  });
  it("opens the notes from the number when it can, even with a newer release", () => {
    const info = { version: "0.43.0", latest: "0.44.0", status: "outdated", url: "https://x.test" };
    const out = renderToStaticMarkup(
      createElement(VersionIndicator, {
        label: "Spokes View",
        info: info as Parameters<typeof VersionIndicator>[0]["info"],
        updateCheck: true,
        onNotes: () => undefined,
      }),
    );
    expect(out).toContain("<button");
    expect(out).toContain("0.43.0, what’s new");
    expect(out).not.toContain("<a ");
  });
  it("maps statuses to indicators", () => {
    expect(indicatorFor("outdated", null, true).kind).toBe("up");
    expect(indicatorFor("unknown", null, true).kind).toBe("none");
  });
});

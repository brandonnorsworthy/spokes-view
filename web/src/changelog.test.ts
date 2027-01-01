import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseChangelog } from "./changelog";

describe("parseChangelog", () => {
  it("reads versions, dates, groups and items in order", () => {
    const text = [
      "# What's new",
      "Words before the first version.",
      "",
      "## 1.3.0 - 2027-01-02",
      "",
      "Update the server first.",
      "",
      "**New**",
      "- One thing",
      "  that goes on.",
      "- Another.",
      "",
      "**Fixed**",
      "- A bug.",
      "",
      "## 1.2.0",
      "",
      "Behind-the-scenes fixes.",
    ].join("\n");
    expect(parseChangelog(text)).toEqual([
      {
        version: "1.3.0",
        date: "2027-01-02",
        intro: ["Update the server first."],
        groups: [
          { name: "New", items: ["One thing that goes on.", "Another."] },
          { name: "Fixed", items: ["A bug."] },
        ],
      },
      { version: "1.2.0", date: null, intro: ["Behind-the-scenes fixes."], groups: [] },
    ]);
  });

  it("finds something to say for every version in this project's own file", () => {
    const own = parseChangelog(
      readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8"),
    );
    expect(own.length).toBeGreaterThan(0);
    for (const r of own) expect(r.intro.length + r.groups.length, r.version).toBeGreaterThan(0);
  });
});

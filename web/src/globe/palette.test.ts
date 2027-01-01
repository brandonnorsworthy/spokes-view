import { describe, expect, it } from "vitest";
import styles from "../styles.css?raw";
import globe from "./globe.css?raw";

function variables(css: string, selector: string): Map<string, string> {
  const block = css.slice(css.indexOf(`${selector} {`)).split("}")[0] ?? "";
  return new Map(
    [...block.matchAll(/(--[\w-]+):\s*(#\w+);/g)].map((m) => [m[1] ?? "", m[2] ?? ""]),
  );
}

describe("the globe's palette", () => {
  const light = styles.slice(styles.indexOf("@media (prefers-color-scheme: light)"));
  it.each([
    ["dark", variables(styles, ":root"), variables(globe, ".globe")],
    ["light", variables(light, ":root"), variables(globe, '.globe[data-mode="light"]')],
  ])("is the page's in %s", (_, page, own) => {
    own.delete("--space");
    expect(own.size).toBeGreaterThan(15);
    for (const [name, value] of own) expect([name, page.get(name)]).toEqual([name, value]);
  });
});

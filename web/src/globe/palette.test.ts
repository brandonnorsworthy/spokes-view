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
  it("is the dark theme's", () => {
    const dark = variables(styles, ":root");
    const own = variables(globe, ".globe");
    own.delete("--space");
    expect(own.size).toBeGreaterThan(15);
    for (const [name, value] of own) expect([name, dark.get(name)]).toEqual([name, value]);
  });
});

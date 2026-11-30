import type { ReactElement } from "react";

/** The Spokes mark: a rounded tile in the accent, waiting and next colours around a hub. Decorative. */
export function BrandMark(): ReactElement {
  return (
    <span className="brand-mark" aria-hidden="true">
      <span className="brand-mark-dot" />
    </span>
  );
}

import type { ReactElement } from "react";
import { DOC_KINDS, docIndicatorLabel, docViewUrl, hasDoc } from "./docs";
import { Icon } from "./Icon";
import type { DocKind } from "./types";

/** The kinds of page a node has, in indicator order (roadmap first). */
export function docKindsOf(node: { has_roadmap?: boolean; has_takeaway?: boolean }): DocKind[] {
  return DOC_KINDS.filter((k) => hasDoc(node, k));
}

/**
 * Small icons for the pages a node carries: a route for the roadmap, a lightbulb for the
 * takeaway. With `server` each is a link that opens that page's view (and focuses the node);
 * without, a plain icon (search results). Nothing when the node has no page.
 */
export function DocIndicators({
  node,
  server,
  className = "",
}: {
  node: { id: number; has_roadmap?: boolean; has_takeaway?: boolean };
  server?: string | null | undefined;
  className?: string;
}): ReactElement | null {
  const kinds = docKindsOf(node);
  if (kinds.length === 0) return null;
  return (
    <span className={`doc-ind-group ${className}`}>
      {kinds.map((kind) => {
        const label = docIndicatorLabel(kind);
        const icon = (
          <span className={`doc-ind doc-ind-${kind}`}>
            <Icon name={kind} size="14px" />
          </span>
        );
        return server ? (
          <a
            key={kind}
            className={`doc-ind-link doc-ind-${kind}`}
            href={docViewUrl(server, node.id, kind)}
            aria-label={label}
            title={label}
          >
            <Icon name={kind} size="15px" />
          </a>
        ) : (
          <span key={kind} role="img" aria-label={label} title={label}>
            {icon}
          </span>
        );
      })}
    </span>
  );
}

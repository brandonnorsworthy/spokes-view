import { lazy, Suspense, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { loadVersions, peekVersions } from "./startupData";
import type { VersionInfo, VersionsResponse, VersionStatus } from "./types";

const Changelog = lazy(() => import("./ChangelogDialog"));

/** The versions are fetched on load and not again for this long. */
export const REFRESH_MS = 30 * 60 * 1000;

/** What a version's indicator looks like: an icon (or none) and its tooltip. */
export interface Indicator {
  kind: "check" | "up" | "none";
  title: string;
}

export function indicatorFor(
  status: VersionStatus,
  latest: string | null,
  updateCheck: boolean,
): Indicator {
  switch (status) {
    case "current":
      return { kind: "check", title: "Up to date" };
    case "newer":
      return { kind: "check", title: "Newer than the latest release" };
    case "outdated":
      return { kind: "up", title: `${latest ?? "A newer version"} is available` };
    default:
      return {
        kind: "none",
        title: updateCheck ? "Couldn't check for updates" : "Update check off",
      };
  }
}

/**
 * "Spokes View 0.19.1" plus its small status mark. The number opens the release notes when there is
 * an `onNotes`, and otherwise links to the newer release.
 */
export function VersionIndicator({
  label,
  info,
  updateCheck,
  onNotes,
}: {
  label: string;
  info: Pick<VersionInfo, "version" | "latest" | "status" | "url">;
  updateCheck: boolean;
  onNotes?: () => void;
}): ReactElement {
  const ind = indicatorFor(info.status, info.latest, updateCheck);
  const text = info.version ?? "?";
  const href = info.status === "outdated" ? info.url : null;
  return (
    <span className={`ver ver-${info.status}`} title={ind.title}>
      {label}{" "}
      {onNotes ? (
        <button
          type="button"
          className="ver-notes"
          aria-haspopup="dialog"
          aria-label={`${text}, what’s new`}
          onClick={onNotes}
        >
          {text}
        </button>
      ) : href ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {text}
        </a>
      ) : (
        text
      )}
      {ind.kind === "check" && (
        <svg className="ver-icon" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2 6.5l2.5 2.5L10 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      )}
      {ind.kind === "up" && (
        <svg className="ver-icon" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path
            d="M6 10V2.5M2.8 5.5L6 2.3l3.2 3.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          />
        </svg>
      )}
      <span className="sr-only"> ({ind.title})</span>
    </span>
  );
}

export function useVersions(): VersionsResponse | null {
  const [data, setData] = useState<VersionsResponse | null>(() => peekVersions());
  useEffect(() => {
    let live = true;
    const run = (): void => {
      void loadVersions().then((d) => {
        if (live && d) setData(d);
      });
    };
    run();
    const t = window.setInterval(run, REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, []);
  return data;
}

/** "Spokes View 0.19.1 ✓ · Spokes 0.44.0 ✓" for the sidebar footer and the phone sheet. */
export function VersionLine({
  serverName,
}: {
  serverName?: string | null | undefined;
}): ReactElement | null {
  const data = useVersions();
  const [notes, setNotes] = useState(false);
  if (!data) return null;
  const server = serverName
    ? data.servers.find((s) => s.name.toLowerCase() === serverName.toLowerCase())
    : undefined;
  const { version, latest, status, url } = data.view;
  return (
    <>
      <p className="side-versions">
        <VersionIndicator
          label="Spokes View"
          info={data.view}
          updateCheck={data.update_check}
          onNotes={() => setNotes(true)}
        />
        {server && (
          <VersionIndicator label="Spokes" info={server} updateCheck={data.update_check} />
        )}
      </p>
      {notes && (
        <Suspense fallback={null}>
          <Changelog
            version={version}
            newer={status === "outdated" && latest && url ? { version: latest, url } : null}
            onClose={() => setNotes(false)}
          />
        </Suspense>
      )}
    </>
  );
}

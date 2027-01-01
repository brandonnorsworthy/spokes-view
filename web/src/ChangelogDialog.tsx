import { useEffect, useRef, type KeyboardEvent, type ReactElement } from "react";
import text from "../../CHANGELOG.md?raw";
import { parseChangelog } from "./changelog";
import "./changelog.css";

const releases = parseChangelog(text);

/** What changed in each version, newest first, over the page. Loaded when it is first opened. */
export default function Changelog({
  version,
  newer,
  onClose,
}: {
  /** The running version, marked in the list. */
  version: string | null;
  /** A newer release, and where to read about it. */
  newer: { version: string; url: string } | null;
  onClose: () => void;
}): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    const opener = document.activeElement;
    el?.showModal();
    return () => {
      el?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  // On a phone this opens from a sheet, and keys pressed here are not for it or the page.
  const own = (e: KeyboardEvent): void => e.stopPropagation();
  return (
    <dialog
      ref={dialog}
      role="dialog"
      className="changelog"
      aria-labelledby="changelog-title"
      onKeyDown={own}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        e.stopPropagation();
        // Only the backdrop: everything in the dialog is inside its one child.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="changelog-box">
        <header className="changelog-head">
          <h2 id="changelog-title">What’s new</h2>
          <button type="button" className="btn changelog-close" onClick={onClose}>
            Close
          </button>
        </header>
        {/* Scrolls, so the keyboard has to be able to reach it. */}
        <div
          className="changelog-list"
          tabIndex={0}
          role="region"
          aria-labelledby="changelog-title"
        >
          {newer && (
            <p className="changelog-newer">
              <a href={newer.url} target="_blank" rel="noopener noreferrer">
                Version {newer.version} is available
              </a>
            </p>
          )}
          {releases.map((r) => (
            <section key={r.version}>
              <h3>
                {r.version}
                {r.version === version && <span className="changelog-here">this version</span>}
                {r.date && <time dateTime={r.date}>{r.date}</time>}
              </h3>
              {r.intro.map((line) => (
                <p key={line}>{line}</p>
              ))}
              {r.groups.map((g) => (
                <div key={g.name}>
                  <h4>{g.name}</h4>
                  <ul>
                    {g.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}

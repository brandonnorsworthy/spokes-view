// Reads CHANGELOG.md, which is built into the app, so the notes always match the running version.

export interface Release {
  version: string;
  /** As written in the heading (YYYY-MM-DD), or null. */
  date: string | null;
  /** Lines before the first group, such as what to do when updating. */
  intro: string[];
  groups: { name: string; items: string[] }[];
}

const HEADING = /^## +v?(\d+\.\d+\.\d+)(?: +- +(\S+))?\s*$/;
const GROUP = /^\*\*(.+)\*\*\s*$/;
const ITEM = /^[-*] +(.+)$/;

/** Every version in the file, in its order. Anything before the first version is left out. */
export function parseChangelog(text: string): Release[] {
  const out: Release[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = HEADING.exec(line);
    if (heading) {
      out.push({ version: heading[1] ?? "", date: heading[2] ?? null, intro: [], groups: [] });
      continue;
    }
    const release = out.at(-1);
    if (!release || !line) continue;
    const group = GROUP.exec(line);
    if (group) {
      release.groups.push({ name: group[1] ?? "", items: [] });
      continue;
    }
    const last = release.groups.at(-1);
    const item = ITEM.exec(line);
    if (!last) release.intro.push(item?.[1] ?? line);
    else if (item) last.items.push(item[1] ?? "");
    else if (last.items.length > 0) last.items.push(`${last.items.pop() ?? ""} ${line}`);
  }
  return out;
}

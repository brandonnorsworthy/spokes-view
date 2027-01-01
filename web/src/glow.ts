// What lights up on the tree, and in which colour: the changes of a replay and a search's hit.

/** A change to light up: the node, a name for the kind of change, and its step. */
export interface Glow {
  id: number;
  change: string;
  step: number;
}

/** The page's colour variable for each change, from the status colours. */
export const GLOW_COLOURS: Readonly<Record<string, string>> = {
  added: "--next",
  done: "--done",
  dropped: "--dropped",
  claimed: "--in-progress",
  waiting: "--waiting",
  moved: "--accent",
  reopened: "--p2",
  edited: "--focus",
  /** Not a replay change: the node a search jumped to. */
  found: "--accent",
};

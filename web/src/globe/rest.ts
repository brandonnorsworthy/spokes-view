// When the globe may stop drawing. Nothing is drawn while nothing changes, but the picture is built
// up over several frames, so every change, however small, is followed by enough of them.

export class Rest {
  private left = 0;
  private last: readonly unknown[] = [];

  /**
   * Counts one frame. `moved`: nodes moved or changed in it. `seen`: what else it shows (the view,
   * the size); a value that is not the same one as last time is a change too, also when it jumped
   * there in one go. True while there is still something happening.
   */
  frame(moved: boolean, seen: readonly unknown[], settleFrames: number): boolean {
    const changed =
      moved || seen.length !== this.last.length || seen.some((v, i) => v !== this.last[i]);
    this.last = seen;
    this.left = changed ? settleFrames : Math.max(0, this.left - 1);
    return changed;
  }

  /** Whether more frames are needed before the picture is finished. */
  get wanted(): boolean {
    return this.left > 0;
  }

  /** The picture starts anew. */
  again(settleFrames: number): void {
    this.left = settleFrames;
  }
}

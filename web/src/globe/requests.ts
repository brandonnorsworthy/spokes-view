// Requests to move the camera. Each has a number that grows, and is followed once: as soon as its
// node is on the globe, which may be long after the request was made.

export interface Followed {
  focus: number;
  links: number;
}

export class Requests {
  private readonly done: Followed;

  /** `before`: what the 2D map had already followed when the globe took over. */
  constructor(before: Followed) {
    this.done = { ...before };
  }

  /** Whether this one is to be followed now. True once for each. */
  due(
    kind: keyof Followed,
    request: { id: number; seq: number } | null,
    there: (id: number) => boolean,
  ): request is { id: number; seq: number } {
    if (!request || request.seq === this.done[kind] || !there(request.id)) return false;
    this.done[kind] = request.seq;
    return true;
  }
}

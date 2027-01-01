import { Component, type ReactNode } from "react";

/** Catches a globe that failed to load or draw, so the page can go back to the 2D map. */
export class GlobeBoundary extends Component<
  { onFail: (reason: string) => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onFail("3D mode could not be loaded. Reload the page and try again.");
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

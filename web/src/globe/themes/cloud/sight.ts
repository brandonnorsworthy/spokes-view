// The camera as plain numbers for the cloud's shaders, now and one frame ago.
import { Vector3, type Node, type PerspectiveCamera } from "three/webgpu";
import { float, smoothstep, uniform } from "three/tsl";
import type { F, V3 } from "../kit";

export class Sight {
  readonly eye = uniform(new Vector3());
  readonly right = uniform(new Vector3());
  readonly up = uniform(new Vector3());
  readonly back = uniform(new Vector3());
  readonly eye0 = uniform(new Vector3());
  readonly right0 = uniform(new Vector3());
  readonly up0 = uniform(new Vector3());
  readonly back0 = uniform(new Vector3());
  /** Half the picture's width and height at distance 1. */
  readonly lens = uniform(new Vector3(1, 1, 0));
  /** How far the camera looks, and 0 to 1: how much it is among the clouds. */
  private readonly focus = uniform(50);
  readonly within = uniform(0);

  move(camera: PerspectiveCamera, distance: number, half: number): void {
    this.eye0.value.copy(this.eye.value);
    this.right0.value.copy(this.right.value);
    this.up0.value.copy(this.up.value);
    this.back0.value.copy(this.back.value);
    this.eye.value.copy(camera.position);
    camera.matrixWorld.extractBasis(this.right.value, this.up.value, this.back.value);
    const tall = Math.tan((camera.fov * Math.PI) / 360);
    this.lens.value.set(tall * camera.aspect, tall, 0);
    this.focus.value = distance;
    // By how much of the cloud fits in the picture, not by distance, which the lens changes.
    const seen = (distance * tall) / half;
    this.within.value = Math.min(1, Math.max(0, (0.85 - seen) / 0.45));
  }

  /** The way a picture point looks, not normalised: one unit forward. */
  ray(uv: Node<"vec2">): V3 {
    return this.right
      .mul(uv.x.mul(2).sub(1).mul(this.lens.x))
      .add(this.up.mul(uv.y.mul(-2).add(1).mul(this.lens.y)))
      .sub(this.back);
  }

  /** How much the vapour `t` in front of the camera gives way, so that what is looked at shows. */
  bare(t: F): F {
    return smoothstep(float(2.8), float(0.8), t.div(this.focus)).mul(this.within);
  }

  /** `t` as it would be through an ordinary lens: what detail can be seen there. */
  near(t: F): F {
    return t.mul(this.lens.y).div(0.414);
  }

  /** The other way round: how far off something is that looks as near as `near`. */
  away(near: F): F {
    return near.mul(0.414).div(this.lens.y);
  }
}

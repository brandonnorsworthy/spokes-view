// Whether this browser can run the 3D globe, and whether it crashed on it last time. Free of
// three.js: the page asks before it loads the globe.

const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i;
const STARTING_KEY = "spokes-view.3d-starting";
/** Set to "1" by tests to allow a software renderer. */
const TEST_KEY = "spokes-view.3d-software";

export const NO_GPU = "Needs a graphics card that this browser can use";
export const CRASHED =
  "3D mode did not start properly last time, so the tree opened in 2D. Turn 3D on to try again.";

function flag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function isSoftware(adapter: string): boolean {
  return SOFTWARE.test(adapter);
}

export function softwareAllowed(): boolean {
  return flag(TEST_KEY);
}

/** Why the globe cannot run on `adapter` (null: no WebGL 2 at all), or null when it can. */
export function refusal(adapter: string | null, allowSoftware: boolean): string | null {
  if (adapter === null) return NO_GPU;
  return isSoftware(adapter) && !allowSoftware ? NO_GPU : null;
}

export function adapterName(gl: WebGL2RenderingContext): string {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

let known: string | null | undefined;

/** Why 3D cannot run here, or null. WebGL 2 is the floor: every browser with WebGPU has it. */
export function gpuProblem(): string | null {
  if (known !== undefined) return known;
  let adapter: string | null = null;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl) {
      adapter = adapterName(gl);
      // Browsers allow few live contexts; give this one back.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    // No usable WebGL.
  }
  known = refusal(adapter, softwareAllowed());
  return known;
}

/** Says the globe is starting: still set on the next load means the page died with it. */
export function markStarting(on: boolean): void {
  try {
    if (on) localStorage.setItem(STARTING_KEY, "1");
    else localStorage.removeItem(STARTING_KEY);
  } catch {
    // Storage may be disabled; then there is no crash guard.
  }
}

export function diedStarting(): boolean {
  return flag(STARTING_KEY);
}

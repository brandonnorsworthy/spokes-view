import { InstancedMesh, Mesh, type Scene } from "three/webgpu";

/** Frees the shapes and materials of everything in a scene. */
export function clear(scene: Scene): void {
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const mesh = o as Mesh;
    mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
    if (o instanceof InstancedMesh) o.dispose();
  });
}

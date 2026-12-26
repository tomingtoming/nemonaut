// The programs that shadows are drawn with, made before the first picture that has them: three.js makes them while it draws the
// shadow map and stands still for each. One stand-in for every kind of thing that casts, in a depth material as WebGLShadowMap has it.
import * as T from 'three';

const materials = new Map<string, T.MeshDepthMaterial>();
/** Objects to give to the renderer's compiler: for each kind of caster under `scene` one, dressed for the shadow map. */
export function castersOf(scene: T.Object3D, camera: T.Camera): T.Object3D[] {
  const found = new Map<string, T.Object3D>();
  scene.traverseVisible(o => {
    if (!(o instanceof T.Mesh) || !o.castShadow || o.customDepthMaterial) return;
    // (A craft's own meshes are drawn by its pools.)
    if (!o.layers.test(camera.layers)) return;
    const own: T.Material | T.Material[] = o.material;
    for (const m of Array.isArray(own) ? own : [own]) {
      const holes = m.alphaTest > 0 || m.alphaToCoverage,
        map = m instanceof T.MeshStandardMaterial || m instanceof T.MeshLambertMaterial ? m.map : null,
        side =
          m.shadowSide ??
          (m.side === T.FrontSide ? T.BackSide : m.side === T.BackSide ? T.FrontSide : T.DoubleSide),
        kind = [
          Reflect.get(o, 'isBatchedMesh') === true,
          o instanceof T.InstancedMesh,
          o instanceof T.InstancedMesh && !!o.instanceColor,
          o instanceof T.SkinnedMesh,
          holes,
          !!map && map.channel,
          side
        ].join();
      if (found.has(kind)) continue;
      let depth = materials.get(kind);
      if (!depth)
        materials.set(kind, (depth = new T.MeshDepthMaterial({depthPacking: T.RGBADepthPacking, side})));
      depth.map = map;
      depth.alphaTest = holes ? 0.5 : 0;
      // The object itself in all but its material.
      const cast: T.Object3D = Object.create(o, {material: {value: depth}});
      found.set(kind, cast);
    }
  });
  return [...found.values()];
}

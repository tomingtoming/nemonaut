// Environment map of the assembly hall: a small box scene of dark walls, warm lamp rows, a cool daylight
// slit and two studio softboxes, prefiltered with PMREM. It is what glossy paint, metal and glass reflect in
// the workshop and in the catalogue thumbnails. A PMREM texture belongs to the renderer that made it, so each
// renderer builds its own (the main view once, the thumbnail renderer once).
import * as T from 'three';
/** Radiance of the brightest emitters: blurred by roughness they stay below the bloom threshold on paint. */
const LAMP = 9;
export function hangarEnvironment(renderer: T.WebGLRenderer): T.Texture {
  const scene = new T.Scene(),
    geometry = new T.BoxGeometry(1, 1, 1),
    materials: T.Material[] = [];
  const add = (size: T.Vector3Tuple, at: T.Vector3Tuple, rgb: T.Vector3Tuple, side: T.Side = T.FrontSide) => {
    const material = new T.MeshBasicMaterial({side});
    material.color.setRGB(...rgb);
    materials.push(material);
    const mesh = new T.Mesh(geometry, material);
    mesh.scale.set(...size);
    mesh.position.set(...at);
    scene.add(mesh);
    return mesh;
  };
  // Room seen from the turntable: 40 × 22 × 50 m, the eye 3 m above the floor.
  add([40, 22, 50], [0, 8, 0], [0.035, 0.05, 0.06], T.BackSide);
  add([40, 0.2, 50], [0, -3, 0], [0.16, 0.17, 0.175]);
  add([40, 0.2, 50], [0, 18.9, 0], [0.012, 0.016, 0.02]);
  // Lower walls catch the lamp light.
  add([39.8, 5, 49.8], [0, -0.5, 0], [0.07, 0.085, 0.09], T.BackSide);
  for (const x of [-12, -4, 4, 12])
    for (const z of [-18, -6, 6, 18]) add([3.2, 0.1, 0.5], [x, 18.6, z], [LAMP, LAMP * 0.84, LAMP * 0.62]);
  // Daylight: the door slit behind and a clerestory band on the left.
  add([0.9, 17, 0.1], [0, 5.5, -24.8], [LAMP * 0.75, LAMP * 0.95, LAMP * 1.2]);
  add([0.1, 2.2, 34], [-19.8, 14, 0], [1.6, 2.3, 3.1]);
  // Softboxes: the key above the front right (where the directional key light comes from) and a cool rim
  // strip behind on the left. They draw the long highlights on clearcoat and glass.
  const key = add([11, 0.2, 7], [11, 15, 12], [3.0, 2.8, 2.45]);
  key.lookAt(0, 0, 0);
  key.rotateX(Math.PI / 2);
  const rim = add([1.6, 12, 0.2], [-13, 6, -15], [2.2, 3.0, 3.9]);
  rim.lookAt(0, 3, 0);
  const pmrem = new T.PMREMGenerator(renderer),
    texture = pmrem.fromScene(scene, 0.03, 0.1, 100).texture;
  pmrem.dispose();
  geometry.dispose();
  for (const material of materials) material.dispose();
  return texture;
}

// A PMREM map is the content of a render target, which a lost WebGL context empties: after the context comes
// back the map samples black and nothing reflects. The view then builds a new one; whoever kept the old map
// to put back later (the flight's saved workshop map) asks for its replacement here.
const renewed = new WeakMap<T.Texture, T.Texture>();
export function renewHangarEnvironment(renderer: T.WebGLRenderer, old: T.Texture): T.Texture {
  const fresh = hangarEnvironment(renderer);
  renewed.set(old, fresh);
  return fresh;
}
/** The map that replaced `map` after a lost context, or `map` itself. */
export function currentEnvironment(map: T.Texture | null): T.Texture | null {
  let current = map;
  while (current && renewed.has(current)) current = renewed.get(current) ?? null;
  return current;
}

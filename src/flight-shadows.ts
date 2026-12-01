// Shadows of the one shadow-casting sun, made precise and fitted to what the camera looks at.
//  1. View-space lookup. three.js finds a fragment's place in the shadow map from its WORLD position,
//     computed on the GPU in 32-bit floats. On the Moon the craft is 1.2e7 m from the origin, where one
//     float step is a metre: shadows broke into blocks. installViewSpaceShadows() patches the shared vertex
//     chunk so that a light whose shadow.radius is NEGATIVE (the sign is free: the PCF filters use the
//     radius symmetrically or not at all) is looked up from the VIEW-space position instead, and
//     viewSpaceShadow() makes a light's shadow matrix start from view space (the product is formed on the
//     CPU in doubles). Lights that do not opt in (the space centre's) are untouched.
//  2. Fit. In flight the map covers a square around the camera's target sized from the camera distance and
//     the vessel, its depth range reaches back to scenery that can shade the vessel and forward to the
//     ground the vessel shades, the square moves in whole texels of a ground-fixed grid (no shimmer on
//     static scenery although the ground moves through the world), and the biases follow the texel size.
import * as T from 'three';

let installed = false;
/** Patches three.js's shadowmap_vertex chunk once (before any material is compiled). */
export function installViewSpaceShadows(): void {
  if (installed) return;
  installed = true;
  const stock = 'vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * shadowWorldPosition;',
    chunk = T.ShaderChunk.shadowmap_vertex;
  // A three.js that no longer has this line keeps its own lookup; lights then must not opt in.
  if (!chunk.includes(stock)) {
    installed = false;
    return;
  }
  T.ShaderChunk.shadowmap_vertex = chunk.replace(
    stock,
    'vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * ( directionalLightShadows[ i ].shadowRadius < 0.0 ? vec4( mvPosition.xyz + normalize( transformedNormal ) * directionalLightShadows[ i ].shadowNormalBias, 1.0 ) : shadowWorldPosition );'
  );
}
/**
 * Makes `light`'s shadow be looked up from view space of `camera` (the one camera that draws the scene
 * this light is in). Call once, after installViewSpaceShadows().
 */
export function viewSpaceShadow(light: T.DirectionalLight, camera: T.Camera): void {
  if (!installed) return;
  const shadow = light.shadow,
    update = shadow.updateMatrices.bind(shadow);
  shadow.radius = -Math.abs(shadow.radius);
  // Runs inside renderer.render(), after the camera's world matrix is current and before the uniforms are
  // set: world → shadow becomes view → shadow.
  shadow.updateMatrices = (l: T.Light) => {
    update(l);
    shadow.matrix.multiply(camera.matrixWorld);
  };
}

export type ShadowFit = {
  /** Half the side of the square the map covers, metres. */
  radius: number;
  /** Centre of the square, on a ground-fixed texel grid. */
  centre: T.Vector3;
  /** Distance from the centre back to the light's position and forward to the far plane, metres. */
  back: number;
  forward: number;
  bias: number;
  normalBias: number;
};
export type ShadowFitInput = {
  /** What the camera looks at (the vessel), world. */
  focus: T.Vector3;
  /** Radius of the vessel around the focus, metres. */
  vesselRadius: number;
  /** Distance from the camera to the focus, metres. */
  cameraDistance: number;
  /** Unit vector toward the sun, world. */
  sunDirection: T.Vector3;
  /** Local up at the focus, and the focus's height above the ground, metres. */
  up: T.Vector3;
  altitude: number;
  /** Centre and orientation of the ground's own frame (the body under the vessel), world. */
  groundCentre: T.Vector3;
  groundOrientation: T.Quaternion;
  mapSize: number;
};
/** Half-sides the map may take: steps of 2^(1/4), so zooming changes the texel size only now and then. */
export function shadowRadius(vesselRadius: number, cameraDistance: number): number {
  const wanted = Math.max(vesselRadius * 1.15 + 0.5, Math.min(Math.max(cameraDistance * 0.75, 6), 40));
  return 2 ** (Math.ceil(Math.log2(wanted) * 4) / 4);
}
/** Scenery this far toward the sun can still shade the vessel (the launch tower, the hangars). */
const CASTER_REACH = 150;
/** The vessel's shadow is followed down to the ground this far along the light. */
const RECEIVER_REACH = 4000;
const scratch = {
  ground: new T.Vector3(),
  light: new T.Vector3(),
  right: new T.Vector3(),
  top: new T.Vector3(),
  inverse: new T.Quaternion()
};
export function fitShadow(input: ShadowFitInput): ShadowFit {
  const {focus, sunDirection, up, groundCentre, groundOrientation, mapSize} = input,
    radius = shadowRadius(input.vesselRadius, input.cameraDistance),
    texel = (2 * radius) / mapSize,
    {ground, light, right, top, inverse} = scratch;
  // The focus and the light in the ground's frame; the texel grid is laid out there.
  inverse.copy(groundOrientation).invert();
  ground.copy(focus).sub(groundCentre).applyQuaternion(inverse);
  light.copy(sunDirection).applyQuaternion(inverse);
  right.set(0, 1, 0).cross(light);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0).cross(light);
  right.normalize();
  top.copy(light).cross(right);
  const x = ground.dot(right),
    y = ground.dot(top);
  ground
    .addScaledVector(right, Math.round(x / texel) * texel - x)
    .addScaledVector(top, Math.round(y / texel) * texel - y);
  const centre = ground.clone().applyQuaternion(groundOrientation).add(groundCentre),
    sine = sunDirection.dot(up),
    // Along the light from the focus down to the ground, plus the vessel itself; a sun below the horizon
    // has no ground to reach.
    forward =
      sine > 0
        ? Math.min(RECEIVER_REACH, (Math.max(0, input.altitude) + radius) / Math.max(sine, 0.05) + radius)
        : 2 * radius,
    back = radius + CASTER_REACH,
    range = back + forward;
  return {
    radius,
    centre,
    back,
    forward,
    // The workshop's rule, which thin double-sided fins at a grazing angle to the sun need: six texels (at
    // least 3 cm) of depth slack, in depth units of the map, and the receiver pushed five texels (at
    // least 2 cm) along its normal.
    bias: -Math.max(0.03, 6 * texel) / range,
    normalBias: Math.max(0.02, 5 * texel)
  };
}
/** Points `sun` and its shadow camera as fitted. */
export function applyShadowFit(sun: T.DirectionalLight, sunDirection: T.Vector3, fit: ShadowFit): void {
  const camera = sun.shadow.camera,
    far = fit.back + fit.forward;
  sun.target.position.copy(fit.centre);
  sun.position.copy(fit.centre).addScaledVector(sunDirection, fit.back);
  if (camera.right !== fit.radius || camera.far !== far) {
    Object.assign(camera, {
      left: -fit.radius,
      right: fit.radius,
      top: fit.radius,
      bottom: -fit.radius,
      near: 0.5,
      far
    });
    camera.updateProjectionMatrix();
  }
  sun.shadow.bias = fit.bias;
  sun.shadow.normalBias = fit.normalBias;
}
/** Radius, metres, of a sphere around a vessel's origin that holds its parts (positions and box sizes). */
export function partsRadius(
  parts: readonly {p: readonly number[]; type: string}[],
  sizeOf: (type: string) => readonly number[] | undefined
): number {
  let radius = 0;
  for (const part of parts) {
    const size = sizeOf(part.type) ?? [1, 1, 1];
    radius = Math.max(radius, Math.hypot(...part.p) + Math.hypot(...size) / 2);
  }
  return radius;
}

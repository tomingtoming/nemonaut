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
//  3. A second, near map (nearShadow; not on `low`). One map over a whole craft and the ground about it has
//     texels of centimetres: from arm's length every edge was a staircase. The light's map is an atlas of two
//     squares: the right one covers what fitShadow says, the left one a window of the same light camera
//     round what the camera looks at, at millimetres a texel. A receiver takes the near one where that
//     reaches and is led over into the wide one at its rim. The window moves in whole texels of a grid that is
//     fixed on the craft, and takes steps in size, so nothing crawls while the craft or the eye moves.
//     Its place in the wide map (scale, offset) rides in the bottom row of the light's matrix, which an
//     orthographic projection does not use: no uniform of our own in every material.
//  4. Filter. The receiver is a plane as far as the filter reaches: its slope, from screen derivatives,
//     gives every tap its own depth, so the biases stay a texel or two and shadows meet what casts them.
//     On `high` the lookup first measures how far above the receiver the blockers are, then spreads its
//     taps in proportion: a shadow is crisp where it touches its caster and soft far from it. No noise is
//     used (nothing in this renderer could average it away). `medium` takes a fixed box of 4x4 texels.
import * as T from 'three';
import {CraftPool} from './craft-pool.js';

/** Tangent of the sun's half-angle as drawn: four times the real 0.27 degrees, so the penumbra reads. */
export const SUN_TANGENT = 0.019;
/** Widest reach of the filter, in texels: of the wide map and of the near one, whose texels are finer. */
const SUN_REACH = {wide: 5, near: 9};
/** Taps of the filter and of the search for blockers: a sunflower spiral, even in every direction. */
const spiral = (count: number, from = 0.5): string =>
  Array.from({length: count}, (_, i) => {
    const r = Math.sqrt((i + from) / count),
      a = i * 2.39996323;
    return `vec2( ${(r * Math.cos(a)).toFixed(5)}, ${(r * Math.sin(a)).toFixed(5)} )`;
  }).join(', ');
const FILTER_TAPS = 16,
  SEARCH_TAPS = 8;
const SUN_SHADOW = (soft: boolean): string => `
	uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
	#ifdef USE_REVERSED_DEPTH_BUFFER
		#define SUN_NEARER( d, z ) ( ( d ) - ( z ) )
		#define SUN_LIFT( z, by ) ( ( z ) + ( by ) )
	#else
		#define SUN_NEARER( d, z ) ( ( z ) - ( d ) )
		#define SUN_LIFT( z, by ) ( ( z ) - ( by ) )
	#endif
	// Everything below works in texels of one square of the atlas: at is the receiver's place there, square
	// where the square begins, slope how its depth changes from texel to texel.
	float sunDepth( sampler2D map, float size, float square, vec2 texel ) {
		texel = clamp( texel, vec2( 0.5 ), vec2( size - 0.5 ) );
		return unpackRGBAToDepth( texelFetch( map, ivec2( texel.x + square, texel.y ), 0 ) );
	}
	float sunLit( sampler2D map, float size, float square, vec2 texel, float z ) {
		return step( SUN_NEARER( sunDepth( map, size, square, texel ), z ), 0.0 );
	}
	// Four texels, weighted by the place between them, each against the depth the receiver's plane has there.
	float sunTap( sampler2D map, float size, float square, vec2 at, float z, vec2 slope ) {
		vec2 t = at - 0.5, b = floor( t ) + 0.5, f = t - floor( t );
		vec2 d = b - at;
		float z0 = z + dot( slope, d );
		return mix(
			mix( sunLit( map, size, square, b, z0 ), sunLit( map, size, square, b + vec2( 1.0, 0.0 ), z0 + slope.x ), f.x ),
			mix( sunLit( map, size, square, b + vec2( 0.0, 1.0 ), z0 + slope.y ), sunLit( map, size, square, b + 1.0, z0 + slope.x + slope.y ), f.x ), f.y );
	}
${
  soft
    ? `	const vec2 SUN_DISC[ ${FILTER_TAPS} ] = vec2[ ${FILTER_TAPS} ]( ${spiral(FILTER_TAPS)} );
	const vec2 SUN_SEARCH[ ${SEARCH_TAPS} ] = vec2[ ${SEARCH_TAPS} ]( ${spiral(SEARCH_TAPS, 0.3)} );
	float sunSquare( sampler2D map, float size, float square, vec2 at, float z, vec2 slope, float penumbra, float reach ) {
		float blockers = 0.0, depth = 0.0;
		for ( int i = 0; i < ${SEARCH_TAPS}; i ++ ) {
			vec2 o = SUN_SEARCH[ i ] * reach;
			float nearer = SUN_NEARER( sunDepth( map, size, square, at + o ), z + dot( slope, o ) );
			if ( nearer > 0.0 ) { blockers += 1.0; depth += nearer; }
		}
		if ( blockers == 0.0 ) return 1.0;
		float spread = clamp( penumbra * depth / blockers, 2.0, reach ), sum = 0.0;
		if ( blockers == ${SEARCH_TAPS.toFixed(1)} ) return 0.0;
		for ( int i = 0; i < ${FILTER_TAPS}; i ++ ) {
			vec2 o = SUN_DISC[ i ] * spread;
			sum += sunTap( map, size, square, at + o, z + dot( slope, o ), slope );
		}
		return sum / ${FILTER_TAPS.toFixed(1)};
	}`
    : `	float sunSquare( sampler2D map, float size, float square, vec2 at, float z, vec2 slope, float penumbra, float reach ) {
		// A box of three by three bilinear taps shares its texels: sixteen reads.
		vec2 t = at - 1.5, f = fract( t ), b = floor( t ) + 0.5;
		// Most places are lit or dark all over: the corners and the middle tell, and spare the rest.
		float corner = 0.0;
		vec2 middle = b + vec2( 1.0, 2.0 );
		for ( int i = 0; i < 4; i ++ ) {
			vec2 q = b + 3.0 * vec2( float( i & 1 ), float( i >> 1 ) );
			corner += sunLit( map, size, square, q, z + dot( slope, q - at ) );
		}
		corner += sunLit( map, size, square, middle, z + dot( slope, middle - at ) );
		if ( corner == 0.0 || corner == 5.0 ) return corner / 5.0;
		vec4 wx = vec4( 1.0 - f.x, 1.0, 1.0, f.x ), wy = vec4( 1.0 - f.y, 1.0, 1.0, f.y );
		float sum = 0.0;
		for ( int j = 0; j < 4; j ++ )
			for ( int i = 0; i < 4; i ++ ) {
				vec2 q = b + vec2( float( i ), float( j ) );
				sum += wx[ i ] * wy[ j ] * sunLit( map, size, square, q, z + dot( slope, q - at ) );
			}
		return sum / 9.0;
	}`
}
	// c: the receiver in the wide map, 0..1; bias: metres-like slack as a share of the map's depth.
	float sunShadow( sampler2D map, float size, float bias, float penumbra, vec3 c ) {
		vec3 near = vec3( directionalShadowMatrix[ 0 ][ 0 ][ 3 ], directionalShadowMatrix[ 0 ][ 1 ][ 3 ], directionalShadowMatrix[ 0 ][ 2 ][ 3 ] );
		vec3 cx = dFdx( c ), cy = dFdy( c );
		float det = cx.x * cy.y - cx.y * cy.x;
		// Depth per texel of the wide map along x and y. A face the light only grazes is limited: there it is
		// dark by its own shading.
		vec2 slope = abs( det ) < 1e-14 ? vec2( 0.0 ) : vec2( cy.y * cx.z - cx.y * cy.z, cx.x * cy.z - cy.x * cx.z ) / ( det * size );
		float steep = length( slope ), most = 5.0 * abs( bias );
		slope *= min( 1.0, most / max( steep, 1e-12 ) );
		steep = min( steep, most );
		float inner = 0.0, lit = 1.0, slack = abs( bias ) + steep;
		vec2 n = c.xy * near.x + near.yz, edge = abs( n - 0.5 );
		if ( near.x > 0.0 ) inner = 1.0 - smoothstep( 0.42, 0.485, max( edge.x, edge.y ) );
${
  soft
    ? `		if ( inner > 0.0 )
			lit = sunSquare( map, size, 0.0, n * size, SUN_LIFT( c.z, slack / near.x ), slope / near.x, penumbra * near.x, ${SUN_REACH.near.toFixed(1)} );
		if ( inner < 1.0 )
			lit = mix( sunSquare( map, size, near.x > 0.0 ? size : 0.0, c.xy * size, SUN_LIFT( c.z, slack ), slope, penumbra, ${SUN_REACH.wide.toFixed(1)} ), lit, inner );`
    : `		// (One square is read, whichever serves here: two would be paid for by every pixel of a phone.)
		bool close = inner > 0.5;
		float scale = close ? near.x : 1.0;
		lit = sunSquare( map, size, close || near.x == 0.0 ? 0.0 : size, ( close ? n : c.xy ) * size, SUN_LIFT( c.z, slack / scale ), slope / scale, 0.0, 0.0 );`
}
		return lit;
	}
`;
let installed = false,
  /** Whether the opted-in light's map is the atlas of a near and a wide square. */
  atlas = false,
  /** The near square is drawn where it is this much smaller than the wide one: `medium` pays for it only close up. */
  share = 0.45,
  /** Whether it is drawn in flight as well, where nothing rests and every frame pays for it. */
  nearInFlight = true;
/**
 * Patches three.js's shadow chunks once (before any material is compiled). `filter`: the lookup of a light
 * that opted in (viewSpaceShadow), described at the top; `stock` leaves it three.js's own.
 */
export function installViewSpaceShadows(filter: 'stock' | 'box' | 'soft' = 'stock'): void {
  if (installed) return;
  installed = true;
  const lookup = 'float getShadow(',
    tested = 'if ( frustumTest ) {';
  atlas = false;
  if (
    filter !== 'stock' &&
    T.ShaderChunk.shadowmap_pars_fragment.includes(lookup) &&
    T.ShaderChunk.shadowmap_pars_fragment.includes(tested)
  ) {
    atlas = true;
    if (filter === 'box') {
      share = 0.3;
      nearInFlight = false;
    }
    T.ShaderChunk.shadowmap_pars_fragment = T.ShaderChunk.shadowmap_pars_fragment
      .replace(
        lookup,
        '\n#if NUM_DIR_LIGHT_SHADOWS > 0\n' + SUN_SHADOW(filter === 'soft') + '\n#endif\n' + lookup
      )
      .replace(
        tested,
        `
		#if NUM_DIR_LIGHT_SHADOWS > 0
		if ( shadowRadius < 0.0 ) {
			if ( ! frustumTest ) return 1.0;
			return mix( 1.0, sunShadow( shadowMap, shadowMapSize.x, shadowBias, - shadowRadius, shadowCoord.xyz ), shadowIntensity );
		}
		#endif
		` + tested
      );
  }
  // three.js adds a light's shadow.bias to the receiver's depth whichever way the depth runs. With the
  // reversed depth buffer (scene-depth.ts) nearer is larger, so the same negative bias would push the
  // receiver away from the light: turned around here, and every bias in the game keeps its sign.
  const biased = 'shadowCoord.z += shadowBias;';
  if (T.ShaderChunk.shadowmap_pars_fragment.includes(biased))
    T.ShaderChunk.shadowmap_pars_fragment = T.ShaderChunk.shadowmap_pars_fragment.replace(
      biased,
      (atlas ? '\n#if NUM_DIR_LIGHT_SHADOWS > 0\nif ( shadowRadius >= 0.0 )\n#endif\n' : '') +
        '{\n#ifdef USE_REVERSED_DEPTH_BUFFER\n shadowCoord.z -= shadowBias;\n#else\n shadowCoord.z += shadowBias;\n#endif\n}\n'
    );
  const stock = 'vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * shadowWorldPosition;',
    chunk = T.ShaderChunk.shadowmap_vertex;
  // A three.js that no longer has this line keeps its own lookup; lights then must not opt in.
  if (!chunk.includes(stock)) {
    installed = false;
    return;
  }
  T.ShaderChunk.shadowmap_vertex = chunk.replace(
    stock,
    // (w is written, not worked out: the matrix' bottom row carries the near map's place.)
    'vDirectionalShadowCoord[ i ] = vec4( ( directionalShadowMatrix[ i ] * ( directionalLightShadows[ i ].shadowRadius < 0.0 ? vec4( mvPosition.xyz + normalize( transformedNormal ) * directionalLightShadows[ i ].shadowNormalBias, 1.0 ) : shadowWorldPosition ) ).xyz, 1.0 );'
  );
}
/**
 * Makes `light`'s shadow be looked up from view space of `camera` (the one camera that draws the scene
 * this light is in). Call once, after installViewSpaceShadows().
 */
export function viewSpaceShadow(light: T.DirectionalLight, camera: T.Camera): void {
  if (!installed) return;
  const shadow = light.shadow,
    update = shadow.updateMatrices.bind(shadow),
    window = new T.Vector4();
  shadow.radius = -Math.abs(shadow.radius);
  if (atlas) {
    const squares = [new T.Vector4(0, 0, 1, 1), new T.Vector4(1, 0, 1, 1)],
      alone = new T.Vector2(1, 1),
      both = new T.Vector2(2, 1);
    shadow.getFrameExtents = () => (nearOf.has(light) ? both : alone);
    shadow.getViewportCount = () => (nearOf.has(light) ? 2 : 1);
    shadow.getViewport = i => squares[i];
  }
  const inLight = new T.Vector3(),
    wide = shadow.camera,
    // (A camera of its own: three.js uploads a camera's projection only when the camera changes.)
    close = new T.OrthographicCamera();
  // Runs inside renderer.render(), after the camera's world matrix is current and before the uniforms are
  // set: world → shadow becomes view → shadow. The near square is drawn first, as a window of the light
  // camera of the wide one, so that both hold the same depths; the matrix stays the wide one's.
  shadow.updateMatrices = (l: T.Light, square = 0) => {
    const near = nearOf.get(light),
      e = shadow.matrix.elements;
    shadow.camera = wide;
    update(l);
    if (near) {
      // The window in the light camera's plane, on a grid that starts at the anchor.
      const step = (2 * near.radius) / shadow.mapSize.x;
      inLight.copy(near.anchor).applyMatrix4(wide.matrixWorldInverse);
      const ax = inLight.x,
        ay = inLight.y;
      inLight.copy(near.focus).applyMatrix4(wide.matrixWorldInverse);
      window.x = ax + Math.round((inLight.x - ax) / step) * step;
      window.y = ay + Math.round((inLight.y - ay) / step) * step;
      if (!square) {
        close.copy(wide, false);
        Object.assign(close, {
          left: window.x - near.radius,
          right: window.x + near.radius,
          top: window.y + near.radius,
          bottom: window.y - near.radius
        });
        close.updateProjectionMatrix();
        shadow.camera = close;
        update(l);
        return;
      }
    }
    worldToMap.copy(shadow.matrix);
    shadow.matrix.multiply(camera.matrixWorld);
    row.set(0, 0, 0);
    if (!near) return;
    const scale = (wide.right - wide.left) / (2 * near.radius);
    row.set(
      scale,
      0.5 - scale * ((window.x - wide.left) / (wide.right - wide.left)),
      0.5 - scale * ((window.y - wide.bottom) / (wide.top - wide.bottom))
    );
    e[3] = row.x;
    e[7] = row.y;
    e[11] = row.z;
  };
}
/** The near square's scale and place, as the matrix' bottom row carries them, of the last map drawn. */
const row = new T.Vector3();
let castersWere = NaN;
/**
 * For a craft that stands still in the workshop: the map is drawn again only when a caster under `casters` or
 * the light has changed, or the near window has moved on; a camera that turns takes the old one along. Call
 * every frame after nearShadow().
 */
export function restingShadow(light: T.DirectionalLight, camera: T.Camera, casters: T.Object3D): void {
  const {shadow} = light;
  let sum = light.position.x + 3 * light.position.y + 7 * light.position.z + shadow.camera.right * 11,
    k = 1;
  const add = (v: number): void => {
    k = (k * 16807) % 2147483647;
    sum += v * (1 + (k % 1009));
  };
  casters.traverseVisible(o => {
    if (!(o instanceof T.Mesh) || !o.castShadow) return;
    const e = o.matrixWorld.elements;
    for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 12, 13, 14]) add(e[i]);
    add(o.geometry.id);
    // (Lane B: other levels of the parts, or a part that came or went.)
    if (o instanceof CraftPool) add(o.changes);
    const position = o.geometry.getAttribute('position');
    if (position instanceof T.BufferAttribute) add(position.version);
  });
  const near = nearOf.get(light);
  if (near) add(near.stamp);
  shadow.autoUpdate = false;
  if (sum !== castersWere || !shadow.map) shadow.needsUpdate = true;
  castersWere = sum;
  if (shadow.needsUpdate) return;
  const e = shadow.matrix.copy(worldToMap).multiply(camera.matrixWorld).elements;
  e[3] = row.x;
  e[7] = row.y;
  e[11] = row.z;
}
/** World to wide map, of the last map drawn (viewSpaceShadow's one light). */
const worldToMap = new T.Matrix4();
/**
 * Draws with `eye` in place of the camera the light's map was made for: the map stays, its matrix is turned
 * to the other view, the near square is left out.
 */
export function withFaceShadows(light: T.DirectionalLight, eye: T.Camera, draw: () => void): void {
  const {matrix} = light.shadow,
    own = matrix.clone();
  if (light.shadow.radius < 0) matrix.copy(worldToMap).multiply(eye.matrixWorld);
  draw();
  matrix.copy(own);
}
/** What the near map covers: a square of half-side `radius` round `focus`, on a grid that starts at `anchor`. */
type NearWindow = {
  focus: T.Vector3;
  anchor: T.Vector3;
  radius: number;
  /** Counts the window's moves. */ stamp: number;
};
const nearOf = new WeakMap<T.Light, NearWindow>();
/**
 * Turns the near map on what `camera` looks at, `distance` metres away; it is left out where the whole map
 * is as fine. `anchor` is a point of the craft: the texel grid hangs on it. `resting`: the craft stands in the
 * workshop (restingShadow); on `medium` only there, a phone in flight has no time for a second map. Call every
 * frame.
 */
export function nearShadow(
  light: T.DirectionalLight,
  camera: T.PerspectiveCamera,
  distance: number,
  anchor: T.Vector3,
  resting = false
): void {
  if (!atlas) return;
  const half = Math.tan((camera.fov * Math.PI) / 360) * distance,
    wanted = Math.max(0.3, 1.05 * half * Math.hypot(1, camera.aspect)),
    radius = 2 ** (Math.ceil(Math.log2(wanted) * 3) / 3),
    wide = (light.shadow.camera.right - light.shadow.camera.left) / 2;
  // (The map is made anew when the near square comes or goes: a phone pays for clearing what it does not use.)
  const window = nearOf.get(light),
    has = !!window,
    wants = (resting || nearInFlight) && radius <= share * (has ? 1.1 : 1) * wide;
  if (has !== wants) {
    light.shadow.map?.dispose();
    light.shadow.map = null;
  }
  if (!wants) {
    nearOf.delete(light);
    return;
  }
  camera.getWorldDirection(looked).multiplyScalar(distance).add(camera.position);
  // A resting craft's window is made a little larger and stays until the view has left its middle.
  const size = resting ? radius * 1.26 : radius;
  if (window && resting && window.radius === size && window.focus.distanceTo(looked) < 0.2 * size) return;
  nearOf.set(light, {
    focus: looked.clone(),
    anchor: anchor.clone(),
    radius: size,
    stamp: (window?.stamp ?? 0) + 1
  });
}
const looked = new T.Vector3();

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
    ...shadowBias(texel, range)
  };
}
/**
 * Slack against a surface shading itself, for texels of `texel` metres in a map `range` metres deep. Our own
 * filter follows the receiver's slope and needs little. three's needs six texels (at least 3 cm) of depth, and
 * the receiver pushed five texels (at least 2 cm) along its normal, for thin double-sided fins at a grazing
 * angle to the light.
 */
export function shadowBias(texel: number, range: number): {bias: number; normalBias: number} {
  return atlas
    ? {bias: -Math.max(0.003, 2 * texel) / range, normalBias: 0}
    : {bias: -Math.max(0.03, 6 * texel) / range, normalBias: Math.max(0.02, 5 * texel)};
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
  sunPenumbra(sun, SUN_TANGENT);
}
/**
 * Opts a view-space light (viewSpaceShadow) into the penumbra filter: `tangent` is the tangent of the
 * source's half-angle (how fast a shadow edge widens with distance from its caster). Call after the
 * shadow camera is fitted, whenever it changes. The (negative) shadow.radius carries it to the shader as
 * penumbra texels per unit of the map's depth range.
 */
export function sunPenumbra(light: T.DirectionalLight, tangent: number): void {
  const camera = light.shadow.camera,
    texel = (camera.right - camera.left) / light.shadow.mapSize.x;
  light.shadow.radius = -Math.max(2, (tangent * (camera.far - camera.near)) / texel);
}
/** Radius, metres, of a sphere around a vessel's origin that holds its parts (positions and box sizes). */
export function partsRadius<P extends {p: readonly number[]; type: string}>(
  parts: readonly P[],
  sizeOf: (type: string, part: P) => readonly number[] | undefined
): number {
  let radius = 0;
  for (const part of parts) {
    const size = sizeOf(part.type, part) ?? [1, 1, 1];
    radius = Math.max(radius, Math.hypot(...part.p) + Math.hypot(...size) / 2);
  }
  return radius;
}

/** Change the existing light in place: no shader variants. The flight fit runs every frame, but the
 * workshop keeps both its fit and its shadow map between edits, so update its bias and redraw once. */
export function resizeShadowMap(light: T.DirectionalLight, size: number): void {
  const {shadow} = light;
  if (shadow.mapSize.x === size) return;
  shadow.map?.dispose();
  shadow.map = null;
  shadow.mapSize.set(size, size);
  shadow.needsUpdate = true;
  const {right, left, far, near} = shadow.camera;
  Object.assign(shadow, shadowBias((right - left) / size, far - near));
}

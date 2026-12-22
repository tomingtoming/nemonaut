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
//  3. Penumbra (`high` only; the other tiers keep three.js's filter byte for byte). three.js's soft filter
//     is a fixed 3x3 texel box: every shadow edge is the same hard line. For a light that opts in
//     (shadow.radius below -1.5, see sunPenumbra) the lookup first measures how far above the receiver the
//     blockers are (five taps), then spreads the same nine bilinear taps over up to SUN_SPREAD texels each
//     way in proportion: a shadow is crisp where it touches its caster and soft far from it. No noise is
//     used (nothing in this renderer could average it away). The bias grows with the slope of the
//     receiver as the light sees it (from screen derivatives), so the wider filter does not self-shadow
//     and faces the light only grazes lose the hatching a constant bias left on them.
import * as T from 'three';

/** Tangent of the sun's half-angle as drawn: four times the real 0.27 degrees, so the penumbra reads. */
export const SUN_TANGENT = 0.019;
/** Widest spacing of the nine filter taps, in shadow-map texels. */
const SUN_SPREAD = 4;
const SOFT_SHADOW = `
	#ifdef USE_REVERSED_DEPTH_BUFFER
		#define SUN_NEARER( d, z ) ( ( d ) - ( z ) )
		#define SUN_LIFT( z, by ) ( ( z ) + ( by ) )
	#else
		#define SUN_NEARER( d, z ) ( ( z ) - ( d ) )
		#define SUN_LIFT( z, by ) ( ( z ) - ( by ) )
	#endif
	// The stock 3x3 box of bilinear taps (a 4x4 block of texels), with the receiver lifted by "lift".
	float sunBox( sampler2D map, vec2 size, vec2 uv, float z ) {
		vec2 t = uv * size - 1.0, f = fract( t ), e = 1.0 / size, b = ( floor( t ) + 0.5 ) * e;
		vec4 wx = vec4( 1.0 - f.x, 1.0, 1.0, f.x ), wy = vec4( 1.0 - f.y, 1.0, 1.0, f.y );
		float sum = 0.0;
		for ( int j = 0; j < 4; j ++ )
			for ( int i = 0; i < 4; i ++ )
				sum += wx[ i ] * wy[ j ] * texture2DCompare( map, b + vec2( float( i ), float( j ) ) * e, z );
		return sum / 9.0;
	}
	float sunTap( sampler2D map, vec2 size, vec2 uv, float z ) {
		vec2 t = uv * size - 0.5, f = fract( t ), e = 1.0 / size, b = ( floor( t ) + 0.5 ) * e;
		return mix(
			mix( texture2DCompare( map, b, z ), texture2DCompare( map, b + vec2( e.x, 0.0 ), z ), f.x ),
			mix( texture2DCompare( map, b + vec2( 0.0, e.y ), z ), texture2DCompare( map, b + e, z ), f.x ), f.y );
	}
	// c is the receiver in the map (xy) with its biased depth (z).
	float sunShadow( sampler2D map, vec2 size, float bias, float penumbra, vec3 c ) {
		vec2 e = 1.0 / size;
		// How fast the receiver's depth changes across one texel of the map (from screen derivatives): a face
		// the light grazes needs that much more bias per texel of filter reach, a face it meets squarely
		// none. Only ever added, and limited: a wrong value at a triangle's edge can leak a little light at a
		// contact but cannot draw a false shadow.
		vec3 cx = dFdx( c ), cy = dFdy( c );
		float det = abs( cx.x * cy.y - cx.y * cy.x );
		vec2 slope = abs( vec2( cy.y * cx.z - cx.y * cy.z, cx.x * cy.z - cy.x * cx.z ) ) / max( det, 1e-12 );
		float steep = min( dot( slope, e ), 2.0 * abs( bias ) );
		float blockers = 0.0, depth = 0.0, z = SUN_LIFT( c.z, steep * ( 1.0 + 1.5 * ${SUN_SPREAD.toFixed(2)} ) );
		for ( int i = 0; i < 5; i ++ ) {
			vec2 o = i == 0 ? vec2( 0.0 ) : vec2( i < 3 ? - 1.0 : 1.0, i == 1 || i == 3 ? - 1.0 : 1.0 ) * ( 1.5 * ${SUN_SPREAD.toFixed(2)} ) * e;
			float nearer = SUN_NEARER( unpackRGBAToDepth( texture2D( map, c.xy + o ) ), z );
			if ( nearer > 0.0 ) { blockers += 1.0; depth += nearer; }
		}
		float spread = blockers > 0.0 ? clamp( penumbra * depth / blockers, 1.0, ${SUN_SPREAD.toFixed(2)} ) : 1.0;
		if ( spread < 1.05 ) return sunBox( map, size, c.xy, SUN_LIFT( c.z, steep * 2.0 ) );
		float sum = 0.0;
		z = SUN_LIFT( c.z, steep * ( 0.5 + 1.5 * spread ) );
		for ( int j = - 1; j <= 1; j ++ )
			for ( int i = - 1; i <= 1; i ++ )
				// The grid of nine is turned by atan(1/2): across any straight edge the taps then fall at nine
				// evenly spread distances instead of three, which is what keeps a wide penumbra from banding.
				sum += sunTap( map, size, c.xy + vec2( float( 2 * i - j ), float( i + 2 * j ) ) * ( 0.4472 * spread ) * e, z );
		return sum / 9.0;
	}
`;
let installed = false;
/**
 * Patches three.js's shadow chunks once (before any material is compiled). `soft` adds the penumbra
 * filter described at the top; without it the fragment chunk only gets the reversed-depth bias fix.
 */
export function installViewSpaceShadows(soft = false): void {
  if (installed) return;
  installed = true;
  const lookup = 'float getShadow(',
    tested = 'if ( frustumTest ) {';
  if (
    soft &&
    T.ShaderChunk.shadowmap_pars_fragment.includes(lookup) &&
    T.ShaderChunk.shadowmap_pars_fragment.includes(tested)
  )
    T.ShaderChunk.shadowmap_pars_fragment = T.ShaderChunk.shadowmap_pars_fragment
      .replace(lookup, SOFT_SHADOW + lookup)
      .replace(
        tested,
        tested +
          `
		#if defined( SHADOWMAP_TYPE_PCF_SOFT )
		if ( shadowRadius < - 1.5 ) {
			return mix( 1.0, sunShadow( shadowMap, shadowMapSize, shadowBias, - shadowRadius, shadowCoord.xyz ), shadowIntensity );
		}
		#endif
`
      );
  // three.js adds a light's shadow.bias to the receiver's depth whichever way the depth runs. With the
  // reversed depth buffer (scene-depth.ts) nearer is larger, so the same negative bias would push the
  // receiver away from the light: turned around here, and every bias in the game keeps its sign.
  const biased = 'shadowCoord.z += shadowBias;';
  if (T.ShaderChunk.shadowmap_pars_fragment.includes(biased))
    T.ShaderChunk.shadowmap_pars_fragment = T.ShaderChunk.shadowmap_pars_fragment.replace(
      biased,
      '\n#ifdef USE_REVERSED_DEPTH_BUFFER\n shadowCoord.z -= shadowBias;\n#else\n shadowCoord.z += shadowBias;\n#endif\n'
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

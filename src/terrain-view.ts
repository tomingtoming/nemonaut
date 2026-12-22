// What the planet's surface shader works out for the ground around the eye, kept for whatever stands on
// that ground and must take the same light and colour (grass blades, trees): the terrain shades itself
// (surface-shaders.ts), three.js lights would not agree with it at dusk and at night.
// Written once a frame by FlightScenery.update; plain uniform objects, shared by reference.
import * as T from 'three';

export const terrainView = {
  /** Sun radiance on a surface facing it at the eye's ground (the shader's sunL; 0 with the sun down). */
  sun: {value: new T.Vector3()},
  /** Sky light on level ground there (the shader's ambient term, with its twilight lift). */
  ambient: {value: new T.Vector3()},
  /** Moonlight on level ground there. */
  moon: {value: new T.Vector3()},
  /**
   * How far the flight's look (flight-lighting.ts) raises the sun (x) and the sky fill (y) over the physical
   * light: the terrain takes the same stops as the buildings on it. Already in `sun` and `ambient` above.
   */
  look: {value: new T.Vector2(1, 1)},
  /** Unit vector to the sun in body-fixed axes (the launch site's frame). */
  sunDir: {value: new T.Vector3(0, 1, 0)},
  /** The eye in the noise frame, wrapped to DETAIL_PERIOD (the shader's camDetail), and the same eye from the launch site. */
  camDetail: {value: new T.Vector3()},
  siteEye: {value: new T.Vector3(0, 1e9, 0)},
  /** Body-fixed axes to the noise frame. */
  toNoise: {value: new T.Matrix3()},
  /**
   * The land's colour at the eye before the field-scale drifts (the biome mix), the dry-grass colour the
   * drifts lean to, and x: how much of the ground is meadow, y and z: the two coarse noise values the
   * drifts use (n3 and n4 of the shader).
   */
  land: {value: new T.Vector3(0.15, 0.18, 0.06)},
  savanna: {value: new T.Vector3(0.33, 0.3, 0.13)},
  macro: {value: new T.Vector3(1, 0.5, 0.5)}
};

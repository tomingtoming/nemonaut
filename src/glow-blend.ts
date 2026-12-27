import * as T from 'three';
/**
 * How anything that glows is laid over the picture: its light is added, and the picture's alpha stays as it is. That
 * alpha tells the last pass where bare sky is (render-pipeline.ts, toeShare); a glow that added its own to it cut its
 * whole outline out of the black sky as a dark-blue bubble, also where it gave no light at all.
 */
export const ADDED_LIGHT = {
  blending: T.CustomBlending,
  blendEquation: T.AddEquation,
  blendSrc: T.SrcAlphaFactor,
  blendDst: T.OneFactor,
  blendSrcAlpha: T.ZeroFactor,
  blendDstAlpha: T.OneFactor
} as const;

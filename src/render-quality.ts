// Render quality per device and tier. Pure (no three.js, no DOM): the renderers map shadowType to the
// three.js constant and hand the object to their RenderPipeline. Chosen once when a renderer is created
// (a WebGL context's antialias cannot change later).
//  - `low`    exactly the direct rendering used before the HDR pipeline existed: no render targets, the
//             canvas's own MSAA, tone mapping in every material. The fallback that always works.
//  - `medium` HDR target + tone-mapping composite, bloom with fewer levels, 2x MSAA. Default on touch.
//  - `high`   the same with 4x MSAA, the full bloom chain and ambient occlusion. Default on the desktop.
// Touch devices (phones, tablets) keep their lower pixel-ratio cap, smaller shadow maps and the cheaper
// PCF shadow filter on every tier. Other modules read the knobs they need from the object
// (`mainRenderQuality()` in scene.ts returns the active one).
export type RendererRole = 'main' | 'center';
export type RenderTier = 'low' | 'medium' | 'high';
export type RenderQuality = {
  tier: RenderTier;
  touch: boolean;
  pixelRatio: number;
  shadowMapSize: number;
  shadowType: 'pcf-soft' | 'pcf';
  /** MSAA of the canvas itself: only on `low`; the HDR tiers multisample their render target instead. */
  antialias: boolean;
  /** Lose the context of a renderer that is no longer used (the thumbnail renderer) instead of keeping it. */
  releaseUnusedContexts: boolean;
  /** Scene is rendered into a float target and tone-mapped by the composite pass. */
  hdr: boolean;
  /** Samples of the HDR scene target (0 on `low`). */
  msaaSamples: number;
  bloom: boolean;
  /** Mip levels of the bloom chain (0 without bloom). */
  bloomLevels: number;
  /** Screen-space ambient occlusion (needs the scene's depth as a texture). Only on `high`. */
  ao: boolean;
  /** Depth taps per half-resolution pixel of the AO pass (0 without AO). */
  aoSamples: number;
  /** Lowest internal resolution scale the frame-time governor may go down to. */
  minRenderScale: number;
};
/** Highest pixel ratio on touch devices, by renderer: the flight/workshop view and the space centre. */
export const TOUCH_PIXEL_RATIO_CAP: Record<RendererRole, number> = {main: 1.5, center: 1.25};
export const DESKTOP_PIXEL_RATIO_CAP = 2;
const TIERS: Record<
  RenderTier,
  Pick<
    RenderQuality,
    'antialias' | 'hdr' | 'msaaSamples' | 'bloom' | 'bloomLevels' | 'ao' | 'aoSamples' | 'minRenderScale'
  >
> = {
  // Antialias stays on for touch too: phone GPUs are tile based and resolve the canvas's MSAA on chip, so
  // it costs little next to the pixel count, and without it the lowered pixel ratio shows stair-stepped
  // part edges.
  low: {
    antialias: true,
    hdr: false,
    msaaSamples: 0,
    bloom: false,
    bloomLevels: 0,
    ao: false,
    aoSamples: 0,
    minRenderScale: 1
  },
  medium: {
    antialias: false,
    hdr: true,
    msaaSamples: 2,
    bloom: true,
    bloomLevels: 4,
    ao: false,
    aoSamples: 0,
    minRenderScale: 0.6
  },
  high: {
    antialias: false,
    hdr: true,
    msaaSamples: 4,
    bloom: true,
    bloomLevels: 6,
    ao: true,
    aoSamples: 10,
    minRenderScale: 0.6
  }
};
// Content that is built without a renderer at hand (procedural textures, part and scenery materials, the
// hangar) asks for the tier here. Both renderers of a page run on the same tier and announce it before they
// draw; until then, and everywhere in the node tests, it is `high`.
let content: RenderTier = 'high';
const followers: (() => void)[] = [];
export function setContentTier(tier: RenderTier): void {
  if (tier === content) return;
  content = tier;
  for (const follow of followers) follow();
}
export const contentTier = (): RenderTier => content;
/** Runs `apply` now and again when the tier is announced: for what a module builds while it is imported. */
export function followContentTier(apply: () => void): void {
  followers.push(apply);
  apply();
}
/**
 * Anisotropic filtering of the tiling noise and foliage textures. On ground seen at a grazing angle every
 * tap of a 4x filter costs up to four: on the space centre's terrain 4x cost 0.9 ms against 1x on `high`
 * and 2x 0.3 ms on `medium` (Radeon 780M), so only `high` filters, at 2x.
 */
export const textureAnisotropy = (): number => ({low: 1, medium: 1, high: 2})[content];
export const defaultTier = (isTouch: boolean): RenderTier => (isTouch ? 'medium' : 'high');
/** The `?quality=low|medium|high` override in a URL's query string, or null. */
export function tierOverride(search: string): RenderTier | null {
  const value = (new URLSearchParams(search).get('quality') ?? '').toLowerCase();
  return value === 'low' || value === 'medium' || value === 'high' ? value : null;
}

export function renderQuality(
  isTouch: boolean,
  dpr: number,
  role: RendererRole = 'main',
  tier: RenderTier = defaultTier(isTouch)
): RenderQuality {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  if (!isTouch)
    return {
      tier,
      touch: false,
      pixelRatio: Math.min(ratio, DESKTOP_PIXEL_RATIO_CAP),
      // 2048 on every tier: the main view's map is fitted around the vessel (a texel is under a centimetre
      // on the pad). 4096 was measured at +4.2 ms on the pad (Radeon 780M): the pad fills the whole map.
      shadowMapSize: 2048,
      shadowType: 'pcf-soft',
      releaseUnusedContexts: false,
      ...TIERS[tier]
    };
  return {
    tier,
    touch: true,
    pixelRatio: Math.min(ratio, TOUCH_PIXEL_RATIO_CAP[role]),
    shadowMapSize: 1024,
    shadowType: 'pcf',
    releaseUnusedContexts: true,
    ...TIERS[tier],
    // The last resort on touch is a quarter of the pixels, even on the direct path.
    minRenderScale: 0.5
  };
}

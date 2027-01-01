// HDR render pipeline, one per WebGLRenderer (the main view and the space centre):
//   scene → half-float target (MSAA, depth) → mip-chain bloom, half-resolution ambient occlusion →
//   composite to the canvas (occlusion, bloom add, vignette, tone mapping + exposure, sRGB, dither/grain).
// On the `low` tier, or when the HDR path is unavailable or fails, draw straight to the canvas.
// On touch screens the governor can adjust its pixel ratio without allocating an HDR target.
//
// CONVENTION FOR EVERYTHING DRAWN THROUGH A PIPELINE
//  - Shade in linear, scene-referred values. With today's lights (sun 2.4 + hemisphere + room environment)
//    sunlit white surfaces reach 1.5–2 (up to 3.5 for a white wall facing a low sun, whose light is raised
//    against the sky), so the bloom threshold is 2.5 with a soft knee of 1 (bloom fades in from 1.5 and is
//    full above 3.5). Whatever should glow (plumes, re-entry plasma, lamps, emissive
//    windows) must output values above that: MeshStandardMaterial.emissiveIntensity, an unlit colour
//    multiplied up, or a shader writing 4–16. Far above ~30 defeats the MSAA resolve at silhouettes
//    (stair-steps), so keep sources moderate and let bloom carry the glow.
//  - Leave `toneMapped` at its default (true) on such materials and, in a ShaderMaterial, end main() with
//    `#include <tonemapping_fragment>` and `#include <colorspace_fragment>`. three.js applies both only when
//    drawing straight to the canvas, so the same material is tone-mapped in the forward pass on `low` and
//    writes linear HDR into the target on `medium`/`high`. `toneMapped: false` with values above 1 clips to
//    flat white on `low`; use it only for colours that stay below 1 (they are still tone-mapped by the
//    composite on the HDR tiers, so they come out slightly darker there than on `low`).
//  - There is ONE tone mapper and ONE exposure per renderer: renderer.toneMapping and
//    renderer.toneMappingExposure. Change them through pipeline.setToneMapping() / setExposure() so both
//    paths agree; never tone-map in a material yourself. On `medium`/`high` the curve is the game's
//    `filmic` look (below: AgX with a fitted contrast grade; `?tone=aces` shows the old one). `low` keeps
//    ACES: there the curve runs in every material for every stacked layer, and filmic cost 0.3-0.4 ms on
//    the pad; blacks and mids agree between the two, only highlights differ (`?tone=filmic` forces it).
//    In flight the exposure is NOT yours
//    to set: flight-lighting.ts sets it every frame from the sun's elevation, the air and the Moon
//    (0.74 toward a low sun and on the Moon, up to 1.15 in twilight), and scales the sun, the sky fill and
//    scene.environmentIntensity to match. A shader that lights itself reads `flightLight` from that module
//    (this frame's sun and sky colours as the standard materials get them) instead of sun.color/intensity.
//  - A Color scene.background and scene.fog are part of the HDR picture on `medium`/`high`: the clear
//    colour is drawn into the target and three.js mixes fog in before the composite, so both are
//    tone-mapped like everything else. On `low` three.js writes the clear colour unmapped and adds fog after
//    the material's tone mapping, so the same colour is display-referred there. Fogged and background
//    areas therefore differ between the tiers (ACES makes dark, saturated fog darker): pick such colours by
//    looking at an HDR tier, then check `low`.
//  - Blending happens in linear light on the HDR tiers (on `low` it happens in the sRGB canvas), so
//    half-transparent and additive layers mix a little differently between the tiers: check both.
//  - Helpers and markers (BoxHelper, gizmo, grid) stay in the scene pass; keep their colours at or below 1
//    so they neither bloom nor blow out.
//  - Additive/transparent effects need nothing special. Do not read the canvas back or call
//    renderer.render() for the main scene yourself: go through pipeline.render(). Passes that
//    need the scene's depth: see "Reading scene depth" below.
//  - Depth. The main view has two depth paths (scene-depth.ts): a reversed 32-bit float buffer on
//    `medium`/`high` where the browser has EXT_clip_control, three.js's logarithmic buffer otherwise (`low`,
//    other browsers, `?depth=log`). On the reversed path the GPU rejects hidden fragments BEFORE shading
//    them; on the logarithmic path every layer is shaded in full (the pad stacked nine: 9 ms on `low`). So:
//      · never write gl_FragDepth in a main-view material (it switches the early rejection off for that
//        material); keep the logdepthbuf_* chunks, which are empty on the reversed path;
//      · the cleared ("nothing opaque here") depth is 0 on the reversed path and 1 otherwise: use
//        depthEmpty(d) and viewDepth(d) from VIEW_DEPTH_GLSL, never compare a sample with 1 yourself; to put
//        a vertex on the far plane use gl_Position.z = 0 under #ifdef USE_REVERSED_DEPTH_BUFFER;
//      · polygonOffset has no effect in the main view on either path (it never had); shadow.bias keeps its
//        usual negative sign on both;
//      · opaque objects are sorted front to back per OBJECT only. A merged mesh with layers inside it, a
//        DoubleSide opaque material, or ground drawn before what stands on it still pays for every layer:
//        give big ground-like surfaces a renderOrder above the scenery on them (the terrain patch uses 5).
//  - Ambient occlusion (`high` only) is computed from the opaque scene's depth at half resolution and
//    multiplied onto the lit picture in the composite, fading out for pixels brighter than aoBright and
//    beyond aoDistance. Whatever writes no depth (sky, plumes, particles, glows) neither casts nor blocks
//    it; such an effect drawn over an occluded surface is darkened with it unless it is bright (HDR), so
//    keep faint smoke off contact creases or accept the tint. A new opaque material must write depth the
//    standard way (the stock vertex transform and the logdepthbuf chunks) or it gets wrong occlusion.
//  - Reading scene depth: when quality.ao is on, pipeline.sceneDepth is the resolved depth of the scene
//    target (nearest filtering, `.x`), valid for passes that run AFTER the scene pass. Turn it into metres
//    along the view axis with VIEW_DEPTH_GLSL / depthRange(near, far, true) from scene-depth.ts (`true`
//    means "the main view's encoding, whichever it is"; the space centre writes standard depth). DURING the
//    scene pass the texture still holds the previous frame, and sampling it is only legal while the target
//    is multisampled (pipeline.sceneDepthReadableInScene): good enough for soft particles, which must also
//    work without it. It is null on `low`, `medium` and after a depth fallback.
//  - Branch on `pipeline.hdr` (false on `low`) only when an effect cannot be made tier independent.
import * as T from 'three';
import {compileReady} from './compile-ready.js';
import {RenderGovernor, renderLadder, TOUCH_GOVERNOR, type RenderLevel} from './render-governor.js';
import type {RenderQuality, RenderTier} from './render-quality.js';
import {VIEW_DEPTH_GLSL, depthRange} from './scene-depth.js';

export type ToneMapping = 'filmic' | 'aces' | 'agx' | 'neutral';
const TONE_MAPPINGS: Record<ToneMapping, T.ToneMapping> = {
  filmic: T.CustomToneMapping,
  aces: T.ACESFilmicToneMapping,
  agx: T.AgXToneMapping,
  neutral: T.NeutralToneMapping
};
/**
 * The game's look on the HDR tiers, as three.js's CustomToneMapping (so `?tone=filmic` can also put it
 * on the forward path of `low`, which otherwise keeps ACES for speed): the AgX curve, whose long shoulder and channel mixing keep colour in a
 * bright sky, a plume or a white hull where ACES clips them to white, graded in the curve's own log space
 * with FILMIC_CONTRAST and FILMIC_SATURATION (plain AgX is flat). Gain and contrast were fitted so that
 * blacks, mid-grey and everything up to a scene value of 0.3 land where the ACES curve used before had
 * them (lights and exposures kept their meaning; the workshop looks as it did), while a sunlit white
 * (1.2-3) comes out 5-8 display steps lower and keeps its shading. Call once before any material is
 * compiled (gameToneMapping does).
 */
export const FILMIC_GAIN = 3.8,
  FILMIC_CONTRAST = 2.2,
  /**
   * The contrast at the foot of the curve. With the full one a scene value of 0.01, dark paint in the shade, came out as
   * 3 of 255 and all form in it was lost; so it is 14. Black stays black, and from 0.03 up nothing changes. The sky and
   * space are left out (toeShare): lifted, the air's last trace made the black over the limb blue.
   */
  FILMIC_TOE = 1.45,
  FILMIC_SATURATION = 1.0;
let filmicInstalled = false;
export function installFilmicToneMapping(): void {
  if (filmicInstalled) return;
  filmicInstalled = true;
  const stock = 'vec3 CustomToneMapping( vec3 color ) { return color; }',
    chunk = T.ShaderChunk.tonemapping_pars_fragment;
  // A three.js without this line keeps its identity mapping: createRenderer then stays on ACES.
  if (!chunk.includes(stock) || !chunk.includes('agxDefaultContrastApprox')) {
    filmicInstalled = false;
    return;
  }
  T.ShaderChunk.tonemapping_pars_fragment = chunk.replace(
    stock,
    `// How much of the lifted foot a pixel gets: 1, but for the sky (skyFragmentGLSL leaves alpha 0 for the last pass).
#define TOE_SHARE
float toeShare = 1.0;
vec3 CustomToneMapping( vec3 color ) {
	const mat3 inset = mat3(
		vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
		vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
		vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 ) );
	const mat3 outset = mat3(
		vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ),
		vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ),
		vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 ) );
	color *= toneMappingExposure * ${FILMIC_GAIN.toFixed(3)};
	color = inset * ( LINEAR_SRGB_TO_LINEAR_REC2020 * color );
	color = clamp( ( log2( max( color, 1e-10 ) ) + 12.47393 ) / 16.5, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	float shade = max( dot( color, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.12 );
	// (By brightness, not by channel: a channel by itself, lifted, would turn dark red and navy grey.)
	color = pow( color, vec3( ${FILMIC_CONTRAST.toFixed(3)} ) ) * pow( shade, toeShare * ${(FILMIC_TOE - FILMIC_CONTRAST).toFixed(3)} * ( 1.0 - smoothstep( 0.05, 0.5, shade ) ) );
	float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
	color = luma + ${FILMIC_SATURATION.toFixed(3)} * ( color - luma );
	color = outset * max( color, 0.0 );
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	return clamp( LINEAR_REC2020_TO_LINEAR_SRGB * color, 0.0, 1.0 );
}`
  );
}
/**
 * The tone mapping a game renderer starts with (the main view and the space centre): `filmic` on the HDR
 * tiers, ACES on `low` (the forward path pays for the curve in every layer of every material, and filmic
 * measured 0.3-0.4 ms slower on the pad), or what `?tone=filmic|aces|agx|neutral` in the URL asks for (to
 * compare looks). Installs the filmic curve.
 */
export function gameToneMapping(search = '', tier: RenderTier = 'high'): T.ToneMapping {
  installFilmicToneMapping();
  const asked = new URLSearchParams(search).get('tone') ?? '';
  if (asked === 'aces' || asked === 'agx' || asked === 'neutral') return TONE_MAPPINGS[asked];
  if (!filmicInstalled || (tier === 'low' && asked !== 'filmic')) return T.ACESFilmicToneMapping;
  return T.CustomToneMapping;
}
/** Default bloom threshold and soft knee (on the brightest channel); see the convention above. */
export const BLOOM_THRESHOLD = 2.5;
export const BLOOM_KNEE = 1;

let support: 'msaa' | 'plain' | 'none' | null = null,
  clipControl = false,
  reported = false;
/**
 * What this browser's WebGL can do for the HDR path, probed once on a throwaway 1×1 context (before the
 * real renderer is created, because the canvas's antialias depends on the answer): a half-float colour
 * target with multisampling, without, or not at all.
 */
export function hdrSupport(): 'msaa' | 'plain' | 'none' {
  if (support) return support;
  support = 'none';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const gl = canvas.getContext('webgl2', {antialias: false, depth: false, alpha: false});
    if (!gl) return support;
    clipControl = !!gl.getExtension('EXT_clip_control');
    if (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')) {
      const complete = () => gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      const texture = gl.createTexture(),
        plain = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 4, 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, plain);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (complete()) {
        support = 'plain';
        const colour = gl.createRenderbuffer(),
          depth = gl.createRenderbuffer(),
          multisampled = gl.createFramebuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, colour);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 2, gl.RGBA16F, 4, 4);
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 2, gl.DEPTH_COMPONENT24, 4, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, multisampled);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colour);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        if (complete() && gl.getError() === gl.NO_ERROR) support = 'msaa';
      }
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    support = 'none';
  }
  return support;
}
/**
 * True when the main renderer of `tier` should use the reversed float depth buffer (see scene-depth.ts):
 * an HDR tier on a browser with EXT_clip_control. `?depth=log` in the URL keeps the logarithmic buffer.
 */
export function reversedDepthFor(tier: RenderTier, search = ''): boolean {
  return (
    tier !== 'low' &&
    hdrSupport() !== 'none' &&
    clipControl &&
    new URLSearchParams(search).get('depth') !== 'log'
  );
}
/** The tier that can actually run here: `low` when the HDR path is unavailable (one console.info). */
export function supportedTier(tier: RenderTier): RenderTier {
  if (tier === 'low' || hdrSupport() !== 'none') return tier;
  if (!reported) console.info('HDR rendering is not available on this device; using the low render tier.');
  reported = true;
  return 'low';
}

type TextureUniform = {value: T.Texture | null};
type NumberUniform = {value: number};
type TexelUniform = {value: T.Vector2};
const VERTEX = 'varying vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}';
const TAP =
  'uniform sampler2D tSource;uniform vec2 texel;varying vec2 vUv;\n#define S(x,y) texture2D(tSource,vUv+texel*vec2(x,y)).rgb\n';
// 13-tap downsample (five overlapping 2×2 boxes): stable under motion, no pulsing of small sources.
const TAPS13 =
  'vec3 a=S(-2.,2.),b=S(0.,2.),c=S(2.,2.),d=S(-2.,0.),e=S(0.,0.),f=S(2.,0.),g=S(-2.,-2.),h=S(0.,-2.),i=S(2.,-2.),j=S(-1.,1.),k=S(1.,1.),l=S(-1.,-1.),m=S(1.,-1.);';
// First downsample: each box is weighted by 1/(1+max) (Karis) so one very bright texel does not flicker,
// then the soft threshold keeps only what is brighter than threshold-knee.
// What a material got wrong stays its own pixel. What is no number (asked before anything is done with it: the least
// of it and a limit may be the limit) or infinite is a fault, and does not glow; and light below zero, whose weight has no meaning (one pixel of it was a white ball over half a
// craft), counts as none.
const PREFILTER =
  TAP +
  `uniform float threshold,knee,limit;
vec4 box(vec3 p,vec3 q,vec3 r,vec3 s,float w){vec3 v=(p+q+r+s)*.25;if(any(isnan(v))||any(isinf(v)))v=vec3(0.);v=clamp(v,0.,limit);w/=1.+max(v.r,max(v.g,v.b));return vec4(v*w,w);}
void main(){${TAPS13}
vec4 t=box(j,k,l,m,.5)+box(a,b,d,e,.125)+box(b,c,e,f,.125)+box(d,e,g,h,.125)+box(e,f,h,i,.125);
vec3 v=max(t.rgb/max(t.a,1e-5),0.);float br=max(v.r,max(v.g,v.b));
float soft=clamp(br-threshold+knee,0.,2.*knee);soft=soft*soft/(4.*knee+1e-5);
gl_FragColor=vec4(v*max(soft,br-threshold)/max(br,1e-5),1.);}`;
const DOWN =
  TAP +
  `void main(){${TAPS13}
gl_FragColor=vec4(e*.125+(a+c+g+i)*.03125+(b+d+f+h)*.0625+(j+k+l+m)*.125,1.);}`;
// 3×3 tent upsample, added onto the next larger mip.
const UP =
  TAP +
  `uniform float radius;
void main(){float r=radius;
gl_FragColor=vec4((S(-r,r)+S(r,r)+S(-r,-r)+S(r,-r)+2.*(S(0.,r)+S(0.,-r)+S(r,0.)+S(-r,0.))+4.*S(0.,0.))*.0625,1.);}`;
// Tone mapping and the output colour space come from three.js (renderer.toneMapping, drawing to the
// canvas); the dither is added after them, in display space.
const COMPOSITE = `uniform sampler2D tScene,tBloom;
#ifdef AO
uniform sampler2D tAo,tDepth;uniform vec2 aoSize,aoBright;
${VIEW_DEPTH_GLSL}
#endif
uniform vec2 texel;uniform float bloom,vignette,grain,seed,sharpen,aberration;varying vec2 vUv;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
// A broken pixel is filled from its neighbours.
bool broken(vec3 c){return any(isnan(c))||any(isinf(c));}
vec3 whole(vec3 c){if(!broken(c))return c;c=vec3(0.);float n=0.;
for(int i=0;i<4;i++){vec2 o=i<2?vec2(float(i*2-1),0.):vec2(0.,float(i*2-5));vec3 q=texture2D(tScene,vUv+o*texel).rgb;if(!broken(q)){c+=min(q,vec3(64.));n+=1.;}}
return c/max(n,1.);}
void main(){vec4 seen=texture2D(tScene,vUv);vec3 c=whole(seen.rgb);
#ifdef ABERRATION
vec2 o=(vUv-.5)*aberration;c.r=texture2D(tScene,vUv-o).r;c.b=texture2D(tScene,vUv+o).b;
#endif
#ifdef SHARPEN
vec3 n=texture2D(tScene,vUv+vec2(0.,texel.y)).rgb,s=texture2D(tScene,vUv-vec2(0.,texel.y)).rgb,w=texture2D(tScene,vUv-vec2(texel.x,0.)).rgb,x=texture2D(tScene,vUv+vec2(texel.x,0.)).rgb;
c=clamp(c+(c-(n+s+w+x)*.25)*sharpen,min(c,min(min(n,s),min(w,x))),max(c,max(max(n,s),max(w,x))));
#endif
#ifdef AO
float dz=texture2D(tDepth,vUv).x;
if(!depthEmpty(dz)){float zc=viewDepth(dz);vec2 hp=vUv*aoSize-.5,f=fract(hp),b=(floor(hp)+.5)/aoSize,st=1./aoSize;
vec2 a0=texture2D(tAo,b).xy,a1=texture2D(tAo,b+vec2(st.x,0.)).xy,a2=texture2D(tAo,b+vec2(0.,st.y)).xy,a3=texture2D(tAo,b+st).xy;
vec4 w=vec4((1.-f.x)*(1.-f.y),f.x*(1.-f.y),(1.-f.x)*f.y,f.x*f.y)/(1e-3+abs(vec4(a0.y,a1.y,a2.y,a3.y)-zc)/(.01*zc+.005))+1e-5;
float ao=dot(w,vec4(a0.x,a1.x,a2.x,a3.x))/(w.x+w.y+w.z+w.w);
#ifdef AO_DEBUG
c=vec3(ao);
#else
// (Lane C: between bright walls light goes to and fro: a corner of white paint is half as dark as one of black. After
// Jimenez 2016; how bright a surface is stands in for its paint.)
float lit=max(c.r,max(c.g,c.b)),paint=.85*lit/(lit+.25);
ao=max(ao,((ao*(2.0404*paint-.3324)+(.6417-4.7951*paint))*ao+(2.7552*paint+.6903))*ao);
c*=mix(ao,1.,smoothstep(aoBright.x,aoBright.y,lit));
#endif
}
#ifdef AO_DEBUG
else c=vec3(1.);
#endif
#endif
#ifdef BLOOM
c+=texture2D(tBloom,vUv).rgb*bloom;
#endif
c*=mix(1.-vignette,1.,smoothstep(.85,.3,length(vUv-.5)));
gl_FragColor=vec4(max(c,0.),1.);
#ifdef TOE_SHARE
toeShare=clamp(seen.a,0.,1.);
#endif
#include <tonemapping_fragment>
#include <colorspace_fragment>
vec2 p=gl_FragCoord.xy+seed*vec2(37.,17.);
gl_FragColor=vec4(gl_FragColor.rgb+(hash(p)+hash(p+71.3)-1.)*grain/255.,1.);}`;

// Ambient occlusion at half resolution (scalable obscurance: a spiral of depth taps in a disc whose radius
// is given in metres, normals from depth). Output: x = visibility, y = view depth for the bilateral passes.
//  - Every position is rebuilt at the centre of the depth texel that was actually read: on a floor seen at
//    a grazing angle half a texel is centimetres of depth, which used to read as occlusion everywhere (a
//    grey, grainy veil over flat walls).
//  - A tap counts only when it stands more than aoAngle (the sine, ~8 degrees) above the surface's own
//    plane: flat and gently curved faces stay clean, creases and contacts keep their occlusion.
//  - The spiral is turned by a pattern that repeats every 4x4 pixels, and the blur below averages exactly
//    one such period: the pattern cancels instead of being smeared into blotches.
//  - Contact shadow: from every pixel that faces the key light a short ray (contactReach metres, eight
//    steps) is walked toward that light through the depth buffer; where it passes behind something
//    nearby the pixel is darkened like an occluded one. It closes the gap the shadow map's bias leaves
//    where a wheel, a nozzle or a wall meets the ground. light.w is its strength (0: no ray is walked).
const AO = `uniform sampler2D tDepth;uniform vec2 texel,proj,middle,fade;uniform float radius,radiusRef,intensity,angle,reach;uniform vec4 light;varying vec2 vUv;
${VIEW_DEPTH_GLSL}
const int AO_ORDER[16]=int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);
vec2 snap(vec2 uv){return (floor(uv/texel)+.5)*texel;}
vec3 pos(vec2 uv,float z){return vec3((uv*2.-1.+middle)/proj*z,-z);}
float zAt(vec2 uv){return viewDepth(texture2D(tDepth,uv).x);}
void main(){vec2 uv0=snap(vUv);float d=texture2D(tDepth,uv0).x,z=viewDepth(d);gl_FragColor=vec4(1.,z,0.,1.);
float keep=1.-smoothstep(fade.x,fade.y,z);if(depthEmpty(d)||keep<=0.)return;
vec3 P=pos(uv0,z);vec2 ex=vec2(texel.x,0.),ey=vec2(0.,texel.y);
float zl=zAt(uv0-ex),zr=zAt(uv0+ex),zd=zAt(uv0-ey),zu=zAt(uv0+ey);
vec3 dx=abs(zr-z)<abs(z-zl)?pos(uv0+ex,zr)-P:P-pos(uv0-ex,zl),dy=abs(zu-z)<abs(z-zd)?pos(uv0+ey,zu)-P:P-pos(uv0-ey,zd);
vec3 n=normalize(cross(dx,dy));
float R=radius*max(1.,z/radiusRef);R*=min(1.,.1*z/(R*.5*proj.y));
vec2 span=R*.5*proj/z;float R2=R*R,sum=0.,bias=.012*R+z*texel.y/proj.y;
ivec2 cell=ivec2(gl_FragCoord.xy)&3;
float phi=6.2831853*(float(AO_ORDER[cell.x+cell.y*4])+.5)/16.;
for(int i=0;i<AO_SAMPLES;i++){float a=(float(i)+.5)/float(AO_SAMPLES),t=a*43.98+phi;
vec2 uv=snap(vUv+a*span*vec2(cos(t),sin(t)));vec3 v=pos(uv,zAt(uv))-P;float vv=dot(v,v),f=max(R2-vv,0.);
sum+=f*f*f*max((dot(v,n)-bias-angle*sqrt(vv))/(vv+1e-3*R2),0.);}
float ao=max(.3,1.-intensity*5.*sum/(R2*R2*R2*float(AO_SAMPLES)));
gl_FragColor.x=mix(1.,ao,keep*smoothstep(1.,2.5,span.y/texel.y*.5));
float facing=dot(n,light.xyz);
if(light.w>0.&&facing>.05){float len=reach*max(1.,z/radiusRef),pixel=2.*z*texel.y/proj.y,hit=0.;
vec3 O=P+n*pixel;float first=(float(AO_ORDER[cell.y+cell.x*4])+.5)/16.;
for(int i=0;i<8;i++){float t=(float(i)+first)/8.;vec3 Q=O+light.xyz*(pixel+t*len);
vec2 uv=snap((Q.xy/-Q.z*proj-middle)*.5+.5);float behind=-Q.z-zAt(uv);
if(behind>.5*pixel&&behind<.5*len+pixel)hit=max(hit,1.-t*t);}
gl_FragColor.x*=1.-light.w*hit*keep*smoothstep(.05,.3,facing)*smoothstep(4.,12.,len/pixel);}}`;
// Separable blur of the AO buffer over one 4-pixel period of the rotation pattern (weights 1/2,1,1,1,1/2).
// A neighbour counts by how far its depth is from the PLANE through the centre pixel (slope from the
// nearer-matching side), so a wall seen at an angle is smoothed along itself while edges stay sharp.
const AO_BLUR = `uniform sampler2D tSource;uniform vec2 step;varying vec2 vUv;
void main(){vec2 c=texture2D(tSource,vUv).xy,l=texture2D(tSource,vUv-step).xy,r=texture2D(tSource,vUv+step).xy;
float gl=c.y-l.y,gr=r.y-c.y,g=abs(gl)<abs(gr)?gl:gr,k=1./(.004*c.y+.002+.5*abs(g));
float wl=max(0.,1.-abs(l.y-c.y+g)*k),wr=max(0.,1.-abs(r.y-c.y-g)*k);
vec2 l2=texture2D(tSource,vUv-2.*step).xy,r2=texture2D(tSource,vUv+2.*step).xy;
float wl2=.5*max(0.,1.-abs(l2.y-c.y+2.*g)*k),wr2=.5*max(0.,1.-abs(r2.y-c.y-2.*g)*k);
gl_FragColor=vec4((c.x+l.x*wl+r.x*wr+l2.x*wl2+r2.x*wr2)/(1.+wl+wr+wl2+wr2),c.y,0.,1.);}`;

const pass = (fragmentShader: string, uniforms: Record<string, T.IUniform>, additive = false) =>
  new T.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: additive ? T.CustomBlending : T.NoBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor
  });

export class RenderPipeline {
  readonly renderer: T.WebGLRenderer;
  /** The quality in effect: its tier becomes `low` if the HDR path had to be given up. */
  quality: RenderQuality;
  /** Bloom added to the picture, as a multiple of the (level-averaged) bloom chain. 0 skips the chain. */
  bloomStrength = 0.7;
  /** Brightest-channel value above which a pixel blooms fully; bloom fades in from threshold − knee. */
  bloomThreshold = BLOOM_THRESHOLD;
  bloomKnee = BLOOM_KNEE;
  /**
   * Brightest scene value that feeds the bloom. The glow of a source grows with its energy, so a mirror
   * highlight of a few hundred on a thin metal edge blooms into a thick white outline; limited to a little
   * above what lamps and plumes write (4-16), such an edge glows no more than a lamp does.
   */
  bloomLimit = 64;
  /** Reach of the bloom blur, in texels of each mip. */
  bloomRadius = 1;
  /** Strength of the ambient occlusion (0 skips its passes). Only where quality.ao is on. */
  aoIntensity = 5.5;
  /** Reach of the occlusion in metres, near the camera; it grows in proportion to distance beyond aoRadiusRef. */
  aoRadius = 1.2;
  /**
   * Contact shadow of the key light, where quality.ao is on: how dark (0 none, to 1), the unit vector
   * toward that light in world space, and how far the ray is walked, metres (it grows with distance like
   * aoRadius). In flight flight-lighting.ts sets them every frame.
   */
  contactShadow = 0;
  readonly contactLight = new T.Vector3(0, 1, 0);
  contactReach = 0.5;
  /** Sine of the angle above a surface's own plane below which a depth tap does not occlude it. */
  aoAngle = 0.14;
  /** View distance, metres, up to which aoRadius is used as given. */
  aoRadiusRef = 14;
  /** View distance, metres, where the occlusion has faded out (it starts to fade at half of it). */
  aoDistance = 500;
  /** Scene brightness (brightest channel) from which occlusion fades, and where it is gone: emissive and additive effects drawn over occluded ground are not darkened. */
  aoBright: [number, number] = [4, 8];
  /** Shows the occlusion buffer instead of the picture. */
  aoDebug = false;
  /** Darkening toward the corners, 0 (none) to 1. */
  vignette = 0.18;
  /** Dither/film grain in display steps (1 = ±1/255, triangular); kills banding in sky gradients. */
  grain = 1.25;
  /** Contrast-limited sharpening of the scene, 0 = off (the pass is compiled out). */
  sharpen = 0;
  /** Radial red/blue offset as a fraction of the distance from the centre, 0 = off (compiled out). */
  chromaticAberration = 0;
  /** False stops the frame-time governor (the resolution scale stays where it is). */
  adaptive = true;
  governor: RenderGovernor;
  private ladder: RenderLevel[];
  private active: boolean;
  private samples: number;
  private scene: T.WebGLRenderTarget | null = null;
  private readonly mips: T.WebGLRenderTarget[] = [];
  private readonly aoTargets: T.WebGLRenderTarget[] = [];
  /** False once a scene target with a depth texture turned out incomplete: AO is then off for good. */
  private depthUsable = true;
  /** True while the scene target's depth is resolved into its texture each frame (AO in effect). */
  private depthResolved = false;
  /** The scene target was made or resized for the coming picture. */
  private fresh = false;
  private readonly nothing = new T.Scene();
  /** The renderer writes reversed float depth (scene-depth.ts): the target then needs a float depth. */
  private readonly reversed: boolean;
  private checked = false;
  private frameCount = 0;
  private readonly size = new T.Vector2();
  private readonly direction = new T.Vector3();
  private readonly lastBuffer = new T.Vector2();
  private readonly camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly triangle: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  private readonly prefilter: {
    tSource: TextureUniform;
    texel: TexelUniform;
    threshold: NumberUniform;
    knee: NumberUniform;
    limit: NumberUniform;
  };
  private readonly down: {tSource: TextureUniform; texel: TexelUniform};
  private readonly up: {tSource: TextureUniform; texel: TexelUniform; radius: NumberUniform};
  private readonly composite: {
    tScene: TextureUniform;
    tBloom: TextureUniform;
    texel: TexelUniform;
    bloom: NumberUniform;
    vignette: NumberUniform;
    grain: NumberUniform;
    seed: NumberUniform;
    sharpen: NumberUniform;
    aberration: NumberUniform;
    tAo: TextureUniform;
    tDepth: TextureUniform;
    aoSize: TexelUniform;
    aoBright: TexelUniform;
    depthRange: {value: T.Vector3};
  };
  private readonly ao: {
    tDepth: TextureUniform;
    texel: TexelUniform;
    proj: TexelUniform;
    /** Where the line of sight meets the picture (0, 0 in the middle): a shifted view, as in the workshop. */
    middle: TexelUniform;
    fade: TexelUniform;
    radius: NumberUniform;
    radiusRef: NumberUniform;
    intensity: NumberUniform;
    angle: NumberUniform;
    reach: NumberUniform;
    light: {value: T.Vector4};
    depthRange: {value: T.Vector3};
  };
  private readonly aoBlur: {tSource: TextureUniform; step: TexelUniform};
  private readonly materials: {
    prefilter: T.ShaderMaterial;
    down: T.ShaderMaterial;
    up: T.ShaderMaterial;
    composite: T.ShaderMaterial;
    ao: T.ShaderMaterial;
    aoBlur: T.ShaderMaterial;
  };
  /** `skin`: the craft is drawn here, and its skin may be made plainer when frames stay long. */
  constructor(renderer: T.WebGLRenderer, quality: RenderQuality, skin = false) {
    this.renderer = renderer;
    this.quality = quality;
    this.reversed = renderer.capabilities.reversedDepthBuffer;
    this.samples = hdrSupport() === 'msaa' ? quality.msaaSamples : 0;
    if (quality.hdr && this.samples !== quality.msaaSamples)
      this.quality = {...quality, msaaSamples: this.samples};
    this.ladder = renderLadder(
      quality.bloom ? quality.bloomLevels : 0,
      quality.minRenderScale,
      quality.ao && quality.aoSamples > 0,
      skin && quality.tier === 'medium'
    );
    this.governor = new RenderGovernor(this.ladder.length, quality.touch ? TOUCH_GOVERNOR : {});
    const texel = () => ({value: new T.Vector2(1, 1)});
    this.prefilter = {
      tSource: {value: null},
      texel: texel(),
      threshold: {value: BLOOM_THRESHOLD},
      knee: {value: BLOOM_KNEE},
      limit: {value: 64}
    };
    this.down = {tSource: {value: null}, texel: texel()};
    this.up = {tSource: {value: null}, texel: texel(), radius: {value: 1}};
    this.composite = {
      tScene: {value: null},
      tBloom: {value: null},
      texel: texel(),
      bloom: {value: 0},
      vignette: {value: 0},
      grain: {value: 0},
      seed: {value: 0},
      sharpen: {value: 0},
      aberration: {value: 0},
      tAo: {value: null},
      tDepth: {value: null},
      aoSize: texel(),
      aoBright: texel(),
      depthRange: {value: new T.Vector3()}
    };
    this.ao = {
      tDepth: {value: null},
      texel: texel(),
      proj: texel(),
      middle: texel(),
      fade: texel(),
      radius: {value: 1},
      radiusRef: {value: 1},
      intensity: {value: 1},
      angle: {value: 0.14},
      reach: {value: 0.5},
      light: {value: new T.Vector4()},
      depthRange: this.composite.depthRange
    };
    this.aoBlur = {tSource: {value: null}, step: texel()};
    this.materials = {
      prefilter: pass(PREFILTER, this.prefilter),
      down: pass(DOWN, this.down),
      up: pass(UP, this.up, true),
      composite: pass(COMPOSITE, this.composite),
      ao: pass(AO, this.ao),
      aoBlur: pass(AO_BLUR, this.aoBlur)
    };
    this.materials.ao.defines = {AO_SAMPLES: String(Math.max(1, quality.aoSamples))};
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.triangle = new T.Mesh(geometry, this.materials.composite);
    this.triangle.frustumCulled = false;
    this.active = quality.hdr && hdrSupport() !== 'none' && renderer.capabilities.isWebGL2;
    if (quality.hdr && !this.active) this.giveUp('no float render targets');
    // A restored context has new framebuffers: check their completeness again.
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.checked = false;
      this.settle();
    });
  }
  /** True while the scene goes through the HDR chain; false on `low` and after a fallback. */
  get hdr(): boolean {
    return this.active;
  }
  /** Resolved depth of the scene target, or null without AO (see the convention at the top). */
  get sceneDepth(): T.DepthTexture | null {
    return this.active && this.depthResolved ? (this.scene?.depthTexture ?? null) : null;
  }
  /** True when sceneDepth may be sampled while the scene itself is drawn (it is then last frame's). */
  get sceneDepthReadableInScene(): boolean {
    return !!this.sceneDepth && this.samples > 0;
  }
  /** Linear scale relative to the initial 3D resolution. Direct rendering scales the canvas itself. */
  get renderScale(): number {
    return this.ladder[this.governor.level].scale;
  }
  /** For a fresh measurement, including the original pixel ratio on the direct path. */
  restart(now: number): void {
    this.governor.restart(now);
    if (!this.active) this.renderer.setPixelRatio(this.quality.pixelRatio);
  }
  /** At the deeper touch steps, cut work that does not shrink with the scene target. */
  get lightEffects(): boolean {
    return this.quality.touch && this.renderScale <= 0.72;
  }
  get shadowMapSize(): number {
    return this.quality.shadowMapSize * (this.quality.touch && this.renderScale <= 0.6 ? 0.5 : 1);
  }
  /** Whether frames have stayed so long that the craft's skin should be drawn plainly (skin-economy.ts). */
  get wantsPlainSkin(): boolean {
    return this.active && !!this.ladder[this.governor.level].plainSkin;
  }
  get exposure(): number {
    return this.renderer.toneMappingExposure;
  }
  /** Exposure of the tone mapper, on every tier (it is the renderer's own toneMappingExposure). */
  setExposure(exposure: number): void {
    this.renderer.toneMappingExposure = exposure;
  }
  /** Tone-mapping curve, on every tier (it is the renderer's own toneMapping). */
  setToneMapping(mapping: ToneMapping): void {
    this.renderer.toneMapping = TONE_MAPPINGS[mapping];
  }
  /** Tell the governor that the next seconds are not representative (scene change, load, resize). */
  settle(now = performance.now()): void {
    if (this.quality.touch) this.governor.newScene(now);
    else this.governor.settle(now);
  }
  /**
   * Compiles the programs `scene` needs on this pipeline's path without drawing, in the background where
   * the browser can (KHR_parallel_shader_compile): resolve, then render. Without it a scene seen for the
   * first time blocks its first frames for as long as its shaders take to link. Not used by the frame loop
   * yet: the extension is missing on the machine this was developed on, so the gain could not be measured.
   * With `within`, `scene` is any object outside the scene graph, compiled for the lights, fog and
   * environment of the scene `within` (objects that will be added to it later).
   */
  compileAsync(scene: T.Object3D, camera: T.Camera, within?: T.Scene): Promise<void> {
    const {renderer} = this;
    let target: T.WebGLRenderTarget | null = null;
    try {
      // Programs depend on where they draw (tone mapping and colour space are the composite's here).
      target = this.active ? this.prepare(performance.now()) : null;
      renderer.setRenderTarget(target);
      const compiled = compileReady(renderer, scene, camera, within);
      renderer.setRenderTarget(null);
      return compiled;
    } catch {
      renderer.setRenderTarget(null);
      return Promise.resolve();
    }
  }
  /**
   * Makes the programs of the passes after the scene as the next picture will need them: that picture linked them itself and stood
   * still for each.
   */
  passesAhead(): Promise<unknown> {
    const {renderer, materials, triangle} = this;
    if (!this.active) return Promise.resolve();
    const {bloomLevels, ao} = this.ladder[this.governor.level],
      blooms = bloomLevels > 0 && this.bloomStrength > 0,
      occludes = ao && this.aoIntensity > 0 && this.depthUsable && this.quality.ao;
    try {
      const target = this.prepare(performance.now()),
        make = (material: T.ShaderMaterial, to: T.WebGLRenderTarget | null) => {
          renderer.setRenderTarget(to);
          return compileReady(renderer, new T.Mesh(triangle.geometry, material), this.camera);
        };
      this.defineComposite(blooms, occludes);
      return Promise.all([
        ...(blooms ? [materials.prefilter, materials.down, materials.up] : []).map(m => make(m, target)),
        ...(occludes ? [materials.ao, materials.aoBlur] : []).map(m => make(m, target)),
        make(materials.composite, null)
      ]);
    } catch {
      return Promise.resolve();
    } finally {
      renderer.setRenderTarget(null);
    }
  }
  /** Draws one frame of `scene` to the canvas. Target sizes follow the drawing buffer by themselves. */
  render(scene: T.Scene, camera: T.Camera, now = performance.now()): void {
    const {renderer} = this;
    if (renderer.getContext().isContextLost()) return;
    if (!this.active) {
      if (this.adaptive && this.governor.steps > 1 && this.governor.frame(now))
        renderer.setPixelRatio(this.quality.pixelRatio * this.renderScale);
      renderer.render(scene, camera);
      return;
    }
    const autoClear = renderer.autoClear;
    try {
      if (this.adaptive) this.governor.frame(now);
      const target = this.prepare(now);
      if (target) {
        renderer.setRenderTarget(target);
        // A target made or resized just now has no depth of a last frame yet: what is soft against that depth (all
        // smoke and fire) would be gone for one picture. A look at nothing fills it with the far distance.
        if (this.fresh && this.sceneDepthReadableInScene) renderer.render(this.nothing, camera);
        this.fresh = false;
        renderer.render(scene, camera);
        // The fullscreen passes add to the scene's draw-call counts instead of replacing them.
        renderer.autoClear = renderer.info.autoReset = false;
        this.post(target, camera);
      }
    } catch (error) {
      this.giveUp(error instanceof Error ? error.message : String(error));
    }
    renderer.autoClear = autoClear;
    renderer.info.autoReset = true;
    renderer.setRenderTarget(null);
    if (!this.active) renderer.render(scene, camera);
  }
  dispose(): void {
    this.scene?.dispose();
    for (const target of [...this.mips, ...this.aoTargets]) target.dispose();
    this.mips.length = this.aoTargets.length = 0;
    this.scene = null;
    for (const material of Object.values(this.materials)) material.dispose();
    this.triangle.geometry.dispose();
  }
  private giveUp(reason: string): void {
    console.info(`HDR rendering turned off (${reason}); using the low render tier.`);
    this.active = false;
    this.quality = {
      ...this.quality,
      tier: 'low',
      hdr: false,
      bloom: false,
      bloomLevels: 0,
      msaaSamples: 0,
      ao: false,
      aoSamples: 0,
      minRenderScale: this.quality.touch ? 0.5 : 1
    };
    this.ladder = renderLadder(0, this.quality.minRenderScale);
    this.governor = new RenderGovernor(this.ladder.length, this.quality.touch ? TOUCH_GOVERNOR : {});
    this.scene?.dispose();
    for (const target of [...this.mips, ...this.aoTargets]) target.dispose();
    this.mips.length = this.aoTargets.length = 0;
    this.scene = null;
  }
  /** Scene target of the right size, verified complete; null (after giving up) when none can be made. */
  private prepare(now: number): T.WebGLRenderTarget | null {
    const {renderer} = this,
      level = this.ladder[this.governor.level],
      buffer = renderer.getDrawingBufferSize(this.size),
      width = Math.max(1, Math.round(buffer.x * level.scale)),
      height = Math.max(1, Math.round(buffer.y * level.scale));
    // A resized canvas makes the coming frames unrepresentative for the governor.
    if (!this.lastBuffer.equals(buffer)) {
      this.lastBuffer.copy(buffer);
      this.governor.settle(now);
    }
    for (;;) {
      const depth = this.quality.ao && this.depthUsable,
        // Reversed depth needs 32-bit float storage, which three.js picks from the depth texture's type.
        texture = depth || this.reversed;
      if (
        !this.scene ||
        this.scene.samples !== this.samples ||
        !!this.scene.depthTexture !== texture ||
        this.depthResolved !== depth
      ) {
        this.scene?.depthTexture?.dispose();
        this.scene?.dispose();
        // With AO the depth is resolved into a texture the post passes read; without, it is not resolved.
        this.scene = new T.WebGLRenderTarget(width, height, {
          type: T.HalfFloatType,
          samples: this.samples,
          depthBuffer: true,
          stencilBuffer: false,
          generateMipmaps: false,
          resolveDepthBuffer: depth,
          depthTexture: texture
            ? new T.DepthTexture(width, height, this.reversed ? T.FloatType : T.UnsignedIntType)
            : null
        });
        this.depthResolved = depth;
        this.fresh = true;
        this.checked = false;
      }
      if (this.scene.width !== width || this.scene.height !== height) {
        this.scene.setSize(width, height);
        this.fresh = true;
        this.checked = false;
      }
      if (this.checked) return this.scene;
      renderer.setRenderTarget(this.scene);
      const gl = renderer.getContext();
      this.checked = true;
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        return this.scene;
      }
      if (gl.isContextLost()) {
        this.checked = false;
        return null;
      }
      // A target that fails with a depth texture costs only the occlusion.
      if (depth) {
        this.depthUsable = false;
        this.quality = {...this.quality, ao: false, aoSamples: 0};
        continue;
      }
      if (this.samples === 0) {
        this.giveUp('incomplete framebuffer');
        return null;
      }
      this.samples = 0;
      this.quality = {...this.quality, msaaSamples: 0};
    }
  }
  /** Bloom chain and composite from `scene` (already rendered and resolved) to the canvas. */
  private post(scene: T.WebGLRenderTarget, camera: T.Camera): void {
    const {renderer, triangle, materials, mips} = this,
      wanted = this.bloomStrength > 0 ? this.ladder[this.governor.level].bloomLevels : 0;
    let levels = 0;
    for (let w = scene.width >> 1, h = scene.height >> 1; levels < wanted && w >= 2 && h >= 2; levels++) {
      let mip = mips[levels];
      if (!mip)
        mips[levels] = mip = new T.WebGLRenderTarget(w, h, {
          type: T.HalfFloatType,
          depthBuffer: false,
          generateMipmaps: false
        });
      else if (mip.width !== w || mip.height !== h) mip.setSize(w, h);
      w >>= 1;
      h >>= 1;
    }
    // Levels the governor dropped give their memory back.
    while (mips.length > Math.max(levels, 1)) mips.pop()?.dispose();
    const draw = (material: T.ShaderMaterial, target: T.WebGLRenderTarget | null) => {
      triangle.material = material;
      renderer.setRenderTarget(target);
      renderer.render(triangle, this.camera);
    };
    if (levels > 0) {
      this.prefilter.threshold.value = this.bloomThreshold;
      this.prefilter.knee.value = this.bloomKnee;
      this.prefilter.limit.value = this.bloomLimit;
      this.prefilter.tSource.value = scene.texture;
      this.prefilter.texel.value.set(1 / scene.width, 1 / scene.height);
      draw(materials.prefilter, mips[0]);
      for (let i = 1; i < levels; i++) {
        this.down.tSource.value = mips[i - 1].texture;
        this.down.texel.value.set(1 / mips[i - 1].width, 1 / mips[i - 1].height);
        draw(materials.down, mips[i]);
      }
      this.up.radius.value = this.bloomRadius;
      for (let i = levels - 1; i > 0; i--) {
        this.up.tSource.value = mips[i].texture;
        this.up.texel.value.set(1 / mips[i].width, 1 / mips[i].height);
        draw(materials.up, mips[i - 1]);
      }
    }
    const ao = this.occlusion(scene, camera, draw);
    const u = this.composite,
      material = materials.composite;
    this.defineComposite(levels > 0, !!ao);
    u.tScene.value = scene.texture;
    u.tBloom.value = levels > 0 ? mips[0].texture : null;
    u.texel.value.set(1 / scene.width, 1 / scene.height);
    u.bloom.value = levels > 0 ? this.bloomStrength / levels : 0;
    u.vignette.value = this.vignette;
    u.grain.value = this.grain;
    u.seed.value = this.frameCount = (this.frameCount + 1) % 61;
    u.sharpen.value = this.sharpen;
    u.aberration.value = this.chromaticAberration;
    u.tAo.value = ao ? ao.texture : null;
    u.tDepth.value = ao ? scene.depthTexture : null;
    if (ao) u.aoSize.value.set(ao.width, ao.height);
    u.aoBright.value.set(...this.aoBright);
    draw(material, null);
  }
  private defineComposite(blooms: boolean, occludes: boolean): void {
    const material = this.materials.composite,
      defines: Record<string, string> = {};
    if (blooms) defines.BLOOM = '';
    if (occludes) defines.AO = '';
    if (occludes && this.aoDebug) defines.AO_DEBUG = '';
    if (this.sharpen > 0) defines.SHARPEN = '';
    if (this.chromaticAberration > 0) defines.ABERRATION = '';
    if (Object.keys(defines).join() === Object.keys(material.defines).join()) return;
    material.defines = defines;
    material.needsUpdate = true;
  }
  /** The blurred half-resolution occlusion buffer for this frame, or null when AO is off. */
  private occlusion(
    scene: T.WebGLRenderTarget,
    camera: T.Camera,
    draw: (material: T.ShaderMaterial, target: T.WebGLRenderTarget | null) => void
  ): T.WebGLRenderTarget | null {
    const {aoTargets, materials} = this,
      depth = this.depthResolved ? scene.depthTexture : null;
    if (
      !depth ||
      !this.ladder[this.governor.level].ao ||
      this.aoIntensity <= 0 ||
      !(camera instanceof T.PerspectiveCamera)
    ) {
      for (const target of aoTargets) target.dispose();
      aoTargets.length = 0;
      return null;
    }
    const w = Math.max(1, scene.width >> 1),
      h = Math.max(1, scene.height >> 1);
    for (let i = 0; i < 2; i++) {
      const target = aoTargets[i];
      if (!target)
        aoTargets[i] = new T.WebGLRenderTarget(w, h, {
          type: T.HalfFloatType,
          depthBuffer: false,
          generateMipmaps: false,
          minFilter: T.NearestFilter,
          magFilter: T.NearestFilter
        });
      else if (target.width !== w || target.height !== h) target.setSize(w, h);
    }
    const u = this.ao,
      e = camera.projectionMatrix.elements;
    u.tDepth.value = depth;
    u.depthRange.value.set(
      ...depthRange(
        camera.near,
        camera.far,
        this.reversed ? 'reversed' : this.renderer.capabilities.logarithmicDepthBuffer ? 'log' : 'standard'
      )
    );
    u.texel.value.set(1 / scene.width, 1 / scene.height);
    u.proj.value.set(e[0], e[5]);
    u.middle.value.set(e[8], e[9]);
    u.fade.value.set(this.aoDistance / 2, this.aoDistance);
    u.radius.value = this.aoRadius;
    u.radiusRef.value = this.aoRadiusRef;
    u.intensity.value = this.aoIntensity;
    u.angle.value = this.aoAngle;
    u.reach.value = this.contactReach;
    const towardLight = this.direction.copy(this.contactLight).transformDirection(camera.matrixWorldInverse);
    u.light.value.set(towardLight.x, towardLight.y, towardLight.z, this.contactShadow);
    draw(materials.ao, aoTargets[0]);
    this.aoBlur.tSource.value = aoTargets[0].texture;
    this.aoBlur.step.value.set(1 / w, 0);
    draw(materials.aoBlur, aoTargets[1]);
    this.aoBlur.tSource.value = aoTargets[1].texture;
    this.aoBlur.step.value.set(0, 1 / h);
    draw(materials.aoBlur, aoTargets[0]);
    return aoTargets[0];
  }
}

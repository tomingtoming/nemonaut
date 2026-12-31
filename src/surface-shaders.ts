// GLSL of the planet's surface (land, sea, clouds seen from above), the Moon, the cloud layer and the sky
// dome. Strings only; flight-scenery.ts wires them into materials.
// Conventions shared by all of them:
//  - Inertial axes, positions relative to the camera (the planet is 6e5 m away and the Moon 1.2e7 m:
//    float32 world positions step by centimetres to a metre). `planetRel`/`moonRel` are the body centres
//    from the camera, computed on the CPU in doubles.
//  - Noise comes from the two tileable volumes of sky-noise.ts. Detail finer than ~100 m is looked up at
//    `camDetail + offset from the camera`, the camera's body-fixed position wrapped to DETAIL_PERIOD,
//    which every such octave's tile divides; coarser octaves use the unit direction from the centre.
//  - The volumes are mip-mapped, so an octave fades by itself as it shrinks below a pixel: nothing
//    shimmers and nothing needs a distance test.
import {redAirGLSL, redSkyGLSL} from './red-air.js';
import {iceReliefGLSL} from './ice-ground.js';
import {RELIEF_SLOPE_RANGE} from './ground-texture.js';

/**
 * How far above its spacing a vertex reads the height field, in mip levels: at 0 the texels are as wide
 * as the vertices are apart and what is left still wobbles as they slide; each level halves the finest
 * shape the mesh carries.
 */
const RELIEF_LOD_BIAS = 1;
/**
 * The finest mip level at which the fragment's normal reads the hills' main octave (95 cells per radius
 * on the planet, 75 on the Moon), unless its pixel is coarser still. At the pixel's own level the mountains
 * seen from orbit are a crumpled sheet; much above these they shade as soft swells.
 */
const RELIEF_SHADE_LOD = {planet: 1.5, moon: 1};
/** Period in metres of the wrapped detail coordinates; a multiple of every detail octave's tile. */
export const DETAIL_PERIOD = 3200;
/** Wrap of the wave clock in seconds: every wave drift below moves whole tiles in this time. */
export const WAVE_PERIOD = 1024;

export const noiseGLSL = `
uniform highp sampler3D noiseA,noiseB;
// Three octaves of value noise at u (in cells of the coarsest): x the value 0..1, yzw its gradient per
// cell. The mip level is explicit: a 3D lookup has no anisotropic filter and would pick its level from
// the long axis of a grazing pixel, smearing ground and clouds toward the horizon.
vec4 fbm3(vec3 u,float lod){vec4 t=textureLod(noiseA,u*.125,lod);return vec4(t.x,(t.yzw-.5)*8.);}
// Size of a pixel in the units of x, biased toward its long axis (the short one alone would shimmer).
float footprintOf(vec3 x){
  float a=length(dFdx(x)),b=length(dFdy(x));
  return pow(max(a,b),.55)*pow(max(min(a,b),1e-12),.45);
}
// Noise at k cells per unit of x; lod0 is log2(pixel size in units of x) + 4 (16 texels per cell).
#define NOISE(x,k,offset,lod0) fbm3((x)*(k)+(offset),(lod0)+log2(k))
// The same a mip level coarser (NOISE_SOFT: the planet's ground on medium): at a texel to a pixel the volume is
// far larger than a phone's texture cache. Magnified noise keeps its level, and what it draws its place.
#ifdef NOISE_SOFT
#define NOISE_FINE(x,k,offset,lod0) fbm3((x)*(k)+(offset),(lod0)+log2(k)+clamp((lod0)+log2(k),0.,1.))
#else
#define NOISE_FINE NOISE
#endif
// A volume magnified is trilinear, and a level line of it a chain of creased facets. Easing each texel's
// fraction rounds the creases off; it applies below level 0 only (the levels above are not magnified).
vec3 easeTexel(vec3 u,float size){
  u=u*size+.5;vec3 i=floor(u),f=u-i;
  return (i+f*f*(3.-2.*f)-.5)/size;
}
vec4 fbm3e(vec3 u,float lod){
  vec4 t=textureLod(noiseA,lod<0.?easeTexel(u*.125,128.):u*.125,lod);return vec4(t.x,(t.yzw-.5)*8.);
}
`;

/**
 * The cloud layer: a thin shell at RC whose cover is a function of the direction from the planet's
 * centre in a slowly drifting frame, so the dome (from below), the surface (from above) and the ground
 * shadows all agree. Needs `cloudFrame`, `cloudPhase`, the noise and the atmosphere chunks.
 */
export const cloudGLSL = `
uniform mat3 cloudFrame;uniform float cloudPhase;
// The layer's field before its threshold, in two parts, each with its slope per unit of q in yzw. Weather
// systems first; the finer cloud is carried along their contours (read from a blurred level), which winds
// it into fronts and spirals. s is the carried coordinate the fine part is looked up at.
vec4 cloudCoarse(vec3 q,float lod,out vec3 s){
  vec4 w=NOISE(q,1.9,vec3(.3,cloudPhase,.7),max(lod,-3.1));
  s=q+cross(q,w.yzw)*.009;
  // A field of fair-weather cumulus where the launch site starts out (the layer drifts on from there).
  vec3 f=q-vec3(0.,1.,0.);
  vec4 a=NOISE(s,15.,vec3(5.1,1.3,cloudPhase*3.),lod);
  return vec4(w.x*.36+.008*exp(-dot(f,f)*10.)+a.x*.36,w.yzw*.684+a.yzw*5.4);
}
vec4 cloudFine(vec3 s,float lod){
  vec4 b=NOISE(s,117.,vec3(2.7,cloudPhase*9.,8.9),lod);
  vec4 r=vec4(b.x*.28,b.yzw*32.76);
#if CLOUD_OCTAVES>3
  vec4 c=fbm3e(s*930.+vec3(4.2,6.6,cloudPhase*27.),lod+9.861);
  r+=vec4((c.x-.5)*.11,c.yzw*36.);
#endif
  return r;
}
// Octaves smaller than a pixel average out; widening the threshold keeps the mean cover they gave.
float cloudSoft(float size){return .025+.155*smoothstep(.0002,.002,size)+.16*smoothstep(.002,.02,size);}
// Cover 0..1 at the unit direction q; size is a pixel's extent in q.
float cloudCover(vec3 q,float size){
  float lod=log2(max(size,1e-9))+4.,soft=cloudSoft(size);vec3 s;
  float shape=cloudCoarse(q,lod,s).x;
  // Nothing the fine part can add reaches the threshold from here.
  if(shape<.17-soft)return 0.;
  shape+=cloudFine(s,lod).x;
  return smoothstep(.56-soft,.56+soft,shape);
}
#ifdef CLOUD_MAP
// The field of the cover about the eye as a top-down map (cloud-pass.ts): one lookup instead of three of
// the noise volume, for the march, the ground's cloud shadows and the shell on the tier that marches nothing.
#define CLOUD_MAP_SIZE 1024.
uniform sampler2D cloudMap;uniform vec3 cloudMapX,cloudMapY;uniform float cloudMapK;
// x: the field; yzw: how far its fine part is carried. pos is from the planet's centre, r its length;
// outside the map there is no cloud.
vec4 cloudField(vec3 pos,float r,float lod){
  vec2 uv=vec2(dot(pos,cloudMapX),dot(pos,cloudMapY))*(cloudMapK/r);
  vec4 m=textureLod(cloudMap,uv+.5,lod);
  m.x-=smoothstep(.44,.5,max(abs(uv.x),abs(uv.y)));
  return m;
}
// The map's coordinates of the unit direction n (inertial), and whether the map holds that place.
bool cloudMapAt(vec3 n,out vec2 uv){
  uv=vec2(dot(n,cloudMapX),dot(n,cloudMapY))*cloudMapK;
  return cloudMapK>0.&&max(abs(uv.x),abs(uv.y))<.43;
}
#ifndef CLOUD_PASS
// The field at n from the near map (with the small billows) where that reaches, from the wide one beyond.
uniform sampler2D cloudNear;uniform vec3 cloudNearX,cloudNearY;uniform float cloudNearK;
float cloudShape(vec3 n,vec2 uv,float size,float bias){
  vec2 v=vec2(dot(n,cloudNearX),dot(n,cloudNearY))*cloudNearK;
  float w=cloudNearK>0.?smoothstep(.36,.46,max(abs(v.x),abs(v.y))):1.,shape=0.;
  if(w<1.)shape=textureLod(cloudNear,v+.5,log2(size*cloudNearK*CLOUD_MAP_SIZE)+bias).x*(1.-w);
  if(w>0.)shape+=textureLod(cloudMap,uv+.5,log2(size*cloudMapK*CLOUD_MAP_SIZE)+bias).x*w;
  return shape;
}
#endif
#endif
#ifdef CLOUD_PASS
// The layer as a volume, for eyes near it (cloud-pass.ts marches it at reduced resolution before the
// frame, and the dome and the ground lay the result over themselves): a slab from CB up, filled by the
// same field, so the shell at RC is a level slice of it and the ground shadows agree. CT is as high as
// any cloud reaches; CH is the height the field's taper is measured in.
const float CB=RC-350.,CH=2600.,CT=CB+.74*CH;
uniform sampler2D cloudBuffer;uniform mat4 cloudProj;uniform float cloudPass;
// The part of the ray o + d*t, t < tmax, inside the slab.
bool cloudSpan(vec3 o,vec3 d,float tmax,out float t0,out float t1){
  float b=dot(o,d),ro2=dot(o,o),i2=ro2-b*b,hT=CT*CT-i2;
  t0=t1=0.;
  if(hT<=0.)return false;
  float sT=sqrt(hT),hB=CB*CB-i2,sB=hB>0.?sqrt(hB):0.;
  if(ro2<CB*CB){t0=-b+sB;t1=-b+sT;}
  else if(ro2<CT*CT){t1=hB>0.&&b<0.?-b-sB:-b+sT;}
  else{if(b>=0.)return false;t0=-b-sT;t1=hB>0.?-b-sB:-b+sT;}
  t1=min(min(t1,tmax),t0+90000.);
  return t1>t0;
}
// The marched layer seen along the world direction d: radiance times opacity, and opacity.
vec4 cloudBufferAt(vec3 d){vec4 c=cloudProj*vec4(d,0.);return texture2D(cloudBuffer,c.xy/c.w*.5+.5);}
#endif
// Light blocked on the ground under the direction n (unit, inertial) from the planet's centre.
float cloudShadow(vec3 n,vec3 sun,float size,float lift){
  float mu=dot(n,sun);
  vec3 at=normalize(n+(sun-n*mu)*(lift*(RC-RP)/RP/max(mu,.12)));
  size=max(size,.0004);
#ifdef CLOUD_MAP
  // Near the eye the cover is one lookup of the top-down map.
  vec2 uv;
  if(cloudMapAt(at,uv)){
    float soft=cloudSoft(size);
    float shape=textureLod(cloudMap,uv+.5,log2(size*cloudMapK*CLOUD_MAP_SIZE)+1.).x;
    return 1.-.62*smoothstep(.56-soft,.56+soft,shape)*smoothstep(-.05,.1,mu);
  }
#endif
  return 1.-.62*cloudCover(cloudFrame*at,size)*smoothstep(-.05,.1,mu);
}
// The sun's and the sky's light on cloud at radius r where the sun's zenith cosine is mu.
void cloudLight(float r,float mu,out vec3 direct,out vec3 ambient){
  direct=pow(sunTransmittance(r,mu),vec3(.6))*SUN_L;
  ambient=skyAmbient(mu)*1.8;
}
// Colour (not premultiplied) and cover of the layer as a thin shell at p (from the centre) seen along d;
// below = 1 when the eye is under the layer and sees the shaded bases. size is a pixel's extent on the
// layer in radians (taken outside any branch by the caller). The field's slope stands for the slope of
// the cloud tops: seen from above they have a lit and a shaded side, and so do the edges seen from below.
vec4 cloudLayer(vec3 p,vec3 d,vec3 sun,float below,float size){
  vec3 n=normalize(p),q=cloudFrame*n,s;
  float lod=log2(max(size,1e-9))+4.,soft=cloudSoft(size),mu=dot(n,sun),cover,lit,toward,shade=1.,thick=1.;
  bool mapped=false;
#if defined(CLOUD_MAP)&&!defined(CLOUD_PASS)
  // From the map where it reaches: the field there and a little way toward the sun, whose difference
  // stands for the slope of the cloud's top and for its bulk in the light's path.
  vec2 uv,uvSun;
  mapped=cloudMapAt(n,uv);
  if(mapped){
    float shape=cloudShape(n,uv,size,0.);
    cover=smoothstep(.56-soft,.56+soft,shape);
    if(cover<.004)return vec4(0.);
    vec3 ns=normalize(n+(sun-n*mu)*.0005);
    cloudMapAt(ns,uvSun);
    float sunward=cloudShape(ns,uvSun,size,2.);
    toward=clamp(.5-(sunward-shape)*7.,0.,1.);
    lit=clamp(.25+toward,0.,1.)*smoothstep(-.1,.08,mu);
    shade=exp(-1.5*smoothstep(.5,.72,sunward));
  }
#endif
  if(!mapped){
  vec4 f=cloudCoarse(q,lod,s);
  if(f.x<.17-soft)return vec4(0.);
  f+=cloudFine(s,lod);
  cover=smoothstep(.56-soft,.56+soft,f.x);
  if(cover<.004)return vec4(0.);
  // Thin cloud is a veil the ground shows through; only its thick middle is opaque and white.
  thick=smoothstep(.54,.82,f.x);
  vec3 sunC=cloudFrame*sun,g=(f.yzw-q*dot(f.yzw,q))*.0113;
  // Tops rise about as fast as the field does; blurred levels flatten by themselves.
  vec3 N=normalize(q-g);
  lit=clamp((dot(N,sunC)+.3)/1.3,0.,1.)*smoothstep(-.1,.08,mu);
  // The edge toward the sun is thin in the light's path, the far one is behind the cloud's own bulk.
  toward=clamp(.5-.9*dot(g,sunC),0.,1.);
#ifdef CLOUD_LIGHT
  // Cover a little way toward the sun stands for the cloud's own thickness in the light's path.
  shade=exp(-1.6*cloudCover(cloudFrame*normalize(n+(sun-n*mu)*.0026),size));
#else
  shade=exp(-1.1*cover*(1.5-toward));
#endif
  }
  vec3 direct,ambient;cloudLight(RC,mu,direct,ambient);
  float c=max(dot(d,sun),0.),forward=(pow(c,5.)+2.*pow(c,40.))*(1.-cover);
  // Thick cloud is dark from below and bright from above; thin edges glow toward the sun.
  float above=mix(.42,1.08,lit)*mix(1.,.82+.3*cover,smoothstep(.0,.6,cover))*mix(.8,1.06,thick);
  float under=mix(1.1,.36,cover*cover)*mix(.8,1.15,toward);
  float body=mix(above,under,below);
  vec3 colour=direct*(mix(.35,1.,shade)*body+forward*1.5)*.95+ambient*mix(1.,.6,below*cover);
  return vec4(colour,cover*mix(1.,mix(.6,1.,thick),1.-below));
}
`;

/** Texels across the top-down cloud map (cloud-pass.ts). */
export const CLOUD_MAP_SIZE = 1024;

/** A screen-filling triangle for the cloud passes. */
export const cloudPassVertexGLSL =
  'varying vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}';

/**
 * The top-down cloud map: the layer's field (cloudCoarse and the three octaves of cloudFine) over the
 * region about the eye, in the cloud frame, orthographic about the direction mapC. x is the field, yzw
 * how far its fine part is carried. The march reads it instead of three volume lookups a sample, and the
 * ground reads its shadows from it.
 */
export const cloudMapFragmentGLSL = `
varying vec2 vUv;
uniform vec3 mapC,mapE1,mapE2;uniform float mapE,mapDetail;
void main(){
  vec2 xy=(vUv*2.-1.)*mapE;
  vec3 q=normalize(mapC*sqrt(max(1.-dot(xy,xy),0.))+mapE1*xy.x+mapE2*xy.y),s;
  float lod=log2(2.*mapE/${CLOUD_MAP_SIZE.toFixed(1)})+4.;
  vec4 f=cloudCoarse(q,lod,s);
  f.x+=cloudFine(s,lod).x;
  // The near map also holds what the march adds a sample at a time, as it is at the shell's own height.
  if(mapDetail>0.)f.x+=(fbm3e(s*930.+vec3(4.2,6.6,cloudPhase*27.),lod+9.861).x-.5)*.11
    +(.32-textureLod(noiseB,s*200.,lod+9.64).a)*.085+(.32-textureLod(noiseB,s*520.+vec3(.3,cloudPhase*40.,.7),lod+11.02).a)*.02;
  gl_FragColor=vec4(f.x,s-q);
}
`;

/**
 * The cloud layer marched as a volume for one frame, at reduced resolution: radiance times opacity and
 * opacity, already faded by the air in front of it. A plain march: CLOUD_STEPS samples of the slab, the
 * first of them started at a different depth in every pixel and every frame (cloudResolve averages that
 * out over time), each one the density there and the sun's way to it.
 */
export const cloudMarchFragmentGLSL = `
varying vec2 vUv;
uniform vec3 sunDir,planetRel;uniform mat3 viewRot;uniform vec4 viewRay;uniform vec2 jitter;
const float CSIG=.0085,CLOUD_TAPER=.13;
// How high (in slab heights) the cloud stands where the field is shape: a level slice of the field
// tapering upward, so the cloud is a dome on a flat base.
float cloudTop(float shape){
  float e=(shape-.56)/CLOUD_TAPER;
  return .14+e-3.*max(e-.5,0.)*max(e-.5,0.);
}
// Density 0..1 at height h of the slab, without the fine detail: what the sun's light passes on its way.
float cloudBulk(float shape,float h){
  float top=cloudTop(shape);
  return smoothstep(0.,.22,min(top-h,h*3.))*smoothstep(0.,.12,top);
}
void main(){
  vec2 ndc=vUv*2.-1.;
  vec3 d=normalize(viewRot*vec3(ndc*viewRay.xy+viewRay.zw,-1.)),o=-planetRel;
  float b=dot(o,d),ro=length(o),i2=ro*ro-b*b;
  float tmax=ro>=RP&&b<0.&&i2<RP*RP?-b-sqrt(RP*RP-i2):1e9,t0,t1;
  float pixelAngle=max(length(dFdx(d)),length(dFdy(d)));
  gl_FragColor=vec4(0.);
  if(!cloudSpan(o,d,tmax,t0,t1))return;
  float span=t1-t0;
  vec3 mid=o+d*(t0+.3*span);
  float rm=length(mid),mu=dot(mid,sunDir)/rm,c=dot(d,sunDir);
  vec3 direct,ambient,sunC=cloudFrame*sunDir;cloudLight(rm,mu,direct,ambient);
  // Forward scattering in two lobes: the glow of thin cloud about the sun and the silver lining close to it.
  float cf=max(c,0.),phase=.74+.2*c*c+.75*pow(cf,5.)+4.5*pow(cf,48.);
  // Interleaved gradient noise, moved on every frame.
  float start=fract(52.9829189*fract(dot(gl_FragCoord.xy+jitter,vec2(.06711056,.00583715))));
  // Long paths are far cloud for the most part: their samples crowd toward the eye.
  float power=1.+smoothstep(3000.,25000.,span);
  float T=1.,tsum=0.,wsum=0.;vec3 L=vec3(0.);
  // Strides across clear air, a quarter of them (no finer than 45 m) where the map says cloud may be;
  // on finding it the stride it was found in is gone over again in fine ones. Every sample is taken at
  // the same random place within its own stride, whatever the stride's length: samples on a lattice
  // fixed along the ray stand at the same heights in every pixel and draw the cloud as a stack of discs.
  float du=2./float(CLOUD_STEPS),duFine=max(du*.25,min(45./span,du)),u=0.;bool fine=false;int clear=0;
  for(int i=0;i<CLOUD_STEPS;i++){
    if(u>=1.)break;
    // Whatever is left of the path is covered by the samples that are left.
    float stride=max(fine?duFine:du,(1.-u)/float(CLOUD_STEPS-i));
    float from=span*pow(u,power),dt=span*pow(min(u+stride,1.),power)-from,t=t0+from+dt*start;
    vec3 pos=o+d*t;float r=length(pos),h=(r-CB)/CH;
    float mapLod=clamp(log2(dt*cloudMapK/RC*CLOUD_MAP_SIZE)-1.,0.,5.);
    vec4 m=cloudField(pos,r,mapLod);
    // Nothing the detail can add reaches up to here.
    if(h<=0.||cloudTop(m.x+.08)<=h){
      if(fine&&++clear>4)fine=false;
      u+=stride;
      continue;
    }
    clear=0;
    if(!fine&&stride>duFine*1.5){fine=true;continue;}
    u+=stride;
    float lod=log2(max(pixelAngle*t,dt*.3)/RC)+4.;
    vec3 s=cloudFrame*pos/RC+m.yzw;
    float shape=m.x+(fbm3e(s*930.+vec3(4.2,6.6,cloudPhase*27.),lod+9.861).x-.5)*.11;
    if(cloudTop(shape+.038)<=h)continue;
    // Billows: raised round each feature point of the cell volume, each with a side to the sun. Far
    // off they are smaller than the haze lets through, and the two lookups are left out.
    vec4 cell=vec4(.5,.5,.5,.32),fray=cell;
    if(t<24000.){
      cell=textureLod(noiseB,lod<-9.64?easeTexel(s*200.,64.):s*200.,lod+9.64);
      fray=textureLod(noiseB,s*520.+vec3(.3,cloudPhase*40.,.7),lod+11.02);
      float nearby=1.-smoothstep(16000.,24000.,t);
      cell=mix(vec4(.5,.5,.5,.32),cell,nearby);fray=mix(vec4(.5,.5,.5,.32),fray,nearby);
    }
    shape+=(.32-cell.a)*.085+(.32-fray.a)*.02;
    float top=cloudTop(shape),f=min(top-h,h*3.);
    if(f<=0.)continue;
    // The rim is eaten into between the finer cells and frays into wisps instead of ending in a line.
    f-=max(.12-f,0.)*smoothstep(.1,.5,fray.a)*1.5;
    if(f<=0.)continue;
    float dens=smoothstep(0.,.075,f)*smoothstep(0.,.12,top);
    // The cloud's own bulk in the light's path, from two taps of the map toward the sun.
    float up=dot(pos,sunDir)/r/CH;
    float a=cloudBulk(cloudField(pos+sunDir*160.,r,mapLod+1.).x,h+160.*up);
    float bb=cloudBulk(cloudField(pos+sunDir*560.,r,mapLod+2.).x,h+560.*up);
    float facing=clamp(dot(cell.xyz-.5+(fray.xyz-.5)*.3,sunC)*4.,-1.,1.);
    float tau=CSIG*(dens*45.+a*280.+bb*640.)+(.5-.5*facing)*1.3;
    // Light scattered many times inside lasts far deeper than the direct beam: no cloud is black inside.
    vec3 light=direct*((.72*exp(-tau)+.2*exp(-.25*tau)+.08*exp(-.06*tau))*phase)
      +ambient*mix(.45,1.,clamp(h*1.5,0.,1.))*(.5+.5*exp(-.4*tau));
    float alpha=1.-exp(-CSIG*dens*dt);
    L+=T*alpha*light;tsum+=T*alpha*t;wsum+=T*alpha;
    T*=1.-alpha;
    if(T<.03)break;
  }
  if(wsum<.001)return;
  // The air in front dissolves the cloud into what is behind it.
  float ct=dot(segmentTransmittance(o,d,tsum/wsum),vec3(.25,.5,.25));
  gl_FragColor=vec4(L,wsum)*ct;
}
`;

/**
 * Averages the marched frames over time: each pixel takes the last result from where its cloud was then
 * (the clouds stand still in their own frame; eye and planet move), held to what its neighbours show now.
 */
export const cloudResolveFragmentGLSL = `
varying vec2 vUv;
uniform sampler2D tCurrent,tHistory;uniform vec2 texel;uniform vec3 planetRel,prevEye;
uniform mat3 viewRot,cloudTurn;uniform mat4 prevProj;uniform vec4 viewRay;uniform float keep;
void main(){
  vec4 c=texture2D(tCurrent,vUv),lo=c,hi=c,sum=c;
  for(int i=0;i<4;i++){
    vec2 e=i==0?vec2(1.,0.):i==1?vec2(-1.,0.):i==2?vec2(0.,1.):vec2(0.,-1.);
    vec4 n=texture2D(tCurrent,vUv+e*texel),k=texture2D(tCurrent,vUv+(e+e.yx*vec2(1.,-1.))*texel);
    lo=min(lo,min(n,k));hi=max(hi,max(n,k));sum+=n+k;
  }
  // Without a past the neighbours stand in for it.
  vec4 now=mix(c,sum/9.,.6);
  gl_FragColor=now;
  if(keep<=0.)return;
  vec2 ndc=vUv*2.-1.;
  vec3 d=normalize(viewRot*vec3(ndc*viewRay.xy+viewRay.zw,-1.)),o=-planetRel;
  float t0,t1,rep=30000.;
  if(cloudSpan(o,d,1e9,t0,t1))rep=t0+min(.3*(t1-t0),2500.);
  vec4 p=prevProj*vec4(cloudTurn*(o+d*rep)-prevEye,0.);
  vec2 uv=p.xy/p.w*.5+.5;
  if(p.w<=0.||uv.x<0.||uv.x>1.||uv.y<0.||uv.y>1.)return;
  vec4 past=clamp(texture2D(tHistory,uv),lo,hi);
  gl_FragColor=mix(mix(c,now,.35),past,keep);
}
`;

/** Uniform declarations of the planet and Moon surface shaders (prepended to the fragment shader). */
export const bodyParsGLSL = `
uniform mat3 surfaceRotation,noiseToFixed;
uniform vec3 planetRel,moonRel,sunDir,camDetail,seaCenter,north,waterColor,patchDir,hazeColor,moonDir;
uniform float surfaceTime,seaChord,waterDepth,patchCos,skyGain,day,hazeDensity,moonLight;
uniform vec3 camTile,siteEye;
uniform vec4 throughDust;
uniform vec2 lookGain;
#ifdef BODY_RELIEF
varying vec2 vLift;
#endif
`;

/**
 * Close-range detail from the 2D tiles of ground-texture.ts (declared for the bodies' shaders on the
 * tiers that define GROUND_DETAIL). The tiles are laid along the body-fixed axes, each fragment on the
 * plane of the axis its ground faces most, so within 30 degrees of an axis (the launch site stands on
 * one) a lookup is one anisotropically filtered tap; toward the edges of that cube two or three planes
 * blend. Coordinates are the eye's body-fixed position wrapped to DETAIL_PERIOD plus the offset from the
 * eye, like the noise octaves' `det`: tile sizes must divide the period.
 */
export const groundDetailGLSL = `
#ifdef GROUND_DETAIL
uniform sampler2D turfMap,earthMap;
vec3 gdP,gdX,gdY,gdW;
// pf: unit body-fixed direction of the ground; d: wrapped body-fixed position in metres.
void groundDetailAt(vec3 pf,vec3 d){
  gdP=d;gdX=dFdx(d);gdY=dFdy(d);
  vec3 w=smoothstep(.5,.62,abs(pf));gdW=w/(w.x+w.y+w.z);
}
// A tile at k tiles per metre.
vec4 groundDetail(sampler2D t,float k){
  vec4 c=vec4(0.);
  if(gdW.y>0.)c+=gdW.y*textureGrad(t,gdP.xz*k,gdX.xz*k,gdY.xz*k);
  if(gdW.x>0.)c+=gdW.x*textureGrad(t,gdP.zy*k,gdX.zy*k,gdY.zy*k);
  if(gdW.z>0.)c+=gdW.z*textureGrad(t,gdP.xy*k,gdX.xy*k,gdY.xy*k);
  return c;
}
// A relief tile (albedo, slope, slope, height) and its slope in body-fixed axes.
vec4 groundRelief(sampler2D t,float k,out vec3 slope){
  vec4 c=vec4(0.),s;slope=vec3(0.);
  if(gdW.y>0.){s=textureGrad(t,gdP.xz*k,gdX.xz*k,gdY.xz*k);c+=gdW.y*s;slope+=gdW.y*vec3(s.g-.5,0.,s.b-.5);}
  if(gdW.x>0.){s=textureGrad(t,gdP.zy*k,gdX.zy*k,gdY.zy*k);c+=gdW.x*s;slope+=gdW.x*vec3(0.,s.b-.5,s.g-.5);}
  if(gdW.z>0.){s=textureGrad(t,gdP.xy*k,gdX.xy*k,gdY.xy*k);c+=gdW.z*s;slope+=gdW.z*vec3(s.g-.5,s.b-.5,0.);}
  slope*=${(2 * RELIEF_SLOPE_RANGE).toFixed(1)};
  return c;
}
#endif
`;

/**
 * The view through water from a submerged eye, shared by the dome and by whatever the water's fog
 * swallows: the volume's colour, lighter toward the surface, and shafts fanning from the refracted sun.
 */
export const waterGLSL = `
vec3 waterVolume(vec3 d,vec3 up,vec3 sun,vec3 tint,float depth,float light,float time){
  vec3 toSun=-normalize(refract(-sun,up,.75));
  float c=max(dot(d,toSun),0.);
  vec3 e1=normalize(cross(toSun,vec3(.31,.2,.93))),e2=cross(toSun,e1);
  float angle=atan(dot(d,e2),dot(d,e1));
  float rays=fbm3(vec3(cos(angle)*3.1,sin(angle)*3.1,time*.11),0.).x*fbm3(vec3(cos(angle)*9.,sin(angle)*9.,4.+time*.23),0.).x;
  // The shafts stand all round the sun's refracted direction, brightest toward it, and reach a little
  // below the level of the eye before the water has taken them.
  float shafts=smoothstep(.13,.46,rays)*c*(.3+.7*c)*smoothstep(-.25,.35,dot(d,up))*exp(-depth/30.)*light;
  return tint*(.55+1.1*smoothstep(-.5,1.,dot(d,up))+shafts*8.)+vec3(.3,.6,.5)*(pow(c,10.)*.35+shafts*.8)*exp(-depth/16.)*light;
}
`;

/**
 * The meadow's colour from the biome colour `land` and the noise at the scale of a region (n3, n4), a
 * field (n5) and a thicket (n6): drifts of dry grass and of darker scrub, and the short, even turf kept
 * around the launch site's paving. Shared with the grass blades (scenery-vegetation.ts), which must come
 * out in the colour of the ground they stand on.
 */
export const meadowGLSL = `
vec3 meadowColour(vec3 land,vec3 savanna,float green,float n3,float n4,float n5,float n6,float mown){
  land=mix(land,savanna*vec3(.9,1.,.85),green*smoothstep(.35,.85,n5*.5+n4*.5)*.5);
  land=mix(land,vec3(.07,.1,.035),green*smoothstep(.45,.85,n6*.3+n5*.7)*.45);
  land*=.78+.44*n3;
  return mix(land,vec3(.15,.185,.06)*(.9+.2*n6),mown*green*.75);
}
// How far the turf is worn through to earth, from the field-scale noise; soil shows above about .65.
float meadowWear(float n5,float n6,float n7,float mown){
  return n6*.55+n7*.45+(smoothstep(.4,.7,n5)-.5)*.1-.08*mown;
}
`;

/**
 * Planet surface, written into `outgoingLight` just before three.js's opaque_fragment: the standard
 * material's own lighting is unused (the compiler drops it) because the terminator, the reddening of a
 * low sun and the sky's ambient must vary across the globe, which no single light colour can do. Only the
 * craft's shadow is taken from three.js.
 */
export const planetGLSL = `
{
  mat3 toWorld=transpose(mat3(viewMatrix));
  vec3 rel=toWorld*(-vViewPosition),rd;float dist;
  if(isOrthographic){rd=toWorld*vec3(0.,0.,-1.);dist=vViewPosition.z;}else{dist=length(rel);rd=rel/max(dist,1e-6);}
  vec3 pw=rel-planetRel,eye=pw-rd*dist,nw=normalize(pw);
  // How far the eye is above the ground's own business: 0 in the air, 1 from orbit.
  float eyeAlt=length(eye)-RP,orbit=smoothstep(20000.,120000.,eyeAlt);
  // The far side of the planet seen through it: the near side hides it, but the logarithmic depth buffer
  // rejects nothing early and it was shaded in full first (a second layer over a third of the frame near
  // the ground, over the whole disc from orbit). From above the surface it is left out; the eye under
  // water still looks up at the surface from below. A hair's width inside the limb stays: where the two
  // sides meet edge-on they share pixels, and which of them such a pixel shows is not to change.
  if(!gl_FrontFacing&&eyeAlt>1.&&dot(nw,rd)>.02)discard;
#ifdef BODY_GLOBE
  // The surface patch follows the craft and is exact there; under it the coarse globe would only cost.
  if(dot(nw,patchDir)>patchCos)discard;
#endif
  // surfaceRotation takes inertial axes to the body-fixed frame turned by a fixed, oblique rotation:
  // near the launch site the ground would otherwise slice the noise lattice along its own planes, and
  // the lattice shows.
  vec3 p=surfaceRotation*nw,relF=surfaceRotation*rel,det=camDetail+relF;
  // The same offset in body-fixed axes: the launch site's own coordinates and the 2D detail tiles.
  vec3 relB=noiseToFixed*relF;vec2 site=siteEye.xz+relB.xz;
  bool covered=siteEye.y+relB.y>-400.&&siteCovered(site);
#ifdef SCORCHED
  if(covered)covered=!scorchBare(relB);
#endif
  vec3 sunF=surfaceRotation*sunDir,rdF=surfaceRotation*rd,V=-rdF;
  float pixel=footprintOf(rel),lm=log2(pixel)+4.,lp=lm-log2(RP);
  float mus=dot(p,sunF);
#ifdef GROUND_DETAIL
  groundDetailAt(noiseToFixed*p,camTile+relB);
#endif
  // Under the pad's slab and the runway nothing of the ground shows: one flat colour instead of the
  // whole surface (the logarithmic depth buffer rejects nothing early, so hidden ground costs like seen).
  if(covered){outgoingLight=vec3(.012,.011,.01);}else{
  // Metres to the shore, positive on land: the field of coast.ts over its slope along the ground.
  vec3 pFixed=noiseToFixed*p,coastSlope;
  float coastValue=coastField(pFixed,pixel/RP,coastSlope);
  coastSlope-=pFixed*dot(coastSlope,pFixed);
  float shoreM=-coastValue*RP/max(length(coastSlope),RP*.05);
  float siteM=(length(p-seaCenter)-seaChord)*RP;
  // The drawn waterline wanders a few metres about the true one and breathes with the swash.
  vec4 n5=NOISE(det,.01,vec3(.5,.25,.75),lm),n6=NOISE_FINE(det,.08,vec3(.1,.6,.3),lm);
  float close=1.-smoothstep(.5,4.,pixel);
  // Sines, not noise: a level line of the noise volume magnified this far is a polyline.
  vec3 along=det*${((2 * Math.PI) / DETAIL_PERIOD).toFixed(9)};
  float wn3=sin(dot(along,vec3(131.,-59.,97.))+.6),wn2=sin(dot(along,vec3(-41.,61.,37.))+1.7+.5*wn3);
  float wander=4.*sin(dot(along,vec3(23.,11.,-17.))+.6*wn2)+1.*wn2+.2*wn3;
#if WATER_DETAIL>0
  shoreM+=close*(wander+1.3*sin(surfaceTime*.55223+wander*.8+n5.x*6.));
#endif
  float edge=max(fwidth(shoreM),.02),wet=1.-smoothstep(-edge,edge,shoreM);
  vec3 sunT=sunTransmittance(RP+2.,mus);
  // A display has no eye's adaptation: twilight and night ground gets more of the sky than it is due.
  vec3 sunL=pow(sunT,vec3(.6))*SUN_L,amb=skyAmbient(mus)*(1.+1.6*(1.-smoothstep(-.12,.3,mus))*(1.-orbit))+vec3(.012,.017,.028)*(1.-.94*orbit);
  // (seen from orbit the night side is night: the eye there is set for the day side beside it)
  vec3 moonF=surfaceRotation*moonDir,moonL=vec3(.5,.66,1.)*moonLight*(1.-.8*orbit);
  float shadow=1.;
#if defined(USE_SHADOWMAP)&&NUM_DIR_LIGHT_SHADOWS>0
  if(receiveShadow){
    DirectionalLightShadow ls=directionalLightShadows[0];
    shadow=getShadow(directionalShadowMap[0],ls.shadowMapSize,ls.shadowIntensity,ls.shadowBias,ls.shadowRadius,vDirectionalShadowCoord[0]);
  }
#endif
#ifdef CLOUD_SHADOWS
  // From far above the layer's height is nothing: the shadows are thrown further so they still read.
  shadow*=cloudShadow(nw,sunDir,pixel/RP,1.+2.*smoothstep(60000.,400000.,eyeAlt));
#endif
  vec4 n3=NOISE(p,95.,vec3(8.3,2.2,5.9),lp);
  vec4 n4=NOISE(p,770.,vec3(1.9,4.4,7.3),lp);
  vec3 colour=vec3(0.);
  if(wet<1.){
    vec4 n1=NOISE(p,1.43,vec3(.31,.77,.12),max(lp,-2.6));
    vec4 n2=NOISE(p+cross(p,n1.yzw)*.012,11.7,vec3(3.1,7.9,1.7),lp);
    vec4 n7=NOISE_FINE(det,.64,vec3(.7,.2,.9),lm),n8=vec4(.5,0.,0.,0.),n9=n8;
#ifdef GROUND_DETAIL
    // Blades and grit from the 2D tiles: turf at 3 m, the bare-ground relief at 25 m (hummocks, hollows
    // and stones a stride across: what the ground shows from a tower or a low pass) and at 1.6 m (grit).
    vec3 lumpSlope,gritSlope=vec3(0.);
    vec4 turf=groundDetail(turfMap,.32),lump=groundRelief(earthMap,.04,lumpSlope);
#if GROUND_DETAIL>1
    vec4 grit=groundRelief(earthMap,.64,gritSlope);
#else
    vec4 grit=vec4(.5);
#endif
#elif TERRAIN_OCTAVES>6
    n8=NOISE(det,5.12,vec3(.4,.8,.15),lm);
    n9=NOISE(det,40.96,vec3(.3,.9,.6),lm);
#endif
    // The launch region is a temperate coastal plain whatever the global noise says there; its edge
    // wanders by tens of kilometres so that no circle about the sea shows from orbit.
    float coast=1.-smoothstep(0.,90000.,siteM+(n2.x-.5)*90000.+(n3.x-.5)*30000.);
    float e=n1.x*.5+n2.x*.3+n3.x*.14+n4.x*.06;
    e=mix(e,.42+(n3.x-.5)*.12,coast*.9);
    float moist=clamp(.5+n1.z*.3+n2.w*.14+n3.y*.06,0.,1.);
    moist=mix(moist,.52+(n2.x-.5)*.5+(n3.x-.5)*.3,coast);
    float lat=abs(dot(p,north)),mount=smoothstep(.57,.72,e);
    float temp=1.-lat*lat*1.25-mount*.32+(n2.x-.5)*.16;
    vec3 grass=mix(vec3(.2,.22,.075),vec3(.1,.15,.05),n4.x);
    vec3 forest=mix(vec3(.028,.065,.026),vec3(.05,.095,.03),n4.x);
    vec3 savanna=mix(vec3(.37,.31,.15),vec3(.29,.28,.12),n3.x);
    vec3 desert=mix(vec3(.58,.46,.3),vec3(.47,.33,.21),smoothstep(.35,.7,n2.x));
    vec3 rock=mix(vec3(.2,.185,.17),vec3(.37,.32,.27),n3.x);
    float arid=1.-smoothstep(.2,.4,moist);
    vec3 land=mix(mix(desert,savanna,1.-arid),mix(grass,forest,smoothstep(.54,.72,moist+(n3.x-.5)*.25)),smoothstep(.36,.54,moist+(n4.x-.5)*.14));
    // Salt pans in the low desert, dry riverbeds winding down from the hills: read from orbit, and
    // neither is water anyone could float on.
    land=mix(land,vec3(.74,.72,.66),arid*smoothstep(.44,.36,e)*smoothstep(.4,.6,n3.x)*.8);
    float bed=abs(n2.x-.5+(n3.x-.5)*.22),bedWidth=.007+fwidth(n2.x)*1.2;
    land=mix(land,mix(vec3(.5,.43,.31),vec3(.33,.3,.2),1.-arid),(1.-smoothstep(bedWidth,bedWidth*2.2,bed))*(1.-mount)*smoothstep(.42,.5,n1.x)*.75);
    // Meadow drifts between dry grass and darker scrub at the scale of a field, then of a thicket.
    float green=(1.-mount)*smoothstep(.34,.5,moist);
    // Around the launch site's paving the grass is kept short and even, and worn through to gravel and
    // earth along the edges: the same rectangles the grass blades and the trees keep off.
    float pave=siteEye.y+relB.y>-2000.?sitePaved(site):1e9;
    float mown=1.-smoothstep(16.,48.,pave+(n6.x-.5)*16.);
    land=meadowColour(land,savanna,green,n3.x,n4.x,n5.x,n6.x,mown);
    // Bare soil where the turf is worn, and tracks: thin level lines of the field-scale noise. Worn
    // ground comes in stretches, and the blades of the turf tile decide where it starts to show.
    float bare=meadowWear(n5.x,n6.x,n7.x,mown);
#ifdef GROUND_DETAIL
    bare+=(.5-turf.a)*.3+(.5-lump.a)*.14;
#endif
    float soil=green*smoothstep(.63,.7,bare);
    float track=(1.-smoothstep(.012,.03,abs(n5.x-.5+(n6.x-.5)*.1)))*smoothstep(.5,.62,n4.x)*(1.-smoothstep(3.,20.,pixel))*green*(1.-mown);
    float verge=1.-smoothstep(.3,2.5+3.*n7.x,pave);
    float earth=max(max(soil*.85,track*.85),(1.-smoothstep(1.,7.+6.*n6.x,pave))*.55);
    land=mix(land,vec3(.2,.155,.1),earth);
    land=mix(land,vec3(.27,.255,.23)*(.75+.5*n7.x),verge);
    // Rock breaking the surface.
    float outcrop=smoothstep(.69,.78,n6.x*.45+n5.x*.3+n7.x*.25)*(1.-.85*green)+mount*.3;
    land=mix(land,rock*(.8+.4*n8.x),min(outcrop,1.));
    land=mix(land,vec3(.3,.29,.22),smoothstep(.36,.18,temp)*.8);
    float snow=smoothstep(.15,.05,temp-(n3.x-.5)*.1-(n4.x-.5)*.05);
    land=mix(land,vec3(.86,.89,.93),snow);
    // The beach is anything from a strip to half a kilometre of sand and dune, by stretches of shore.
    float sand=25.+520.*smoothstep(.38,.72,n4.x)+110.*n5.x;
    float beach=(1.-smoothstep(.35*sand,sand,shoreM+(n6.x-.5)*30.))*(1.-snow);
    float dune=(1.-smoothstep(sand,sand*2.6,shoreM))*(1.-snow)*(1.-beach);
    land=mix(land,savanna*1.1,dune*.6*smoothstep(.3,.6,n6.x));
    land=mix(land,mix(vec3(.4,.34,.23),vec3(.33,.28,.2),n6.x),beach);
    // Wet sand, darkest at the water.
    float damp=1.-smoothstep(0.,12.+10.*n6.x,shoreM);
    land*=mix(1.,.42,damp);
    // Grain down to the blade.
    float plant=(1.-beach)*(1.-snow)*(1.-.6*min(outcrop,1.))*(1.-max(earth,verge));
#ifdef GROUND_DETAIL
    // Blades over the plants, lusher in the hollows and drier on the hummocks; grit and pebbles over
    // what is bare.
    land*=mix(vec3(grit.r*2.*(.6+.8*lump.r)),turf.rgb*2.*mix(vec3(.8,.88,.76),vec3(1.2,1.12,1.24),lump.a),plant);
#else
    float tuft=smoothstep(.36,.64,n8.x*.7+n7.x*.3);
    land*=mix(1.,mix(.66,1.22,tuft),plant)*(.84+.32*smoothstep(.3,.7,n9.x));
#endif
    land*=mix(vec3(1.1,1.,.84),vec3(.9,1.,1.08),n7.x)*(.8+.4*n6.x);
    // Relief exists only in the normal: the collision surface is the smooth sphere.
    float rough=mix(.55,1.7,mount)*(1.-.6*beach);
    vec3 G=n2.yzw*.07+(n3.yzw*.2+n4.yzw*.22)*rough+n5.yzw*.16+n6.yzw*(.2+.3*outcrop)+n7.yzw*(.26+.3*outcrop)+n8.yzw*.3+n9.yzw*.22;
    G*=1.-.75*beach;
#ifdef BODY_RELIEF
    // The far hills' own slope (none at the shore, like the hills themselves).
    float hillW=vLift.x*smoothstep(150.,3500.,shoreM);
    if(hillW>0.)G+=reliefSlope(p,n1,lp)*hillW;
#endif
#ifdef GROUND_DETAIL
    G+=(gritSlope*noiseToFixed)*(.12+.6*(1.-plant))+(lumpSlope*noiseToFixed)*.5;
#endif
    // The beach falls toward the water: its face catches or loses the sun.
    G-=normalize(transpose(noiseToFixed)*coastSlope+1e-9)*(.14*(1.-smoothstep(0.,70.,shoreM))*beach);
#ifdef SCORCHED
    vec3 bowl=vec3(0.),scorched=scorchLand(relB,(n3.x-.5)*.5+(n4.x-.5)*.7+(n5.x-.5)*.5,n6.x*.6+n7.x*.4,land,bowl);
    G=G*(1.-.6*scorched.y)+bowl*noiseToFixed;
#endif
    vec3 N=normalize(p-(G-p*dot(G,p)));
#ifdef CANOPY_SHADE
    // The woods' shade (the trees themselves cast none): dim under the crowns, their shadow beside them.
    // Past where the trees themselves are drawn a wood is its colour on the ground.
    if(abs(siteEye.y+relB.y)<80.){
      vec3 canopy=canopyShade(site,noiseToFixed*sunF,pixel);
#ifdef SCORCHED
      canopy=mix(canopy,vec3(1.,1.,0.),scorched.x);
#endif
      shadow*=canopy.x;
      land=mix(land*canopy.y,vec3(.03,.052,.024)*(.8+.4*n6.x),canopy.z*smoothstep(1700.,2500.,dist)*.85);
    }
#endif
    // Plants catch a low sun that bare, level ground would not: the light wraps a little.
    float wrap=.22*(1.-snow)*(1.-.5*mount);
    float ndl=max((dot(N,sunF)+wrap)/(1.+wrap),0.)*smoothstep(-.03,.04,mus);
    // The land takes the flight look's stops (lookGain: sun, fill) like the buildings on it; the water does not.
    colour=land*(sunL*lookGain.x*ndl*shadow+amb*lookGain.y*(.7+.3*dot(N,p))*(.75+.25*n6.x)*1.35+moonL*max(dot(N,moonF),0.));
#ifdef SCORCHED
    if(scorched.y>0.){
      // Glass has a sheen; and it is a while before it is cold.
      float rim=pow(1.-clamp(dot(p,V),0.,1.),5.),patchy=scorched.y*smoothstep(.42,.62,n6.x*.5+n5.x*.5);
      float sheen=pow(max(dot(normalize(N+p),normalize(V+sunF)),0.),90.)*(.05+.5*rim);
      colour+=(sunL*lookGain.x*shadow*sheen*step(0.,mus)+amb*.2*rim)*patchy;
      // A crust comes over it at once, and the red is in its cracks, fewer and duller as it cools.
      float crack=1.-smoothstep(0.,.02+.1*scorched.z,abs(n6.x*.6+n7.x*.4-.5+.1*(n5.x-.5)));
      colour+=vec3(.8,.09,.008)*(scorched.z*scorched.z*scorched.y*(.05+.5*crack*smoothstep(.36,.62,n5.x+.2*scorched.z)*(1.-smoothstep(.6,5.,pixel))));
    }
#endif
#ifdef CITY_LIGHTS
    // Settlements on the night side, seen from far above: sparse, along temperate coasts.
    float night=orbit*(1.-smoothstep(-.16,-.02,mus));
    if(night>0.){
      float town=smoothstep(.6,.74,n3.x)*smoothstep(.5,.62,n2.x)*exp(-max(shoreM,0.)/30000.)*green*(1.-snow);
      colour+=vec3(1.,.66,.3)*(town*(.35+.65*n4.x)*night*.5);
    }
#endif
    // Sand the last wave left wet mirrors the sky at a low angle.
    float film=(1.-smoothstep(0.,3.+3.*n6.x,shoreM))*beach*close;
#if WATER_DETAIL<1
    film=0.;
#endif
    if(film>0.){
      vec3 R=reflect(rdF,p);
      colour=mix(colour,amb*(1.3+3.4*pow(1.-clamp(dot(R,p),0.,1.),3.)),(.02+.98*pow(1.-clamp(dot(V,p),0.,1.),5.))*film*.85);
    }
  }
  if(wet>0.){
    float depthM=max(-shoreM,0.),t=surfaceTime;
    // Five bands of waves. Each tiles (the detail origin wraps), and a sum of tiles shows its lattice:
    // so the two extra bands slice the volume along other axes at periods that share nothing with the
    // rest, and every band is pushed about by the slopes of the longer ones.
    vec4 w1=fbm3(det*.025+vec3(t*.0234375,t*.0078125,t*.0078125),lm+log2(.025));
#if WATER_DETAIL>0
    vec4 wa=fbm3(det.zxy*.0175+vec3(-t*.0078125,t*.015625,t*.0078125),lm+log2(.0175));
#else
    // The cheapest tier takes no extra lookups: the long band again, turned.
    vec4 wa=vec4(w1.x,w1.wyz);
#endif
    vec3 push=(w1.yzw+wa.zwy)*1.1;
    vec4 w2=fbm3((det+push)*.2+vec3(-t*.0625,t*.03125,t*.09375),lm+log2(.2));
#if WATER_DETAIL>2
    vec4 wb=fbm3((det.yzx+push.yzx*1.6)*.1125+vec3(t*.046875,-t*.0234375,t*.03125),lm+log2(.1125));
#else
    vec4 wb=vec4(.5*(w2.x+w1.x),w2.zwy);
#endif
    vec4 w3=fbm3((det+push*.1+(w2.yzw+wb.wyz)*.045)*1.6+vec3(t*.3125,t*.125,-t*.21875),lm+log2(1.6));
    float calm=.5+.5*smoothstep(0.,60.,depthM);
    vec3 Gw=(w1.yzw*.028+wa.zwy*.028+w2.yzw*.05+wb.wyz*.038+w3.yzw*.068)*calm;
    vec3 N=normalize(p-(Gw-p*dot(Gw,p)));
    vec3 water;
    if(dot(V,p)<0.){
      // From below: the sky fills Snell's window, total reflection of the deep surrounds it.
      float ci=dot(rdF,N),window=smoothstep(.6,.7,ci);
      vec3 through=refract(rdF,-N,1.333);
      float up=clamp(dot(through,p),0.,1.);
      vec3 sky=amb*(1.5+2.7*pow(1.-up,3.))+sunT*pow(max(dot(through,sunF),0.),900.)*40.;
      water=mix(waterColor*.55,sky*.9+waterColor*.4,window);
    }else{
      float ndv=clamp(dot(N,V),.02,1.),fresnel=.02+.98*pow(1.-ndv,5.);
      vec3 R=reflect(rdF,N);R=normalize(R+p*max(-dot(R,p),0.)*1.02);
      float up=clamp(dot(R,p),0.,1.);
      // The reflected sky: mean radiance brightening toward the horizon, plus the sun's haze glow.
      vec3 sky=amb*(1.3+3.4*pow(1.-up,3.))+sunT*miePhase(dot(R,sunF))*(skyGain*SUN_E*BM*HM/(up+.15));
      // Sun glitter; waves smaller than a pixel widen the lobe instead of vanishing.
      float alpha=mix(.03,.2,smoothstep(.01,2.5,pixel)),a2=alpha*alpha;
      vec3 H=normalize(V+sunF);float ndh=max(dot(N,H),0.),den=ndh*ndh*(a2-1.)+1.;
      float glint=a2/(3.14159*den*den)*(.02+.98*pow(1.-clamp(dot(V,H),0.,1.),5.))/(4.*ndv);
      vec3 spec=sunT*min(SUN_E*glint,28.)*step(0.,dot(N,sunF))*shadow;
#if WATER_DETAIL>1
      // From orbit a pixel holds a whole sea state: the sun's glitter is a broad sheen about its mirror
      // point, brightest toward the limb.
      if(orbit>0.){
        float aw=.34,aw2=aw*aw,nh=max(dot(p,H),0.),dw=nh*nh*(aw2-1.)+1.;
        spec+=sunT*(SUN_E*aw2/(3.14159*dw*dw)*(.02+.98*pow(1.-clamp(dot(V,H),0.,1.),5.))/(4.*max(dot(p,V),.08))*orbit*shadow*step(0.,mus)*1.2);
      }
#endif
      // The bottom falls away unevenly: shelves, bars and reef patches reach far out from some shores,
      // so the shallows are not a ring.
      float shelf=depthM*(.35+1.5*smoothstep(.3,.7,n4.x))*(.7+.6*n3.x);
      float bars=smoothstep(.4,.82,n5.x*.55+n4.x*.45)*exp(-depthM/1400.);
      vec3 body=mix(vec3(.004,.024,.055),vec3(.008,.07,.11),exp(-shelf/1800.));
      body=mix(body,vec3(.012,.185,.195),max(exp(-shelf/260.),bars*.6));
      // Bubbles of foam: the web between the cell volume's feature points, half a metre across.
#if WATER_DETAIL>1
      float lace=.25+.75*smoothstep(.26,.46,textureLod(noiseB,(det+w2.yzw*.25)*.25,lm).a);
#else
      float lace=.25+.75*smoothstep(.45,.6,w3.x);
#endif
#if WATER_DETAIL>0
      // At the shore the bed shows through a depth of water that takes red first, then green, with the
      // waves' light dancing on it.
      float deep=shelf*.1;
      vec3 through=exp(-deep*vec3(.9,.16,.11));
      float dance=0.;
#if WATER_DETAIL>2
      dance=textureLod(noiseB,(det+w2.yzw*.3)*.25+vec3(t*.0234375,0.,t*.015625),lm).a;
      dance=min(dance,textureLod(noiseB,(det.zxy-w2.yzw*.3)*.25+vec3(0.,t*.0234375,-t*.015625),lm).a+.04);
      dance=smoothstep(.46,.68,dance)*exp(-deep*.5)*(1.-smoothstep(.1,.8,pixel))*max(mus,0.);
#endif
      vec3 bed=vec3(.36,.31,.215)*(.5+.2*n6.x)*(.92+1.3*dance);
      body=body*(1.-through.g)+bed*through;
#else
      body=mix(body,vec3(.2,.26,.19),exp(-shelf/20.)*.65);
#endif
      body*=sunL*max(mus,0.)*(.55+.45*shadow)+amb+moonL*max(dot(p,moonF),0.);
      water=mix(body,sky,fresnel)+spec;
      // Surf breaks in sets along some stretches of shore and not others.
      float stretch=.15+.85*smoothstep(.35,.6,n4.x*.6+n5.x*.4);
#if WATER_DETAIL>0
      // The swash: a line of foam at the very edge, everywhere, as wide as the last wave ran.
      float reach=.4+6.*w2.x*wb.x,foam=(1.-smoothstep(.1,.5,depthM))+(1.-smoothstep(0.,reach,depthM))*(.1+.9*lace*lace);
      // Rollers: lines of breaking wave coming in, bent by the swell, each trailing spent foam.
      float roll=depthM*.3-t*.61359+(w1.x+wa.x)*7.,inshore=exp(-depthM/18.)*(1.-exp(-depthM/2.5));
      foam+=pow(max(sin(roll),0.),6.)*inshore*(.3+.7*stretch)*smoothstep(.3,.55,wb.x)*(.4+.6*lace)*1.2;
      foam+=pow(max(sin(roll-1.1),0.),2.)*inshore*stretch*lace*lace*.4;
      foam+=smoothstep(.5,.85,w3.x*.55+w2.x*.55)*exp(-depthM/(4.+5.*w1.x))*stretch*(.4+.6*lace);
      // Whitecaps on the open water: where a steep short wave rides a crest of a longer one.
      foam+=smoothstep(.7,.84,w2.x*.5+wb.x*.5)*smoothstep(.45,.75,w3.x)*lace*.45*calm*(1.-smoothstep(.3,2.,pixel));
      foam*=1.-smoothstep(1.5,8.,pixel);
      // From far off the surf is one soft pale line along the shore.
      foam+=(1.-smoothstep(0.,2.+1.5*pixel,depthM))*.45*smoothstep(1.5,8.,pixel)*(1.-smoothstep(12.,70.,pixel))*(.4+.6*stretch);
#else
      // The cheapest tier: a line of swash, surf where the long waves break, a few whitecaps.
      float foam=smoothstep(.5,.85,w3.x*.55+w2.x*.55)*exp(-depthM/(4.+5.*w1.x))*stretch;
      foam+=(1.-smoothstep(0.,1.6+1.5*w2.x,depthM))*(.55+.45*w3.x);
      foam+=smoothstep(.55,.95,sin(depthM*.42-t*.8+w1.x*9.))*exp(-depthM/16.)*.5*stretch*smoothstep(.4,.6,w2.x);
      foam+=smoothstep(.74,.9,w2.x*.55+w3.x*.45)*.3*calm*(1.-smoothstep(.3,2.,pixel));
      foam*=1.-smoothstep(1.5,8.,pixel);
#endif
      water=mix(water,(sunL*max(mus,0.)*shadow+amb)*.85,clamp(foam,0.,1.));
    }
    colour=mix(colour,water,wet);
  }
#ifdef CLOUDS
  {
    float re=length(eye),near=0.;
#ifdef CLOUD_PASS
    float t0,t1;
    near=waterDepth>0.?0.:cloudPass;
    if(near>0.&&re>CB&&cloudSpan(eye,rd,dist,t0,t1)){
      vec4 c=cloudBufferAt(rd);
      colour=colour*(1.-c.a*near)+c.rgb*near;
    }
#endif
    if(waterDepth<=0.&&re>RC&&near<1.){
      float b=dot(eye,rd);vec3 perp=eye-rd*b;float h2=RC*RC-dot(perp,perp);
      if(h2>0.){
        float tc=-b-sqrt(h2);
        if(tc>0.&&tc<dist){
          vec4 c=cloudLayer(eye+rd*tc,rd,sunDir,0.,pixel/RP);
          // Seen edge-on the layer would alias into dashes along the limb: it thins out instead.
          colour=mix(colour,c.rgb,c.a*(1.-near)*smoothstep(20.,300.,re-RC)*smoothstep(.03,.22,-dot(rd,normalize(eye+rd*tc))));
        }
      }
    }
  }
#endif
  vec3 trans,haze=scatter(eye,rd,dist,sunDir,trans);
  // The display boost of the sky's light (skyGain) belongs to long paths, which end in sky; laid over
  // ground seen from the air through little of it, it is a milky veil.
  colour=colour*trans+haze*mix(min(skyGain,1.25),skyGain,min((1.-trans.b)*1.6,1.))*(1.+1.3*smoothstep(3e6,9e6,eyeAlt));
  // Low haze, denser than the air model's: the horizon is a few kilometres off on this small planet and
  // would cut the sky like a knife. The same fog is handed to three.js for everything else in the scene
  // (which is near: the two agree there). Far off it stops short of hiding the ground, as the dome's own
  // haze band does, so the horizon stays a line and distant hills keep their shading; ground that rises
  // out of the layer is seen through less of it; toward the sun the haze glows.
  float rise=length(pw)-length(eye),hazed=hazeDensity*dist*(rise>1.?1500.*(1.-exp(-rise/1500.))/rise:1.);
  colour=mix(colour,hazeColor*(1.+.3*pow(max(dot(rd,sunDir),0.),8.)),(1.-exp(-hazed*hazed))*.74);
  if(waterDepth>0.){
    float fogged=.012*dist;
    colour=mix(waterVolume(rd,normalize(eye),sunDir,waterColor,waterDepth,day,surfaceTime),colour,exp(-fogged*fogged));
  }
  outgoingLight=colour;
  }
}
`;

/**
 * A body without air, by the numbers of its SatelliteSurface (bodies.ts): maria, crater fields at up to fourteen scales from the cell volume, regolith grain, airless
 * lighting (a Lambert / Lommel-Seeliger blend with an opposition surge), the planet's light on the night
 * side and the planet's air in front of it when seen from the ground.
 */
export const airlessGLSL = `
{
  mat3 toWorld=transpose(mat3(viewMatrix));
  vec3 rel=toWorld*(-vViewPosition),rd;float dist;
  if(isOrthographic){rd=toWorld*vec3(0.,0.,-1.);dist=vViewPosition.z;}else{dist=length(rel);rd=rel/max(dist,1e-6);}
  vec3 p=normalize(rel-moonRel);
  // Everything below is in the noise frame (surfaceRotation: a fixed oblique turn, see the planet).
  p=surfaceRotation*p;
  vec3 relF=surfaceRotation*rel;
  // The metre-scale detail is laid out on the sphere: hills that rise or level out carry it along.
  float risen=length(rel-moonRel)-bodyR;risen*=smoothstep(.1,1.,abs(risen));
  vec3 det=camDetail+relF-p*risen,sunF=surfaceRotation*sunDir,V=-(surfaceRotation*rd);
  float footprint=footprintOf(rel),lm=log2(footprint)+4.,lp=lm-log2(bodyR);
  vec4 m1=NOISE(p,1.1,vec3(.2,.6,.4),lp);
  vec4 m2=NOISE(p,9.,vec3(4.4,1.2,7.7),lp);
  // (the hills' slope wants this octave no finer than its level ${RELIEF_SHADE_LOD.moon}: off the ground one lookup serves both)
#ifdef BODY_RELIEF
  vec4 m3=fbm3(p*75.+vec3(2.8,9.1,3.3),max(lp+6.229,${RELIEF_SHADE_LOD.moon.toFixed(1)}*reliefShade.x));
#else
  vec4 m3=NOISE(p,75.,vec3(2.8,9.1,3.3),lp);
#endif
  float mare=smoothstep(bodyPlains.x,bodyPlains.y,m1.x+(m2.x-.5)*.18);
  // Regolith is dark; the frame is exposed for it by the harsh, unfilled sunlight.
  float albedo=mix(bodyAlbedo.x,bodyAlbedo.y,mare)*(.8+.4*m2.x)*(.88+.24*m3.x);
  vec3 G=(m2.yzw*.08+m3.yzw*.2)*(1.-.6*mare);
  // The far hills' own slope: their flanks take or lose the sun, and steep ground is younger and lighter.
  vec3 pm=p;
#ifdef BODY_RELIEF
  if(vLift.x+vLift.y>0.){
    vec3 hill=reliefSlope(p,m2,m3,vLift,lp)*(1.-bodyPlains.z*mare);
    hill-=p*dot(hill,p);
    pm=normalize(p-hill*.7);
    albedo*=1.+.07*min(length(hill),1.);
  }
#endif
  float fresh=(1.-.55*mare)*bodyLoose.x;
  vec3 sunFlat=sunF-p*dot(sunF,p);
  crEye=max(length(moonRel)-bodyR,2.);
  crUp=p;crSun=sunFlat/max(length(sunFlat),1e-4);crTan=dot(sunF,p)/max(length(sunFlat),1e-4);
  G+=craters(p*3.+vec3(.3,.1,.7),bodyR/3.,footprint,albedo)*fresh;
  G+=craters(p*14.+vec3(5.7,2.3,.9),bodyR/14.,footprint,albedo)*fresh;
  G+=craters(p*65.+vec3(1.1,7.4,3.6),bodyR/65.,footprint,albedo)*bodyLoose.x;
  G+=craters(p*300.+vec3(8.2,4.9,6.3),bodyR/300.,footprint,albedo)*bodyLoose.x;
#ifdef CRATER_SHADOWS
  G+=craters(p*30.+vec3(7.7,3.5,1.6),bodyR/30.,footprint,albedo)*bodyLoose.x;
  G+=craters(p*140.+vec3(4.6,8.8,2.9),bodyR/140.,footprint,albedo)*bodyLoose.x;
#endif
  G+=craters(det*.01+vec3(.1,.7,.4),100.,footprint,albedo)*bodyLoose.x;
  G+=craters(det*.08+vec3(.6,.4,.8),12.5,footprint,albedo)*bodyLoose.x;
#ifndef GROUND_DETAIL
  G+=craters(det*.64+vec3(.9,.2,.6),1.5625,footprint,albedo)*bodyLoose.x*.7;
#endif
#if TERRAIN_OCTAVES>6
  G+=craters(p*6.5+vec3(2.2,6.1,4.3),bodyR/6.5,footprint,albedo)*fresh;
  G+=craters(p*640.+vec3(3.3,.8,2.1),bodyR/640.,footprint,albedo)*bodyLoose.x;
  G+=craters(det*.025+vec3(.5,.3,.1),40.,footprint,albedo)*bodyLoose.x;
#if !defined(GROUND_DETAIL)||GROUND_DETAIL<2
  G+=craters(det*.2+vec3(.2,.9,.5),5.,footprint,albedo)*bodyLoose.x*.85;
#endif
#ifndef GROUND_DETAIL
  G+=craters(det*1.6+vec3(.7,.6,.2),.625,footprint,albedo)*bodyLoose.x*.6;
  G+=rocks(det*.8+vec3(.4,.1,.8),1.25,footprint,albedo)*bodyLoose.y;
#endif
#endif
  vec4 r1=NOISE(det,.32,vec3(.2,.5,.9),lm);
#ifdef GROUND_DETAIL
  // The last metres from the 2D regolith tile at two scales: pits, stones and dust with their slopes,
  // crisp toward the horizon where the noise volumes smear. Hollows hold less light than the level dust.
  vec3 relB=noiseToFixed*relF,fineSlope,stoneSlope;
  groundDetailAt(noiseToFixed*p,camTile+relB);
  // The stone scale (16 m) lies turned against the fine one, so their repeats never line up in rows.
  vec4 fine=groundRelief(earthMap,.64,fineSlope),stone=groundReliefTurned(earthMap,.0625,mat2(.6,-.8,.8,.6),stoneSlope);
  // Rougher in some stretches than in others (r1, three metres across), so the tiles' repeat does not count.
  float rubble=.35+.65*smoothstep(.35,.65,r1.x);
  G+=r1.yzw*.2+(fineSlope*.5+stoneSlope*(.65*rubble))*noiseToFixed;
  albedo*=(.9+.2*r1.x)*(fine.r*2.)*mix(1.,stone.r*2.,rubble)*mix(.78,1.22,fine.a)*mix(1.,mix(.8,1.2,stone.a),rubble);
#if GROUND_DETAIL>1
  // The same tile once more at 80 m, turned the other way: its pits are craters a few metres across with
  // their rims, and filtered along the line of sight they hold to the horizon where the volumes smear.
  vec3 fieldSlope;
  vec4 field=groundReliefTurned(earthMap,.0125,mat2(.8,.6,-.6,.8),fieldSlope);
  // (both fade where the eye is close enough to see their texels: a blurred pit is a smudge)
  float fieldW=mix(.4,1.,smoothstep(.006,.05,footprint)),reachW=mix(.25,1.,smoothstep(.05,.4,footprint));
  G+=(fieldSlope*(1.1*fieldW))*noiseToFixed;
  albedo*=mix(1.,mix(.86,1.14,field.a)*(.5+field.r),fieldW);
  // And at 640 m for the plain's far reaches: craters tens of metres across, as far as the hills.
  vec4 reach=groundRelief(earthMap,.0015625,fieldSlope);
  G+=(fieldSlope*(1.3*reachW))*noiseToFixed;
  albedo*=mix(1.,mix(.9,1.1,reach.a),reachW);
#endif
#else
  G+=rocks(det*3.2+vec3(.6,.7,.3),.3125,footprint,albedo)*bodyLoose.y;
  vec4 r2=NOISE(det,2.56,vec3(.8,.1,.3),lm);
  vec4 r3=NOISE(det,20.48,vec3(.5,.9,.2),lm);
  G+=r1.yzw*.2+r2.yzw*.2+r3.yzw*.18;
  albedo*=(.88+.24*r1.x)*(.88+.24*r2.x)*(.85+.3*smoothstep(.3,.7,r3.x));
#endif
  vec3 Gt=G-p*dot(G,p),N=normalize(p-Gt);
  // The sun on a slope, left linear in the slope: relief finer than a pixel then averages to the light
  // of the level ground, so the surface keeps its brightness as the detail fades with distance (with a
  // normalised normal the near ground came out darker than the hills behind it: a seam at the horizon).
  float level=dot(pm,sunF);
  N=normalize(pm-Gt);
  float lit=level-dot(Gt,sunF);
  // (a soft floor: slopes turned past the sun fade into shade instead of cutting to black specks)
  float ndl=min(.5*(lit+sqrt(lit*lit+.012)),1.4)*smoothstep(-.015,.03,dot(p,sunF));
  // The view angle of the ground as a whole, not of each grain: taken from the detailed normal the near
  // ground came out darker than the smooth distance (a step in brightness where the detail fades).
  float ndv=max(dot(pm,V),.05);
  float shadow=1.;
#if defined(USE_SHADOWMAP)&&NUM_DIR_LIGHT_SHADOWS>0
  if(receiveShadow){
    DirectionalLightShadow ls=directionalLightShadows[0];
    shadow=getShadow(directionalShadowMap[0],ls.shadowMapSize,ls.shadowIntensity,ls.shadowBias,ls.shadowRadius,vDirectionalShadowCoord[0]);
  }
#endif
  float diffuse=mix(ndl,2.*ndl/(ndl+ndv),.3);
  float surge=1.+.5*exp(-sqrt(2.*max(1.-dot(sunF,V),0.))/.11);
  vec3 tint=mix(mix(bodyTintA,bodyTintB,m2.x),bodyTintC.rgb,bodyTintC.a*mare);
  vec3 colour=albedo*tint*SUN_L*lookGain.x*diffuse*surge*shadow;
  // The planet's light: a faint blue fill, strongest when the planet is full in the Moon's sky.
  vec3 toPlanet=normalize(planetRel-rel);
  colour+=albedo*vec3(.5,.7,1.)*(.012*(1.-dot(sunDir,toPlanet))*max(dot(N,surfaceRotation*toPlanet),0.)+.0015);
  // An eye used to the dark: from orbit the night side is a dim ground under the craft, not a hole in the
  // stars. It gives way to the sun as that grows.
  float sunned=SUN_L*lookGain.x*.5*(level+sqrt(level*level+.012))*smoothstep(-.015,.03,dot(p,sunF));
  colour+=albedo*vec3(.6,.74,1.)*(beside(.22,sunned)*(.35+.65*max(dot(N,V),0.)));
  vec3 trans,haze=scatter(-planetRel,rd,dist,sunDir,trans);
  // (Azuki's moons, seen from under its dust.)
  outgoingLight=(colour*trans+haze*skyGain)*throughDust.w+throughDust.rgb;
}
`;

/**
 * Distance from the craft and from the eye at which the Moon's plain begins to rise into low swells
 * (full at 3.5 times that). Visual only, like the hills: 0 here switches them off.
 */
export const MOON_SWELL_FROM = 400;
/** The numbers of the body that is drawn (flight-scenery.ts airlessUniforms), for both stages. */
const airlessParsGLSL = `
uniform float bodyR;uniform vec3 bodyHills,bodySwells,bodyPlains;
`;

/** One scale of craters, and of rocks; declared for the Moon's shader only. */
export const craterGLSL = `${airlessParsGLSL}
uniform vec2 bodyAlbedo,bodyLoose;uniform vec3 bodyTintA,bodyTintB;uniform vec4 bodyTintC;
// The sun's direction along the ground (unit, noise frame) and the tangent of its height: set before craters().
vec3 crSun,crUp;float crTan,crEye;
// What is left of the light an eye used to the dark sees by night, beside the sun's on level ground: the two together
// never fall below the night's. (Taken away by the height of the sun it was gone before the sun had come, and a black
// belt ran round every moon between day and night.)
float beside(float night,float sun){return night*night/(night+max(sun,0.));}
#ifdef GROUND_DETAIL
// A relief tile laid turned by r (a rotation whose rows are 3-4-5 fractions: the tile still wraps with the
// detail origin if its size divides 640 m), and its slope in body-fixed axes.
vec4 groundReliefTurned(sampler2D t,float k,mat2 r,out vec3 slope){
  vec4 c=vec4(0.),s;slope=vec3(0.);vec2 g;mat2 rk=r*k;
  if(gdW.y>0.){s=textureGrad(t,rk*gdP.xz,rk*gdX.xz,rk*gdY.xz);c+=gdW.y*s;g=(s.gb-.5)*r;slope+=gdW.y*vec3(g.x,0.,g.y);}
  if(gdW.x>0.){s=textureGrad(t,rk*gdP.zy,rk*gdX.zy,rk*gdY.zy);c+=gdW.x*s;g=(s.gb-.5)*r;slope+=gdW.x*vec3(0.,g.y,g.x);}
  if(gdW.z>0.){s=textureGrad(t,rk*gdP.xy,rk*gdX.xy,rk*gdY.xy);c+=gdW.z*s;g=(s.gb-.5)*r;slope+=gdW.z*vec3(g.x,g.y,0.);}
  slope*=${(2 * RELIEF_SLOPE_RANGE).toFixed(1)};
  return c;
}
#endif
uniform highp sampler3D craterMap;
// The crater of the cell u lies in: its centre and its random number (sky-noise.ts craterTable).
vec4 craterAt(vec3 cell){return texelFetch(craterMap,ivec3(cell)&15,0);}
// u in cells of size cellM metres. Returns the slope to add and brightens the ejecta of young craters.
// Set crUp (the ground's own up) and crEye (the eye's height in metres) before.
vec3 craters(vec3 u,float cellM,float footprint,inout float albedo){
  float size=footprint/cellM;
  if(size>=.3)return vec3(0.);
  vec3 cell=floor(u);
  vec4 c=craterAt(cell);
  float id=c.w;
  if(id<.18)return vec3(0.);
  // From the centre along the ground, and how far the ground passes from it: everything of a crater keeps
  // to a quarter cell of its centre, so one that lies off the ground is smaller.
  vec3 v=u-cell-c.xyz;float off=dot(v,crUp);
  float reach2=.0625-off*off;
  if(reach2<=.004)return vec3(0.);
  v-=crUp*off;
  float d2=dot(v,v);
  if(d2>=reach2)return vec3(0.);
  float reach=sqrt(reach2),d=sqrt(d2),vary=fract(id*7.31+dot(c.xyz,vec3(3.7,5.3,2.9)));
  float rad=min(mix(.055,.2,vary),.76*reach),pixel=size/rad;
  float w=1.-smoothstep(.55,1.5,pixel);
  if(w<=0.)return vec3(0.);
  vec3 vh=v/max(d,1e-5);
  // The ground is level under all this. From within a crater far wider than the eye is high it shows, most of
  // all where a rim that is not there throws its shadow: those keep little more than their outline.
  float drawn=1.-smoothstep(4.,14.,rad*cellM/crEye);
  // No two rims are alike: drawn out one way, with a corner or two; and seen close, slumped here and there.
  vec3 seed=fract(c.zxy*vec3(17.3,23.9,31.1)+id*5.7)-.5;
  float e=dot(vh,normalize(seed+1e-3)),g=dot(vh,normalize(seed.yzx-seed.zxy*.7+1e-3));
  float rim=1.+.09*(e*e-.4)+.05*(4.*g*g*g-3.*g);
  vec3 slump=vec3(0.);
#ifdef CRATER_SHADOWS
  float near=1.-smoothstep(.04,.14,pixel);
  if(near>0.){
    vec4 rough=fbm3(v*(1.1/rad)+seed*40.,max(log2(pixel)+4.,1.));
    rim+=near*(rough.x-.5)*.2;
    slump=rough.yzw*(near*.14);
  }
#endif
  float x=d/(rad*rim);
  // The old ones are shallow, their lips worn down; the young lie in a bright blanket of ejecta.
  float young=smoothstep(.55,.8,id),deep=.5+.5*fract(id*11.3+.4*vary);
  deep=max(deep,young);
  float present=w*(1.-smoothstep(.72,1.,d/reach));
  // A bowl with a floor, steepest under a raised lip, and an ejecta blanket falling away outside it: steep
  // enough that a low sun leaves the wall facing away from it in the dark. The lip is as sharp as a pixel lets it.
  float soft=.6*min(pixel,1.)+.16*(1.-deep);
  // (Outside it falls half as steeply as the wall within rises: as steep as that, more of the crater stood above the
  // plain than lay below it, and it was taken for a mound lit from the wrong side. tools/relief-probe.mjs.)
  float slope=mix(x*(.7+1.4*x),-1.*exp(-max(x-1.,0.)*3.5),smoothstep(.9-soft,1.07+soft,x));
  albedo*=1.+present*(young*.24*exp(-max(x-1.,0.)*1.6)-.16*(1.-smoothstep(.4,1.,x)));
  // The rim's shadow in the bowl: from here toward the sun the rim stands (1 - x²) of the bowl's depth
  // (a little under half its radius when fresh) higher, t radii away. Long crescents under a low sun, a sliver under a high one.
#ifdef CRATER_SHADOWS
  if(x<1.){
    float os=dot(vh,crSun)*x,t=-os+sqrt(max(os*os+1.-x*x,0.));
    albedo*=1.-.8*present*drawn*smoothstep(crTan*.8,crTan*1.5,.46*deep*(1.-x*x)/max(t,1e-3));
  }
#endif
  // Rays of bright ejecta from the youngest.
  if(present*step(.82,id)>0.&&x>.9)albedo*=1.+present*.5*smoothstep(.56,.75,fbm3(vh*2.6+id*31.,0.).x)*exp(-(x-1.)*.7);
  return (vh*(slope*.56*deep*mix(.3,1.,drawn))+slump*drawn*(1.-smoothstep(1.,1.6,x)))*present;
}
// Rocks: small domes in the same cells, dark on the side away from the sun.
vec3 rocks(vec3 u,float cellM,float footprint,inout float albedo){
  float w=1.-smoothstep(.06,.25,footprint/cellM);
  if(w<=0.)return vec3(0.);
  vec3 cell=floor(u);vec4 c=craterAt(cell);vec3 v=u-cell-c.xyz;
  float id=fract(c.w*3.7),d=length(v),rad=mix(.03,.11,id*id),x=d/rad,present=step(.45,id)*w*(1.-smoothstep(.8,1.,x));
  albedo*=1.-present*.25;
  return v/max(d,1e-4)*(-2.2*x*present);
}
`;

export const skyVertexGLSL =
  'varying vec3 direction;void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);\n#ifdef SKY_LAST\ngl_Position.z=SKY_LAST;\n#endif\n}';

export const milkyWayGLSL = `
// The Milky Way: a narrow bright lane with dust in it inside a much fainter wide one, brighter toward the
// galaxy's centre. It fades to nothing before it is left out, so it has no edge.
vec3 milkyWay(vec3 d){
  float lat=dot(d,vec3(.4122,.3533,-.8398)),wide=exp(-lat*lat*13.),fade=smoothstep(.03,.2,wide);
  if(fade<=0.)return vec3(0.);
  vec4 n=fbm3(d*4.6+vec3(1.7,9.2,4.1),0.),m=fbm3(d*33.+vec3(6.1,2.5,8.8),1.);
  float lane=exp(-lat*lat*75.),toCentre=.5+.5*dot(d,vec3(.8977,0.,.4406));
  float dust=smoothstep(.42,.66,n.x*.5+m.x*.5)*exp(-lat*lat*110.);
  float glow=(lane*(.3+.7*m.x)*(.55+.45*n.x)+.16*wide*(.3+.7*n.x))*(.3+.7*toCentre*toCentre)*(1.-.7*dust);
  return vec3(.8,.87,1.)*(glow*fade*.05);
}
`;
/**
 * The sky dome. Rays that meet the ground are left black (the surface draws there; the dome is drawn
 * after the scene and only where it shows, see skyMaterial, so this is a second guard and no longer the
 * saving it was while the dome was painted over); with ENV_PASS (the environment map of the craft) the
 * ground is filled with a flat lit colour instead.
 */
export const skyFragmentGLSL = `
varying vec3 direction;
uniform vec3 sunDir,up,planetRel,moonRel,waterColor,hazeColor;uniform vec4 moonGlow;
uniform float air,day,waterDepth,starVis,skyTime,skyGain,hazeDensity;
// Near a body with dusty air: the eye's height over its ball, the ball's radius (0: no such air near).
uniform vec2 redAir;
${redAirGLSL}${redSkyGLSL}${milkyWayGLSL}void main(){
  vec3 d=normalize(direction),o=-planetRel,colour,sunDisc=vec3(0.);
  float pixelAngle=footprintOf(d);
  if(waterDepth>0.){
    colour=waterVolume(d,up,sunDir,waterColor,waterDepth,day,skyTime);
#ifdef ENV_PASS
    // Light under water comes from everywhere; the craft would be a silhouette in the volume's own colour.
    colour=colour*2.5+dot(colour,vec3(.5));
#endif
  }else{
    float b=dot(o,d),ro=length(o);vec3 perp=o-d*b;float i2=dot(perp,perp);
    bool ground=ro>=RP&&b<0.&&i2<RP*RP;
#ifndef ENV_PASS
    // The meshes' silhouettes sag a little inside the true sphere: keep marching for rays that graze it.
    if(ground&&i2<(RP-2500.)*(RP-2500.)){gl_FragColor=vec4(0.,0.,0.,1.);return;}
#endif
    float tmax=ground?-b-sqrt(RP*RP-i2):1e9;
    vec3 trans;colour=scatter(o,d,tmax,sunDir,trans)*skyGain;
#ifdef ENV_PASS
    vec3 om=-moonRel;float bm=dot(om,d);vec3 pm=om-d*bm;float im=moonGlow.w-dot(pm,pm);
    if(bm<0.&&im>0.){
      // The Moon's lit ground is what fills the craft's shadows there.
      colour=moonGlow.rgb*SUN_L*max(dot(normalize(om+d*(-bm-sqrt(im))),sunDir),0.);
    }else
#endif
    if(ground){
      vec3 n=normalize(o+d*tmax);float mu=dot(n,sunDir);
      colour+=trans*vec3(.2,.2,.15)*(pow(sunTransmittance(RP,mu),vec3(.6))*SUN_L*max(mu,0.)+skyAmbient(mu)*2.+vec3(.012,.017,.028));
#ifdef ENV_PASS
      // Close to the ground a craft does not mirror an open plain. Trees and buildings stand dark along the
      // horizon, and underneath lie its own shadow and the pad: without them bare metal in the shade showed
      // one pale even colour, like clay.
      float low=1.-smoothstep(60.,2500.,ro-RP),down=-dot(d,o/ro);
      colour*=1.-low*(.62*(1.-smoothstep(.03,.2,down))+.55*smoothstep(.6,.95,down));
#endif
    }else{
#ifdef ENV_PASS
      colour*=1.-.5*(1.-smoothstep(60.,2500.,ro-RP))*(1.-smoothstep(.02,.09,dot(d,o/ro)));
#endif
      float s=max(dot(d,sunDir),0.);
#ifndef ENV_PASS
      // The disc is clamped far below the sun's real radiance: bloom carries the glare.
      float disc=smoothstep(.99995,.999972,s);
      colour+=trans*vec3(1.,.95,.86)*(pow(s,2600.)*2.2+pow(s,220.)*.1);
      // Kept out of the roll-off below, which would flatten it into the glow round it.
      sunDisc=trans*vec3(1.,.95,.86)*(disc*(9.+4.*smoothstep(.99997,1.,s)));
      if(starVis>0.)colour+=trans*milkyWay(d)*starVis;
#endif
#ifdef CLOUDS
      float near=0.;
#ifdef CLOUD_PASS
      near=cloudPass;
      if(near>0.){
        vec4 c=cloudBufferAt(d);
        colour=colour*(1.-c.a*near)+c.rgb*near;
        sunDisc*=1.-c.a*near;
      }
#endif
      float h2=RC*RC-i2;
      if(h2>0.&&near<1.){
        float tc=ro<RC?-b+sqrt(h2):b<0.?-b-sqrt(h2):-1.;
        if(tc>0.){
          vec4 c=cloudLayer(o+d*tc,d,sunDir,ro<RC?1.:0.,pixelAngle*tc/RC);
          vec3 ct=segmentTransmittance(o,d,tc);
          float facing=abs(dot(d,normalize(o+d*tc)));
          float veil=c.a*(1.-near)*smoothstep(20.,300.,abs(ro-RC))*smoothstep(.0,ro<RC?.06:.22,facing);
          colour=mix(colour,c.rgb*ct+colour*(1.-ct),veil);
          sunDisc*=1.-veil;
        }
      }
#endif
    }
    if(redAir.y>0.){
      vec3 upA=normalize(-moonRel);float m=dot(d,upA);
#ifdef ENV_PASS
      if(m>-.02)
#endif
      {
        // Seen from above it is the air over the edge that shines, by the hour it has there.
        if(m<0.)upA=normalize(upA-d*m);
        vec3 through=dustSun(dot(upA,sunDir),redAir.x);
        float veil=dustSky(m,redAir.x,redAir.y);
        sunDisc*=through;
        colour=mix(colour,dustGlow(d,upA)*SUN_L*DUST_LIGHT,veil);
      }
    }
#ifndef ENV_PASS
    // The sky sinks into the same low haze the ground fades to, so the two meet softly.
    // (straight up the two are one direction, and their product may round to more than 1: a negative base, and
    // the zenith's pixel is not a number. One such pixel in the mirrored surroundings blackened every craft.)
    float low=max(1.-abs(dot(d,normalize(o))),0.);
    colour=mix(colour,hazeColor,min(hazeDensity*4500.,1.)*pow(low,30.)*.65);
#endif
  }
  // The glow round a low sun would clip to white: above sunlit-white level the sky rolls off, keeping its hue.
  float knee=1.1,span=2.2;
#ifndef ENV_PASS
  // A low sun reddens what it lights more than this thin air does by itself, and its glow is held
  // further down, so that dusk is a band of colour round the sun and not a cream wash.
  float dusk=(1.-smoothstep(.02,.3,dot(up,sunDir)))*step(waterDepth,0.)*air;
  if(dusk>0.){
    vec3 warm=pow(sunTransmittance(length(o),dot(up,sunDir)),vec3(1.4));
    float glow=max(dot(d,sunDir),0.);
    colour*=mix(vec3(1.),warm/max(warm.r,1e-3),dusk*(.1+.7*glow*glow));
    knee-=.35*dusk;span-=1.3*dusk;
  }
#endif
  float peak=max(max(colour.r,colour.g),colour.b);
  if(peak>knee)colour*=(knee+(peak-knee)/(1.+(peak-knee)/span))/peak;
  colour+=sunDisc;
  gl_FragColor=vec4(colour,1.);
#if !defined(ENV_PASS)&&!defined(TONE_MAPPING)
  // Tells the last pass that this is sky (render-pipeline.ts, toeShare). What is drawn over it covers this too.
  gl_FragColor.a=0.;
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * The surface caps' mesh (flight-world.ts builds it, the relief below reads its spacing): rings round the
 * craft that widen with distance, `CAP_SPOKES` vertices to a ring. Out to CAP_FINE_FROM metres, where
 * nothing is displaced, a ring is CAP_COARSE_GROWTH of its distance wider than the last; from there
 * CAP_GROWTH, as wide as its vertices are apart, and never wider than CAP_RING_MAX metres.
 */
export const CAP_SPOKES = 144,
  CAP_FINE_FROM = 400,
  CAP_COARSE_GROWTH = 0.09,
  CAP_GROWTH = 0.045,
  CAP_RING_MAX = 5000;
/**
 * Distant relief, in the vertex shader of the surface caps only. Physics is a smooth sphere, so nothing a
 * craft can touch may move: the hills are multiplied by a factor that is 0 within 4 km of the craft (the
 * cap's centre) and of the eye and 1 from 9 km. Hills therefore flatten as you approach them. That is the
 * accepted trade-off for a horizon that is not a ruler line. The sea stays level.
 *
 * The cap travels with the craft, so its vertices slide over the ground: whatever of the height field is
 * finer than their spacing would come out different in every frame, and from orbit, at 2 km a second, the
 * mountains heaved. A vertex therefore reads the noise at the mip level of its own spacing (`lod`: log2 of
 * the spacing in the texels of a lookup at one cell per radius, see reliefVertexGLSL), and the mesh carries
 * only the shapes it can hold still. The fragment's normal takes the hills' slope per pixel, from the same
 * field in the body's own frame (planetReliefSlopeGLSL, moonReliefSlopeGLSL): it cannot move against the ground.
 */
export const reliefParsGLSL = (
  planet: boolean,
  slopes: boolean,
  ice = false
): string => `${planet ? '' : airlessParsGLSL}${ice ? iceReliefGLSL : ''}
uniform mat3 surfaceRotation,noiseToFixed;uniform vec3 planetRel,moonRel,patchDir;uniform float reliefLod;uniform vec4 reliefNear;uniform vec3 reliefShade;uniform highp sampler3D noiseA;
// x: how much of the hills stands at this vertex (before the shore takes its share), y: how much of the
// Moon's swells the fragment is to shade.
${slopes ? 'varying vec2 vLift;' : ''}
${
  planet
    ? ''
    : `// The plains lie level where the body has them so: the same field as the fragment's dark ground.
float hilly(vec3 p,float b,float lod){
  if(bodyPlains.z<=0.)return 1.;
  return 1.-bodyPlains.z*smoothstep(bodyPlains.x,bodyPlains.y,textureLod(noiseA,(p*1.1+vec3(.2,.6,.4))*.125,max(lod+.138,0.)).x+(b-.5)*.18);
}`
}
float reliefHeight(vec3 p,float lod){
${
  planet
    ? `  vec4 a=textureLod(noiseA,(p*1.43+vec3(.31,.77,.12))*.125,max(lod+.516,0.)),b=textureLod(noiseA,(p*11.7+vec3(3.1,7.9,1.7))*.125,max(lod+3.548,0.));
  vec4 c=textureLod(noiseA,(p*95.+vec3(8.3,2.2,5.9))*.125,max(lod+6.570,1.)),d=textureLod(noiseA,(p*330.+vec3(1.7,5.2,3.9))*.125,max(lod+8.366,1.));
  float mount=smoothstep(.57,.72,a.x*.5+b.x*.3+c.x*.14+.03);
  return 2400.*mount*mount*(.5+c.x)+(300.*smoothstep(.4,.8,c.x)+90.*d.x)*(.4+1.2*b.x);`
    : `  vec4 b=textureLod(noiseA,(p*9.+vec3(4.4,1.2,7.7))*.125,max(lod+3.170,0.)),c=textureLod(noiseA,(p*75.+vec3(2.8,9.1,3.3))*.125,max(lod+6.229,0.));
  vec4 d=textureLod(noiseA,(p*260.+vec3(6.3,2.9,4.1))*.125,max(lod+8.022,1.));
  float high=bodyHills.x*smoothstep(.4,.8,b.x)+bodyHills.y*c.x+bodyHills.z*d.x;
${
  ice
    ? '  vec4 a=textureLod(noiseA,(p*1.1+vec3(.2,.6,.4))*.125,max(lod+.138,0.));\n  return high*hilly(p,b.x,lod)+iceRidge(p,a,b,c.x);'
    : '  return high*hilly(p,b.x,lod);'
}
}
// Low swells nearer than the hills (the Moon only: nothing is built there): from MOON_SWELL_FROM metres
// they lift the plain's horizon out of its ruler line. Like the hills they flatten as one approaches.
float swellHeight(vec3 p,float lod){
  vec4 d=textureLod(noiseA,(p*260.+vec3(6.3,2.9,4.1))*.125,max(lod+8.022,0.)),e=textureLod(noiseA,(p*1100.+vec3(1.3,7.7,5.2))*.125,max(lod+10.103,0.));
  float high=bodySwells.x*d.x+bodySwells.y*e.x;
  return bodyPlains.z>0.?high*hilly(p,textureLod(noiseA,(p*9.+vec3(4.4,1.2,7.7))*.125,max(lod+3.170,0.)).x,lod):high;`
}
}
`;
/**
 * \`slopes\`: also hand the fragment the weights of the hills and, on the Moon, of the near swells, for its
 * normal. Left out on \`low\`, whose far ground shades as level and whose Moon has no swells.
 */
const planetReliefVertexGLSL = (slopes: boolean): string => `
#define RELIEF_RADIUS 600000.
{
  vec3 relV=transpose(mat3(viewMatrix))*mvPosition.xyz;
  float fromCraftV=length(position.xz),reachV=min(fromCraftV,length(relV));
  float lift=smoothstep(4000.,9000.,reachV);
  // The mesh's spacing here (the wider of ring and spoke) and the mip level that goes with it.
  float spacingV=max(min(fromCraftV*${CAP_GROWTH.toFixed(4)},${CAP_RING_MAX.toFixed(1)}),fromCraftV*${((2 * Math.PI) / CAP_SPOKES).toFixed(5)});
  float lodV=log2(max(spacingV,1.)*(16./RELIEF_RADIUS))+${RELIEF_LOD_BIAS.toFixed(1)};
${slopes ? '  vLift=vec2(0.);' : ''}
  if(lift>0.){
    vec3 upV=normalize(relV-planetRel),pV=surfaceRotation*upV;
${slopes ? '    vLift.x=lift;' : ''}
    // No hills at the shore: they rise over the first kilometres inland (over more where the mesh is
    // coarser than that, and from a coast drawn no finer than the mesh).
    vec3 slopeV,fixedV=noiseToFixed*pV;float fieldV=coastField(fixedV,max(.0015,spacingV/RELIEF_RADIUS),slopeV);
    slopeV-=fixedV*dot(slopeV,fixedV);
    lift*=smoothstep(150.,max(3500.,1.5*spacingV),-fieldV*600000./max(length(slopeV),3e4));
    mvPosition.xyz+=mat3(viewMatrix)*upV*(reliefHeight(pV,lodV)*lift);
    gl_Position=projectionMatrix*mvPosition;
  }
}
`;
/**
 * The Moon's hills. A cap that travels with the craft cannot hold them still (its vertices slide over the
 * ground), and the ramp that keeps the plain under the craft level travelled with it: the hills ahead sank as
 * one came near and rose again behind. So the cap draws them only from close to the ground and the standing
 * mesh of body-ground.ts (`ground`: its vertices are fixed on the Moon) everything else, and the ramp lets go
 * of them with the craft's height. Per frame (setMoonRelief in flight-scenery.ts):
 *  - reliefNear.x: how much of the hills stands even where the ramp would have none: 0 on the ground, all
 *    from a few kilometres up.
 *  - reliefNear.y: metres taken off the hills before the ramp: the broad highland under a craft near the
 *    ground, so that it does not have to sink away as the craft comes down on it.
 *  - reliefNear.z: metres taken off everything: the hills' mean height, for as much of them as stands under
 *    the craft, which leaves the ground there where the altimeter has it.
 *    (Both move the Moon as a whole, which looks like nothing but a slightly different rate of climb.)
 *  - reliefNear.w fades out the shapes that only the cap can carry, before the standing mesh takes over.
 *  - reliefShade.x: how far the shading has let go of the ramp; reliefShade.y: how much of the swells it shades.
 *  - reliefShade.z: reliefNear.y for the hills beyond the ramp. It goes back to 0 over the last kilometre, so
 *    that who stands in the highlands has them round his horizon.
 */
const moonReliefVertexGLSL = (slopes: boolean, ground: boolean): string =>
  ground
    ? `
{
  float liftV,sideV;
  vec3 atV=groundPoint(position,liftV);
  // On its way to the next coarser subdivision a vertex slides to where that one's edge will pass.
  if(groundFold>0.&&fold!=vec3(0.))
    atV=mix(atV,.5*(groundPoint(position+fold,sideV)+groundPoint(position-fold,sideV)),groundFold);
${slopes ? '  vLift=vec2(mix(liftV,1.,reliefShade.x),reliefShade.x*reliefShade.y);' : ''}
  mvPosition.xyz=mat3(viewMatrix)*atV;
  gl_Position=projectionMatrix*mvPosition;
}
`
    : `
#define RELIEF_RADIUS bodyR
{
  vec3 relV=transpose(mat3(viewMatrix))*mvPosition.xyz,upV=normalize(relV-moonRel);
  float fromCraftV=length(position.xz);
  // The mesh's spacing here (the wider of ring and spoke) and the mip level that goes with it.
  float spacingV=max(min(fromCraftV*${CAP_GROWTH.toFixed(4)},${CAP_RING_MAX.toFixed(1)}),fromCraftV*${((2 * Math.PI) / CAP_SPOKES).toFixed(5)});
  float lodV=log2(max(spacingV,1.)*(16./RELIEF_RADIUS))+${RELIEF_LOD_BIAS.toFixed(1)};
  float reachV=min(fromCraftV,length(relV)),lift=smoothstep(4000.,9000.,reachV);
  vec3 pV=surfaceRotation*upV;
  // (what stands under the craft, and what beyond the ramp)
  float innerV=reliefNear.x*(1.-lift),standV=innerV+lift,highV=-reliefNear.z;
  if(standV>0.)highV+=standV*reliefHeight(pV,mix(lodV,reliefLod,reliefNear.w))-innerV*reliefNear.y-lift*reliefShade.z;
${
  slopes
    ? `  float swellV=smoothstep(${MOON_SWELL_FROM.toFixed(1)},${(MOON_SWELL_FROM * 3.5).toFixed(1)},reachV);
  // (close to the ground the fragment shades them only where the mesh still holds their broader octave)
  vLift=vec2(mix(lift,1.,reliefShade.x),mix(swellV*(1.-smoothstep(2.,4.,lodV+8.022)),1.,reliefShade.x)*reliefShade.y);
  swellV=mix(mix(reliefNear.x,1.,swellV),standV,reliefNear.w);
  if(swellV>0.)highV+=swellV*mix(swellHeight(pV,lodV),bodySwells.z,reliefNear.w);`
    : ''
}
  mvPosition.xyz+=mat3(viewMatrix)*upV*highV;
  gl_Position=projectionMatrix*mvPosition;
}
`;
/**
 * The standing ground's own declarations (body-ground.ts): a patch's corners, a vertex' place between them
 * (`position`, barycentric) and the way to its neighbours on the coarser mesh' edge; and where such a place
 * lies from the eye, in the world's axes. Needs reliefParsGLSL.
 */
export const moonGroundParsGLSL = (slopes: boolean): string => `
attribute vec3 cornerA,cornerB,cornerC,fold;
uniform float groundFold,groundCut;
vec3 groundPoint(vec3 at,out float lift){
  // (from the Moon's centre as the eye has it: in the world's coordinates a float is a metre wide here)
  vec3 up=normalize(mat3(modelMatrix)*(cornerA*at.x+cornerB*at.y+cornerC*at.z)),rel=moonRel+up*bodyR;
  lift=smoothstep(4000.,9000.,min(length(up-patchDir)*bodyR,length(rel)));
  float inner=reliefNear.x*(1.-lift),stand=inner+lift;
  // Under the cap, which reaches to groundCut metres from the craft, the ground is drawn out of its way (not
  // cut out: with a discard the GPU could no longer reject hidden pixels before it shades them; with a
  // logarithmic depth buffer it never could, and there it is cut: moonGroundCutGLSL).
  float under=300.*(1.-smoothstep(groundCut-1400.,groundCut-600.,length(up-patchDir)*bodyR));
  return rel+up*(-under+stand*(reliefHeight(surfaceRotation*up,reliefLod)${slopes ? '+bodySwells.z' : ''})-inner*reliefNear.y-lift*reliefShade.z-reliefNear.z);
}
`;
export const reliefVertexGLSL = (planet: boolean, slopes: boolean, ground = false): string =>
  planet ? planetReliefVertexGLSL(slopes) : moonReliefVertexGLSL(slopes, ground);
/** First thing in the fragment shader of the standing ground with a logarithmic depth buffer: nothing where the cap covers it. */
export const moonGroundCutGLSL = `
  if(length(normalize(transpose(mat3(viewMatrix))*(-vViewPosition)-moonRel)-patchDir)*bodyR<groundCut-600.)discard;
`;
/**
 * The slope of the same hills for the fragment's normal (rise per metre in the noise frame, pointing
 * uphill), from the gradients the noise volume stores: worked out per pixel in the body's own frame, so the
 * shading stays on the ground while the cap slides under it (slopes handed over by the vertices heaved with
 * them). \`p\` is the unit direction in the noise frame, \`lp\` the pixel's mip level for a lookup at one
 * cell per radius. The finest octave (330 cells per radius on the planet, 260 on the Moon) is left out: it
 * is a few degrees of slope, and the ground's own detail shades at that scale already. \`a\` (planet) and
 * \`b\`, \`c\` (Moon) are lookups the bodies' shaders have made already: n1; m2 and m3.
 */
export const planetReliefSlopeGLSL = `
vec3 reliefSlope(vec3 p,vec4 a,float lp){
  vec4 b=fbm3(p*11.7+vec3(3.1,7.9,1.7),max(lp+3.548,0.)),c=fbm3(p*95.+vec3(8.3,2.2,5.9),max(lp+6.570,${RELIEF_SHADE_LOD.planet.toFixed(1)}));
  float t=clamp((a.x*.5+b.x*.3+c.x*.14-.54)/.15,0.,1.),mount=t*t*(3.-2.*t);
  float u=clamp((c.x-.4)/.4,0.,1.);
  vec3 ga=a.yzw*1.43,gb=b.yzw*11.7,gc=c.yzw*95.;
  return (2400.*(2.*mount*(6.*t*(1.-t)/.15)*(.5+c.x)*(.5*ga+.3*gb+.14*gc)+mount*mount*gc)
    +300.*(6.*u*(1.-u)/.4)*gc*(.4+1.2*b.x)+(300.*u*u*(3.-2.*u)+45.)*1.2*gb)/600000.;
}
`;
export const moonReliefSlopeGLSL = `
uniform vec3 reliefShade;
// (At a texel to a pixel the volume misses every cache: the ice moon, which has more to draw, reads a level on.)
#ifdef ICE_GROUND
#define SWELL_LOD(l) max((l)+clamp(l,0.,1.),0.)
#else
#define SWELL_LOD(l) max(l,0.)
#endif
vec3 reliefSlope(vec3 p,vec4 b,vec4 c,vec2 lift,float lp){
  if(reliefShade.x<1.)c=fbm3(p*75.+vec3(2.8,9.1,3.3),max(lp+6.229,${RELIEF_SHADE_LOD.moon.toFixed(1)}));
  float u=clamp((b.x-.4)/.4,0.,1.);
  vec3 slope=lift.x*(bodyHills.x*(6.*u*(1.-u)/.4)*9.*b.yzw+bodyHills.y*75.*c.yzw);
  // The near swells, as far as a pixel tells them apart.
  if(lift.y>0.&&lp<-3.)slope+=lift.y*(bodySwells.x*260.*fbm3(p*260.+vec3(6.3,2.9,4.1),SWELL_LOD(lp+8.022)).yzw+bodySwells.y*1100.*fbm3(p*1100.+vec3(1.3,7.7,5.2),SWELL_LOD(lp+10.103)).yzw);
  return slope/bodyR;
}
`;

// The clouded planet as one sees it: thin haze, a closed deck of cloud, and under it murk down to a dim, hot ground.
// Everything is one picture painted by direction, without marching: each layer is even, so the haze along a line of
// sight has a formula; and where nothing can be seen nothing is worked out. Over the cloud its ball (cloud-ground.ts)
// and the dome share these functions; from just above it down to the ground the dome paints all there is.
//  - The top of the cloud is long swells with heaps on them, found for each ray by a few steps toward it.
//  - Inside, shreds of cloud at three distances rush past, drawn out along the fall: nothing else tells that one moves.
//  - The ground under it is the ball the physics has; what a craft shades of it is painted too: no sun casts it.
import {OBORO_PLAIN} from './oboro-ground.js';
import type {RenderTier} from './render-quality.js';

/** Metres over the ball: the foot and the top of the cloud. */
export const CLOUD = {foot: 30000, top: 38000};
/** From this height down the dome paints everything and the cloud's ball is not drawn. */
export const CLOUD_ALONE = CLOUD.top + 600;
/** A thin torn layer in the murk between the cloud and the ground (m). */
export const SCUD = {middle: 17500, half: 650};
/** From here down the ground is a mesh of its own; the murk hides what little it differs from the painted one. */
export const CLOUD_GROUND_FROM = 26000;
/** The wrap of the eye's place (m): every scale below divides it. */
export const CLOUD_WRAP = 409600,
  CLOUD_NEAR = 1600;
type Color = [number, number, number];
const clamp = (v: number): number => Math.min(1, Math.max(0, v)),
  ramp = (v: number, from: number, to: number): number => {
    const t = clamp((v - from) / (to - from));
    return t * t * (3 - 2 * t);
  },
  mix = (a: Color, b: Color, t: number): Color => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
const ABOVE: Color = [1, 0.95, 0.82],
  AMBER: Color = [0.95, 0.66, 0.32],
  DEEP: Color = [0.36, 0.165, 0.05];
/** The colour of the daylight that has come down to a height: white above, yellow in the cloud, dim orange at the ground. */
export function cloudDaylight(high: number): Color {
  const inside = clamp((CLOUD.top - high) / (CLOUD.top - CLOUD.foot)),
    under = clamp((CLOUD.foot - high) / CLOUD.foot),
    dim = 1 - 0.38 * inside,
    [r, g, b] = mix(ABOVE, AMBER, ramp(inside, 0, 1));
  return mix([r * dim, g * dim, b * dim], DEEP, under ** 0.7);
}
/** Share of the sun's own light that comes through to a height. */
export const cloudSun = (high: number): number => Math.exp(-Math.max(0, CLOUD.top + 200 - high) / 260);
/** Day over the clouded planet by the sine of the sun's height: cloud is lit past the edge of night. */
export const cloudDay = (mu: number): number => ramp(mu, -0.16, 0.25);
/** What light is left under the cloud by night, against the day's: enough to see where one stands. */
export const CLOUD_NIGHT = 0.045;
/** How thick (1/m) the air is with cloud or murk at a height: for what stands in it. */
export const cloudThick = (high: number): number =>
  high > CLOUD.top
    ? 0
    : high > CLOUD.foot
      ? (1 / 500) * ramp(high, CLOUD.top, CLOUD.top - 1200)
      : Math.exp(-Math.max(high, 0) / 9000) / 5200;
const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v)),
  v3 = (c: readonly number[]): string => `vec3(${c.map(f).join(',')})`;
/** Needs the noise chunk and `sunDir`. `radius`: of the ball. */
export const cloudSeaGLSL = (radius: number, tier: RenderTier): string => `
#define CLOUD_R ${f(radius)}
#define CLOUD_TOP ${f(CLOUD.top)}
#define CLOUD_FOOT ${f(CLOUD.foot)}
#define CLOUD_LIGHT 1.15
#define CLOUD_NIGHT ${CLOUD_NIGHT}
#define CLOUD_STEPS ${tier === 'low' ? 1 : tier === 'medium' ? 2 : 4}
// A layer's worth of path along a ray from the height a over its foot, sine m, where it thins to a third every H metres.
float cloudPath(float m,float a,float H){return 2.*H*exp(-a/H)/(m+sqrt(m*m+1.27*H/CLOUD_R));}
float cloudDayOf(float mu){return smoothstep(-.16,.25,mu);}
// The top of the cloud over CLOUD_TOP (m) and its slope. p: unit, in the noise's own axes; pole: the north there.
vec4 cloudHeaps(vec3 p,vec3 pole,float lp){
  vec4 a=fbm3(p*9.+pole*(8.*dot(p,pole))+vec3(1.3,4.2,2.2),lp+3.6),b=fbm3(p*70.+a.yzw*.25+vec3(5.1,.7,3.9),lp+6.13);
  return vec4((a.x-.5)*5200.+(b.x-.5)*1200.,((a.yzw*9.+pole*(8.*dot(a.yzw,pole)))*5200.+b.yzw*70.*1200.)/CLOUD_R);
}
vec3 cloudTopLit(vec3 p,vec3 sun,vec3 pole,vec3 d,float dist,float lp,vec4 h){
  vec4 fine=dist<300000.?fbm3(p*620.+vec3(2.7,8.1,4.4),lp+9.27):vec4(.5,0.,0.,0.);
  vec3 g=h.yzw*mix(1.,.1,smoothstep(120000.,900000.,dist))+fine.yzw*(620.*55./CLOUD_R*smoothstep(260000.,50000.,dist));
  g-=p*dot(g,p);
  vec3 n=normalize(p-g*1.2);float mu=dot(p,sun);
  // Streaks bent back on both sides of the equator, a V lying on its side: the wind runs fastest there.
  float lat=dot(p,pole),turn=1.9*abs(lat),c=cos(turn),s=sin(turn);
  vec3 bent=p*c+cross(pole,p)*s+pole*(lat*(1.-c));
  vec4 w=fbm3(bent*1.5+pole*(lat*7.)+vec3(4.,1.,7.),lp+3.1),w2=fbm3(bent*2.6+pole*(lat*24.)+vec3(w.x,2.3,.4),lp+4.8);
  float streak=smoothstep(.38,.64,w.x*.6+w2.x*.4);
  vec3 col=mix(vec3(.85,.64,.38),vec3(.95,.85,.65),.25+.75*streak);
  // Light goes deep into it: the edge of day is soft, and the valleys keep a warm half-light.
  float deep=clamp(.5-h.x/7000.,0.,1.);
  col*=smoothstep(-.34,1.05,dot(n,sun))*vec3(1.22,1.15,1.04)+vec3(.09,.07,.05)*smoothstep(-.2,.3,mu)+vec3(.006,.007,.01);
  col*=mix(vec3(1.),vec3(.92,.74,.52),.5*deep*smoothstep(400000.,40000.,dist));
  float rim=1.-max(dot(p,-d),0.),toward=max(dot(d,sun),0.);
  return mix(col,vec3(1.,.92,.74)*smoothstep(-.2,.35,mu)*(.85+.5*pow(toward,6.)),.75*pow(rim,3.))*CLOUD_LIGHT;
}
// What a ray d (world axes, unit) that meets the cloud from above sees. up: there under the eye; a: the eye's height;
// turn: world to the noise's axes; pixel: the angle of one.
vec3 cloudSea(vec3 d,vec3 up,float a,mat3 turn,vec3 pole,float pixel){
  float m=dot(d,up),r=CLOUD_R+a,rt=CLOUD_R+CLOUD_TOP,q0=rt*rt-r*r*(1.-m*m);
  float t=q0>0.?max(-r*m-sqrt(q0),0.):max(-r*m,0.),lp;vec4 h;vec3 p,eyeN=turn*up*r,dn=turn*d;
  for(int i=0;i<CLOUD_STEPS;i++){
    lp=log2(max(t*pixel/CLOUD_R,1e-9))+4.;p=normalize(eyeN+dn*t);h=cloudHeaps(p,pole,lp);
    float rh=rt+h.x*smoothstep(3.e6,3.e5,t),q1=rh*rh-r*r*(1.-m*m);
    if(q1>0.)t=max(-r*m-sqrt(q1),0.);
  }
  p=normalize(eyeN+dn*t);
  vec3 sun=turn*sunDir,col=cloudTopLit(p,sun,pole,dn,t,log2(max(t*pixel/CLOUD_R,1e-9))+4.,h);
  float veil=1.-exp(-t/60000.*exp(-max(a-CLOUD_TOP,0.)/9000.));
  return mix(col,vec3(1.,.9,.7)*(CLOUD_LIGHT*cloudDayOf(dot(p,sun))),veil*.8);
}
`;
/**
 * What the dome and the drawn ground under the cloud share: needs the noise chunk, `sunDir` and cloudSeaGLSL. The
 * uniforms are cloud-dome.ts's.
 */
export const cloudUnderGLSL = `
// The eye's place in the ball's axes (m): wrapped at CLOUD_WRAP, and once more at CLOUD_NEAR for what is small: beside
// hundreds of kilometres a float is centimetres wide.
uniform vec3 cloudEye,cloudNear;
uniform float cloudHigh;
// World axes to the ball's own.
uniform mat3 cloudFixed;
// The craft: its place from the eye (world axes), and the radius of what it shades. What glows about it (the shock of an
// entry, an engine, a fire): its colour. Its lamp: place from the eye and power, the way it points and the cosine of its edge.
uniform vec4 cloudCraft,cloudLamp[2],cloudBeam[2];
uniform vec3 cloudGlow;
// Far lightning inside the cloud: its middle from the ball's (unit, world axes), its strength now.
uniform vec4 cloudFlash;
// The way the eye moves through the air (the ball's axes, unit) and how fast against 120 m/s.
uniform vec4 cloudRush;
vec3 cloudDaylight(float a){
  float inside=clamp((CLOUD_TOP-a)/(CLOUD_TOP-CLOUD_FOOT),0.,1.),under=clamp((CLOUD_FOOT-a)/CLOUD_FOOT,0.,1.);
  return mix(mix(${v3(ABOVE)},${v3(AMBER)},smoothstep(0.,1.,inside))*(1.-.38*inside),${v3(DEEP)},pow(under,.7))*CLOUD_LIGHT;
}
// Noise at a place (m, in the ball's own axes, wrapped), at a scale that divides the wrap.
float cloudNoise(vec3 q,float scale,float pixel){return textureLod(noiseA,q/scale,log2(max(pixel*128./scale,1.))).x;}
#define MURK_H 9000.
#define MURK_K (1./5200.)
// The murk before something t metres off, between the heights a (the eye) and b.
float cloudMurkPath(float a,float b,float t){
  a=max(a,0.)/MURK_H;b=max(b,0.)/MURK_H;float d=b-a;
  return t*(abs(d)<.01?exp(-.5*(a+b)):(exp(-a)-exp(-b))/d);
}
vec3 cloudMurk(vec3 d,vec3 up,float a){
  float m=dot(d,up);
  return mix(cloudDaylight(max(a*.75,0.)),cloudDaylight(CLOUD_FOOT),smoothstep(-.1,1.,m)*.5)*(.78+.34*smoothstep(-.35,.6,m));
}
#define SCUD ${f(SCUD.middle)}
#define SCUD_HALF ${f(SCUD.half)}
// The thin layer in the murk before what one sees along d: a torn sheet one has under one coming from above, falls
// through, and has over one afterwards.
vec3 cloudScud(vec3 col,vec3 d,vec3 up,vec3 own,float a,float pixel){
  float m=dot(d,up);
  float off=SCUD-a;
  if(off*m>0.&&abs(m)>.02){
    float t=off/m,sheet=cloudNoise(cloudEye+own*t,25600.,t*pixel)*.55+cloudNoise(cloudEye+own*t,6400.,t*pixel)*.3+(t<15000.?cloudNoise(cloudEye+own*t,1600.,t*pixel):.5)*.15;
    float cover=smoothstep(.39,.6,sheet)*(1.-exp(-1.3/abs(m)))*exp(-cloudMurkPath(a,SCUD,t)*MURK_K*1.2)*smoothstep(.02,.12,abs(m))*smoothstep(SCUD_HALF*.3,SCUD_HALF*1.6,abs(off));
    vec3 lit=cloudDaylight(SCUD+4000.)*(m<0.?1.12:.8)*(.86+.5*(sheet-.4));
    col=mix(col,lit,.85*cover);
  }
  return col;
}
// Shreds that rush by, 0 for none to either side of it: drawn out along the way one moves, the faster the more, and
// the nearest most. a2 is the middle one by itself.
float cloudShreds(vec3 own,float pixel,float gap,out float a2){
  vec3 q1=own*70.,q2=own*300.;float fast=cloudRush.w;
  q1-=cloudRush.xyz*(min(.9,.85*fast)*dot(q1,cloudRush.xyz));q2-=cloudRush.xyz*(min(.75,.6*fast)*dot(q2,cloudRush.xyz));
  float a1=smoothstep(.4,.6,cloudNoise(cloudNear+q1,200.,pixel*70.)),a3=.5;a2=smoothstep(.36,.64,cloudNoise(cloudEye+q2,1600.,pixel*300.));
#if CLOUD_STEPS>1
  a3=cloudNoise(cloudEye+own*1200.,6400.,pixel*1200.);
#endif
  return clamp((a1-.5)*.3+(a2-.5)*.34+(a3-.5)*(.6+.6*gap),-.42,.42);
}
// How deep the eye is in the thin layer.
float cloudIn(float a){return smoothstep(SCUD_HALF*1.5,SCUD_HALF*.4,abs(a-SCUD));}
// What passes close by, before anything seen reach metres off: the thin layer while one is in it, and all the way down stray
// wisps, by which one sees that one falls.
vec3 cloudPassing(vec3 col,vec3 d,vec3 up,vec3 own,float a,float pixel,float day,float reach){
  float in_=cloudIn(a),wisps=.3*smoothstep(500.,4000.,a)*min(1.,cloudRush.w*1.6);
  if(in_+wisps<=.01||reach<=200.)return col;
  float a2,shred=cloudShreds(own,pixel,.3,a2),m=dot(d,up);
  return mix(col,cloudDaylight(SCUD+3000.*m)*day*(.9+.22*m),.8*in_)*(1.+shred*max(in_*.8,wisps));
}
// The beam of the lamp in the haze along a ray as far as t: light sent back from each place in the cone, summed.
float cloudCone(vec3 d,float t,vec4 lamp,vec4 beam){
  vec3 o=-lamp.xyz,w=beam.xyz;float sum=0.;
  float b=-dot(o,d),h=max(length(o+d*b),.05);
  // Three cones, one in the other: a soft edge (on low without the faint outer one).
  for(int i=CLOUD_STEPS>1?0:1;i<3;i++){
    float c=1.-(1.-beam.w)*(i==0?1.:i==1?.55:.22),c2=c*c,dw=dot(d,w),ow=dot(o,w);
    float A=dw*dw-c2,B=dw*ow-c2*dot(d,o),C=ow*ow-c2*dot(o,o),q=B*B-A*C;
    if(q<=0.)continue;
    q=sqrt(q);float t0=(-B-q)/A,t1=(-B+q)/A;if(t0>t1){float s=t0;t0=t1;t1=s;}
    // (Between the two where the ray crosses the cone; beyond one of them where it runs along in it.)
    if(A>0.){if(dw>0.)t0=t1,t1=1e5;else{t1=t0;t0=0.;}}
    float mid=.5*(max(t0,0.)+min(t1,min(t,1e5)));
    if(dot(o+d*mid,w)<=0.)continue;
    t0=clamp(t0,0.,t);t1=clamp(t1,0.,t);
    if(t1>t0)sum+=(atan((t1-b)/h)-atan((t0-b)/h))/h*(i==0?.16:i==1?.34:.75);
  }
  return sum;
}
vec3 cloudBeamed(vec3 d,float t){
  if(cloudLamp[0].w<=0.)return vec3(0.);
  return vec3(1.,.83,.56)*(cloudLamp[0].w*.0045*(cloudCone(d,t,cloudLamp[0],cloudBeam[0])+cloudCone(d,t,cloudLamp[1],cloudBeam[1])));
}
// The lamp on a place q metres from the eye with the normal n.
vec3 cloudLit(vec3 q,vec3 n){
  if(cloudLamp[0].w<=0.)return vec3(0.);
  float sum=0.;
  for(int i=0;i<2;i++){
    vec3 to=cloudLamp[i].xyz-q;float d2=max(dot(to,to),.05);to/=sqrt(d2);
    sum+=smoothstep(cloudBeam[i].w-.02,1.-(1.-cloudBeam[i].w)*.25,dot(-to,cloudBeam[i].xyz))*max(dot(n,to)+.35,0.)/(1.35*(d2+14.));
  }
  return vec3(1.,.84,.58)*(cloudLamp[0].w*sum);
}
// Plates of rock a few metres across at a place (m, wrapped at ${f(CLOUD_NEAR)}): how near a joint (0 on it, against a plate's
// width), and a number of the plate's own. Laid out flat on the plane across which the ball is seen from the eye's place.
uniform float cloudAxis;
vec2 cloudPlates(vec3 q,vec2 bend,float wide){
  vec2 p=(cloudAxis<.5?q.yz:cloudAxis<1.5?q.xz:q.xy)/wide+bend,c=floor(p),w=p-c;float a=9.,b=9.,id=0.;
  for(int i=0;i<9;i++){
    vec2 g=vec2(float(i%3)-1.,float(i/3)-1.);vec3 h=fract(vec3(mod(c+g,${f(CLOUD_NEAR)}/wide).xyx)*vec3(.1031,.103,.0973));h+=dot(h,h.yzx+33.33);
    h=fract((h.xxy+h.yzz)*h.zyx);vec2 to=g+.02+.96*h.xy-w;float s=dot(to,to);
    if(s<a){b=a;a=s;id=h.z;}else b=min(b,s);
  }
  return vec2(sqrt(b)-sqrt(a),id);
}
// The ground's colour, way from the eye (ball's axes), t metres off: slabs of dark rock with broken edges, paler dust between.
vec3 cloudGround(vec3 way,float t,float px,float high,float steep,out float crack){
  vec3 q=cloudEye+way,qn=cloudNear+way;
  float s1=cloudNoise(q,25600.,px),s2=cloudNoise(q,3200.,px*1.4),s3=t<8000.?cloudNoise(qn,400.,px):.5,dark=smoothstep(.4,.62,s1*.6+s2*.4);
  // On the highland the rock is older and paler, and lies in bands along its folds.
  float up_=smoothstep(1800.,3600.,high);dark=mix(dark,.25+.5*smoothstep(.42,.58,s2),up_);
  crack=smoothstep(.03,0.,abs(s2-.5))*smoothstep(2500.,600.,t)+smoothstep(.035,0.,abs(s3-.5))*smoothstep(700.,120.,t);
  float tone=.7+.6*s3;
  if(t<400.){
    float s4=cloudNoise(qn,50.,px),near=smoothstep(400.,60.,t);tone*=mix(1.,.62+.76*s4,near);
    if(t<220.){
      // Slabs, their joints open where the ground is broken and full of dust elsewhere.
      vec2 slab=cloudPlates(qn,(textureLod(noiseA,qn/50.,4.).yz-.5)*1.2,6.25);float by=smoothstep(220.,50.,t),open=smoothstep(.34,.56,s3*.4+textureLod(noiseA,qn/50.,3.).x*.6);
      tone*=mix(1.,.8+.4*slab.y,by*(.2+.8*open));crack+=(.12+.75*open)*by*smoothstep(.05+px*.3,.0,slab.x-.015)*min(1.,.25/max(px,.05));
    }
#if CLOUD_STEPS>1
    if(t<60.){
      float s5=cloudNoise(qn,6.25,px),by=smoothstep(60.,8.,t);
      tone*=mix(1.,.6+.8*s5,by);
    }
#endif
  }
  crack=min(crack,1.);
  // (Where it is steep the dust has slid off.)
  dark=max(dark,smoothstep(.12,.3,steep));
  return mix(vec3(.66,.53,.38),vec3(.26,.205,.16),dark)*(tone*(1.-.55*crack)*1.5);
}
// What of the sky's light a craft over it leaves the ground at off (from the craft).
float cloudShade(vec3 off,vec3 up){
  float high=max(dot(-off,up),0.),side=length(off+up*high),wide=cloudCraft.w+.5*high;
  return 1.-.72*exp(-side*side/(wide*wide))/(1.+high*high/(4.*cloudCraft.w*cloudCraft.w));
}
`;
/** The dome near the clouded planet: needs cloudUnderGLSL and milkyWayGLSL (surface-shaders.ts) besides. */
export const cloudDomeGLSL = `
uniform vec3 moonRel,cloudPole;
uniform float starVis;
// World axes to the noise's.
uniform mat3 cloudTurn;
// Past the limb and above: the thin haze, the sun in it.
vec3 cloudSpace(vec3 d,vec3 up,float a){
  float m=dot(d,up),r=CLOUD_R+a,low=m<0.?r*sqrt(max(1.-m*m,0.))-CLOUD_R:a,mu=dot(normalize(m<0.?up-d*m:up),sunDir);
  float path=m<0.?2.*cloudPath(0.,max(low-CLOUD_TOP,0.),5200.)-cloudPath(-m,max(a-CLOUD_TOP,0.),5200.):cloudPath(m,max(a-CLOUD_TOP,0.),5200.);
  float veil=1.-exp(-max(path,0.)/90000.),toward=max(dot(d,sunDir),0.);
  vec3 col=vec3(1.,.86,.6)*(CLOUD_LIGHT*(smoothstep(-.2,.3,mu)*.85+.95*pow(toward,12.)*smoothstep(-.4,.0,mu))*veil);
#ifndef ENV_PASS
  col+=vec3(1.,.96,.88)*((smoothstep(.99995,.999972,dot(d,sunDir))*9.+pow(toward,2600.)*2.+pow(toward,220.)*.1)*(1.-veil));
  if(starVis>0.)col+=milkyWay(d)*(starVis*(1.-veil));
#endif
  return col;
}
// Under the cloud: its ceiling, the murk, the thin layer in it, the ground where no mesh is drawn.
vec3 cloudUnder(vec3 d,vec3 up,vec3 own,float a,float pixel,out float reach){
  float m=dot(d,up),r=CLOUD_R+a,path;vec3 col;reach=1e5;
  if(m>0.){
    float rf=CLOUD_R+CLOUD_FOOT,t=sqrt(max(rf*rf-r*r*(1.-m*m),0.))-r*m;vec3 q=cloudEye+own*t;
    float roll=(cloudNoise(q,102400.,t*pixel)-.5)*.9+(cloudNoise(q,20480.,t*pixel)-.5)*.6;
    col=cloudDaylight(CLOUD_FOOT)*((1.+.9*roll*smoothstep(160000.,20000.,t))*(.8+.35*pow(max(dot(d,sunDir),0.),3.)));
    path=max(cloudPath(m,a,MURK_H)-cloudPath(m,CLOUD_FOOT,MURK_H),0.)+max(t-6000.,0.)*.09;
  }else{
    float ag=max(a-${f(OBORO_PLAIN)},1.),rg=CLOUD_R+${f(OBORO_PLAIN)},q0=rg*rg-r*r*(1.-m*m);path=1e7;col=vec3(0.);
    if(q0>0.){
      // (In this form a height of a metre is not lost beside a radius of hundreds of kilometres.)
      float t=ag*(2.*rg+ag)/(-r*m+sqrt(q0)),px=t*pixel,crack;
      col=cloudGround(own*t,t,px,0.,0.,crack)*cloudDaylight(0.)*cloudShade(d*t-cloudCraft.xyz,up);
      path=cloudMurkPath(a,0.,t);reach=t;
    }
  }
  // (High up both sides of the level line are nothing but murk: no edge stands there.)
  float veil=max(1.-exp(-path*MURK_K),smoothstep(300.,3000.,a)*exp(-m*m*1100.));
  col=mix(col,cloudMurk(d,up,a),veil);
  col=cloudScud(col,d,up,own,a,pixel);
  return col;
}
vec3 cloudInside(vec3 d,vec3 up,vec3 own,float a,float pixel){
  float m=dot(d,up),gap=smoothstep(.56,.72,textureLod(noiseA,vec3(.37,a/9000.,.71),2.).x),a2,far;
  vec3 light=cloudDaylight(clamp(a+m*900.,CLOUD_FOOT-2000.,CLOUD_TOP+800.))*(.86+.3*smoothstep(-.8,1.,m)+.25*pow(max(dot(d,sunDir),0.),4.)*smoothstep(CLOUD_FOOT+2000.,CLOUD_TOP,a));
  vec3 fog=light*(1.+cloudShreds(own,pixel,gap,a2)*(.62+.3*gap));
  // Near the foot one begins to see out below.
  if(m<.1&&a<CLOUD_FOOT+4000.){
    float see=exp(-max(a-CLOUD_FOOT,0.)/max(-m,.03)/700.*max(1.+1.6*(a2-.5),.35))*(1.-smoothstep(-.06,.1,m));
    fog=mix(fog,cloudUnder(d,up,own,CLOUD_FOOT-1.,pixel,far),see);
  }
  return fog;
}
void main(){
  vec3 d=normalize(direction),up=normalize(-moonRel),own=cloudFixed*d,col;
  float a=cloudHigh,pixel=footprintOf(d),m=dot(d,up),day=cloudDayOf(dot(up,sunDir))+CLOUD_NIGHT,reach=1e5;
  // The craft's own light on what is about it, and how thick that is with cloud.
  // (A strong glow is held back, or it would make day of the night.)
  vec3 to=cloudCraft.xyz,glow=cloudGlow*(1.5/(1.+1.6*max(cloudGlow.x,max(cloudGlow.y,cloudGlow.z))));
  float away=max(length(to),1.),round_=0.;
  if(a>=CLOUD_TOP-3600.){
    float r=CLOUD_R+a,rt=CLOUD_R+CLOUD_TOP;
    bool meets=a<CLOUD_TOP?m<.35:m<0.&&rt*rt>r*r*(1.-m*m);
    if(meets){
      col=cloudSea(d,up,a,cloudTurn,cloudPole,pixel);
      float t=max(a-CLOUD_TOP,0.)/max(-m,.02);vec3 at=d*t-to;
      col+=glow*(9.e5/(dot(at,at)+9.e5)*smoothstep(CLOUD_TOP-900.,CLOUD_TOP+200.,a));
    }else col=cloudSpace(d,up,a);
    float deep=smoothstep(CLOUD_TOP+900.,CLOUD_TOP-1500.,a-cloudHeaps(cloudTurn*up,cloudPole,-6.).x*.6);
    if(deep>0.)col=mix(col,cloudInside(d,up,own,a,pixel)*day,deep);
    round_=deep;
  }else if(a<CLOUD_FOOT){
    col=cloudUnder(d,up,own,max(a,.3),pixel,reach)*day;
    float deep=smoothstep(CLOUD_FOOT-900.,CLOUD_FOOT,a)*smoothstep(-.06,.1,m);
    if(deep>0.)col=mix(col,cloudInside(d,up,own,a,pixel)*day,deep);
    col=cloudPassing(col,d,up,own,a,pixel,day,reach);
    round_=max(.12+.3*deep,cloudIn(a)*.6);
  }else{col=cloudInside(d,up,own,a,pixel)*day;round_=1.;}
  if(round_>0.){
    float near=acos(clamp(dot(d,to/away),-1.,1.));
    // (The shreds stand out in it.)
    float shred=clamp(col.x/max(day*cloudDaylight(a).x,1e-4),.5,1.5);
    col+=glow*(round_*shred*shred*(.4*exp(-near*3.2)+.4*exp(-near*near*18.)+.02));
  }
  // Lightning far off: the cloud lights up from inside, no bolt is to be seen.
  if(cloudFlash.w>0.){
    float t=a<CLOUD_FOOT?(CLOUD_FOOT-a)/max(m,.04):a>CLOUD_TOP?m<0.?(a-CLOUD_TOP)/max(-m,.04):1.e7:3.e4;
    float off=length(normalize(up*(CLOUD_R+a)+d*t)-cloudFlash.xyz)*CLOUD_R/22000.;
    // (From below the murk before it takes most, and near the level line all.)
    col+=vec3(.8,.82,1.)*(cloudFlash.w*(exp(-.5*off*off)+.22*exp(-.06*off*off))*(a<CLOUD_FOOT?smoothstep(-.02,.12,m)*.8:1.));
  }
  if(a<CLOUD_FOOT)col+=cloudBeamed(d,reach);
  gl_FragColor=vec4(col,1.);
#if !defined(ENV_PASS)&&!defined(TONE_MAPPING)
  if(a>CLOUD_TOP)gl_FragColor.a=0.;
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

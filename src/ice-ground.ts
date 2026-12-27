// The ground of an ice moon: its fragment shader (in the place of airlessGLSL) and the shapes its mesh adds to
// the hills. The Moon's fields stay the same (surface-shaders.ts: hills, basins, craters, the standing mesh), so
// that heights, maps and the search for a landing place agree; what is of ice is here:
//  - Two grounds: high ground under frost, white and dull, and basins of bare ice, level at the sphere's own
//    height, darker, blue-green, in places as smooth as a mirror.
//  - Seams. A seam runs where a smooth noise passes through its middle: long curves that never end in the
//    open. Five sizes of them, from bands across the whole moon to hairlines at one's feet, each with a pale
//    stained margin, raised shoulders and a cleft. They are worked out from the noise's slope as a distance in
//    metres, so a seam has the width it should have at any height; thinner than a pixel it pales.
//  - Light goes into ice. A cleft shows the sunlight that comes out of its walls, more of it the bluer; the
//    shaded side of a slope is blue, not black; under smooth ice older cracks lie deeper than the new ones.
//  - Pressure ridges where the basins press against the high ground.

import {RELIEF_SLOPE_RANGE} from './ground-texture.js';

/** The period of the wrapped place: surface-shaders.ts's DETAIL_PERIOD (which imports this file; a test compares). */
export const ICE_PERIOD = 3200;
/** Height and half width in metres of the pressure ridge along a basin's rim. */
const RIDGE = {height: 130, width: 420};
/** Metres from the rim, from the basin field `s`, its slope `g` per unit of p, and the field's value at the rim. */
const RIM_GLSL = `
float rimDistance(float s,vec3 g){return (s-bodyPlains.x)*bodyR/max(length(g),.9);}
`;
/** For the vertex shader: the ridge's height at p, on the hills' own mip levels. */
export const iceReliefGLSL = `${RIM_GLSL}
float iceRidge(vec3 p,vec4 a,vec4 b,float rough){
  vec3 g=(a.yzw-.5)*8.*1.1+(b.yzw-.5)*8.*1.62;
  float d=rimDistance(a.x+(b.x-.5)*.18,g)/${RIDGE.width.toFixed(1)};
  return ${RIDGE.height.toFixed(1)}*exp(-d*d)*smoothstep(.3,.62,rough);
}
`;
/** The waves whose levels are the great cracks; also for what lies along them (moon-rocks.ts). */
export const iceWavesGLSL = `
// The fields the seams are levels of. Not from the noise volume: magnified, its curves are chains of straight
// pieces and their place comes in steps of metres. Two crossing sets of three waves; exact, and its slope too (but for the bend of the second set,
// which only makes a seam a little wider here and there). Half in the middle, like the volume.
const mat3 SEAM_A=mat3(.81,-.33,.47,.29,.88,-.36,-.52,.31,.79),SEAM_B=mat3(.42,.77,-.51,-.84,.27,.38,.35,.6,.73);
vec4 seamWaves(vec3 p,float k,float seed){
  vec3 a=SEAM_A*(p*k)+seed*vec3(1.3,2.7,4.1),b=SEAM_B*(p*(k*2.17))+seed*vec3(3.1,.7,5.9)+sin(a.zxy)*.7;
  const vec3 u=vec3(.5,.42,.36),w=vec3(.2,.17,.13);
  return vec4(.5+dot(sin(a),u)+dot(sin(b),w),(cos(a)*u)*SEAM_A+((cos(b)*w)*SEAM_B)*2.17);
}
// Two fields that share the waves' sines: their seams cross each other like any two and cost one.
void seamPair(vec3 p,float k,float seed,out vec4 one,out vec4 two){
  vec3 a=SEAM_A*(p*k)+seed*vec3(1.3,2.7,4.1),b=SEAM_B*(p*(k*2.17))+seed*vec3(3.1,.7,5.9)+sin(a.zxy)*.7;
  vec3 sa=sin(a),ca=cos(a),sb=sin(b),cb=cos(b);
  const vec3 u=vec3(.5,.42,.36),w=vec3(.2,.17,.13),v=vec3(.38,-.5,.42),x=vec3(-.14,.13,.2);
  one=vec4(.5+dot(sa,u)+dot(sb,w),(ca*u)*SEAM_A+((cb*w)*SEAM_B)*2.17);
  two=vec4(.5+dot(ca,v)+dot(cb,x),-((sa*v)*SEAM_A+((sb*x)*SEAM_B)*2.17));
}
`;
export const iceParsGLSL = `
#define RELIEF_RANGE ${(2 * RELIEF_SLOPE_RANGE).toFixed(1)}
${RIM_GLSL}
// (the low tier leaves out the lesser seams and what lies under the ice.)
#ifdef CRATER_SHADOWS
#define ICE_FINE 1
#else
#define ICE_FINE 0
#endif
// How much of a pixel a line of half width w covers at the distance d (metres).
float lineAt(float d,float w,float pixel){
  float wide=max(w,.75*pixel);
  return (1.-smoothstep(.55*wide,1.35*wide,d))*min(1.,w/wide);
}
${iceWavesGLSL}// One set of three: for the lesser seams, which run in families anyway.
vec4 seamWave(vec3 p,float k,float seed){
  vec3 a=SEAM_A*(p*k)+seed*vec3(1.3,2.7,4.1);
  const vec3 u=vec3(.62,.52,.44);
  return vec4(.5+dot(sin(a),u),(cos(a)*u)*SEAM_A);
}
// The same for what is centimetres wide, at the wrapped place (whole waves in its period): as many as (times) waves of about
// 500 m, bent by (slow) such; two fields whose seams cross. Its cell is SEAM_CELL/times metres.
const mat3 SEAM_C=mat3(5.,-2.,3.,2.,6.,-2.,-3.,2.,5.);
const float SEAM_TURN=${((2 * Math.PI) / ICE_PERIOD).toFixed(10)},SEAM_CELL=${(ICE_PERIOD / (2 * Math.PI) / 6.2).toFixed(3)};
void seamNear(vec3 det,float times,float slow,vec3 seed,out vec4 one,out vec4 two){
  vec3 a=SEAM_C*(det*(SEAM_TURN*times))+seed+1.1*sin(SEAM_C*(det.zxy*(SEAM_TURN*slow))+seed.yzx),sa=sin(a),ca=cos(a);
  // (one wave leads in each: the line never comes to a level place, where it would break off)
  const vec3 u=vec3(.92,.2,.13),v=vec3(-.13,.2,.92);
  one=vec4(.5+dot(sa,u),((ca*u)*SEAM_C)/6.2);
  two=vec4(.5+dot(ca,v),((sa*v)*SEAM_C)/-6.2);
}
// Clear ice shows a crack as a sheet that goes down from its line: how bright the one of the field n stands
// behind the surface where the eye's ray (inward: as the ice bends it) meets it, \`deep\` metres down at the most.
float sheetAt(vec4 n,float cell,vec3 up,vec3 inward,float deep,float pixel){
  vec3 g=n.yzw-up*dot(n.yzw,up);
  float steep=length(g),away=(n.x-.5)*cell/max(steep,.2);
  float along=dot(inward,g)/max(steep,.2)/max(-dot(inward,up),.3);
  float down=-away/(abs(along)<.02?(along<0.?-.02:.02):along);
  return down>0.?exp(-3.*down/deep)*smoothstep(.16,.42,steep)*smoothstep(.02,.2,abs(along))*(1.-smoothstep(.05,.4,pixel/deep)):0.;
}
// A seam: x its cleft, y its stained margin, z the depth of the cleft; the slope of its shoulders is added to G.
// n: the field and its slope, cell: metres of one cell, up: the ground's up.
vec3 seamAt(vec4 n,float cell,vec3 up,float cleft,float margin,float pixel,float weight,inout vec3 G){
  vec3 g=n.yzw-up*dot(n.yzw,up);
  float steep=length(g),d=abs(n.x-.5)*cell/max(steep,.2);
  // (none where the field is level: there it would be a blot)
  weight*=smoothstep(.12,.42,steep);
  // (and where it gives out it thins out)
  cleft*=.3+.7*min(1.,1.4*weight);
  if(d>margin*2.+2.*pixel||weight<=0.)return vec3(0.);
  // The ground is level: who stands in a wide cleft sees frozen water, not a wall of depth.
  float drawn=1.-.75*smoothstep(1.5,8.,cleft/crEye);
  float x=d/cleft,shoulder=(x-2.2)*exp(-(x-2.2)*(x-2.2)*.7);
  G+=g/max(steep,.3)*sign(n.x-.5)*(-shoulder*.42*weight*drawn*(1.-smoothstep(.4,1.6,pixel/cleft)));
  return weight*vec3(drawn*lineAt(d,cleft,pixel),exp(-d*d*2./((margin+pixel)*(margin+pixel)))*margin/(margin+pixel),drawn*lineAt(d,.45*cleft,pixel));
}
float iceHash(vec3 c){c=fract(c*vec3(.1031,.1030,.0973));c+=dot(c,c.yxz+33.33);return fract((c.x+c.y)*c.z);}
// Frost: crystals that catch the sun, one to a cell; each stands at an angle of its own.
float frostAt(vec3 q,vec3 halfway){
  vec3 c=floor(q),f=q-c-.5;
  vec3 r=vec3(iceHash(c),iceHash(c+17.3),iceHash(c+41.7));
  vec3 n=normalize(r-.5);
  vec3 off=(r.zxy-.5)*.5;
  return smoothstep(.985,.998,abs(dot(n,halfway)))*(1.-smoothstep(.12,.3,length(f-off)));
}
`;
export const iceGLSL = `
{
  mat3 toWorld=transpose(mat3(viewMatrix));
  vec3 rel=toWorld*(-vViewPosition),rd;float dist;
  if(isOrthographic){rd=toWorld*vec3(0.,0.,-1.);dist=vViewPosition.z;}else{dist=length(rel);rd=rel/max(dist,1e-6);}
  vec3 p=surfaceRotation*normalize(rel-moonRel),relF=surfaceRotation*rel;
  float risen=length(rel-moonRel)-bodyR;risen*=smoothstep(.1,1.,abs(risen));
  vec3 det=camDetail+relF-p*risen,sunF=surfaceRotation*sunDir,V=-(surfaceRotation*rd);
  float pixel=footprintOf(rel),lm=log2(pixel)+4.,lp=lm-log2(bodyR);
#ifdef GROUND_DETAIL
  vec3 relB=noiseToFixed*(relF-p*risen);
#ifdef CRATER_SHADOWS
  groundDetailAt(noiseToFixed*p,camTile+relB);
#else
  gdP=camTile+relB;
#endif
#endif
  vec4 m1=NOISE(p,1.1,vec3(.2,.6,.4),lp);
  vec4 m2=NOISE(p,9.,vec3(4.4,1.2,7.7),lp);
#ifdef BODY_RELIEF
  vec4 m3=fbm3(p*75.+vec3(2.8,9.1,3.3),max(lp+6.229,reliefShade.x));
#else
  vec4 m3=NOISE(p,75.,vec3(2.8,9.1,3.3),lp);
#endif
  float field=m1.x+(m2.x-.5)*.18;
  float basin=smoothstep(bodyPlains.x,bodyPlains.y,field);
  vec3 G=(m2.yzw*.05+m3.yzw*.12)*(1.-basin);
  float unused=1.;
  // The hills' own slope, and that of the ridge along the basin's rim.
  vec3 pm=p,rimG=m1.yzw*1.1+m2.yzw*1.62;
  rimG-=p*dot(rimG,p);
  float rim=rimDistance(field,rimG)/${RIDGE.width.toFixed(1)},ridge=exp(-rim*rim)*smoothstep(.3,.62,m3.x);
#ifdef BODY_RELIEF
  if(vLift.x+vLift.y>0.){
    vec3 hill=reliefSlope(p,m2,m3,vLift,lp)*(1.-bodyPlains.z*basin);
    hill+=rimG/max(length(rimG),.9)*(-2.*rim*ridge*${(RIDGE.height / RIDGE.width).toFixed(4)}*vLift.x);
    hill-=p*dot(hill,p);
    pm=normalize(p-hill*.48);
  }
#endif
  // Old, soft craters, few of them.
  vec3 sunFlat=sunF-p*dot(sunF,p);
  crEye=max(length(moonRel)-bodyR,2.);
  crUp=p;crSun=sunFlat/max(length(sunFlat),1e-4);crTan=dot(sunF,p)/max(length(sunFlat),1e-4);
  float pits=1.,worn=bodyLoose.x*(1.-.8*basin);
  G+=craters(p*3.+vec3(.3,.1,.7),bodyR/3.,pixel,pits)*worn;
  if(worn>.25*bodyLoose.x)G+=craters(p*14.+vec3(5.7,2.3,.9),bodyR/14.,pixel,pits)*worn;
  if(worn>.25*bodyLoose.x){
    G+=craters(p*65.+vec3(1.1,7.4,3.6),bodyR/65.,pixel,pits)*worn;
#ifdef CRATER_SHADOWS
    G+=craters(det*.04+vec3(.1,.7,.4),25.,pixel,pits)*worn;
#endif
#if TERRAIN_OCTAVES>6
    G+=craters(p*300.+vec3(8.2,4.9,6.3),bodyR/300.,pixel,pits)*worn;
#endif
  }
  pits=mix(1.,pits,.75*worn);
  // Seams, from the bands round the moon to the hairlines in the basins.
  vec3 seams=vec3(0.),fine=vec3(0.),none=vec3(0.);
  vec4 s0,s1;
  seamPair(p,6.4,1.,s1,s0);
  float swell=.5+m3.x,broad=(.3+1.5*smoothstep(.3,.68,m2.x))*(.7+.6*m3.x);
  seams=max(seams,seamAt(s0,bodyR/6.4,p,190.*broad,700.+2600.*broad,pixel,1.,G));
  seams=max(seams,seamAt(s1,bodyR/6.4,p,95.*broad,500.+1300.*broad,pixel,1.,G));
  float w2=.85*smoothstep(.36,.52,m1.x*.6+m2.x*.4);
  if(w2>.03)seams=max(seams,seamAt(seamWaves(p,17.,2.3),bodyR/17.,p,38.*swell,460.,pixel,w2,G));
  // (Each of the lesser ones is worked out only where it runs and can still be seen.)
  float w3=pixel<200.?mix(.45,.9,basin)*smoothstep(.34,.56,m2.x):0.,w5=ICE_FINE>0&&pixel<30.?.9*(basin-.1)*smoothstep(.36,.6,m3.x):0.;
  if(w3>.03)seams=max(seams,seamAt(seamWave(p+m3.yzw*.0006,52.,4.9),bodyR/52.,p,12.*swell,120.,pixel,w3,G));
  if(w5>.03)seams=max(seams,seamAt(seamWave(p.yzx,210.,7.7).xwyz,bodyR/210.,p,2.6*swell,26.,pixel,w5,G));
  // (A level coarser than a texel to a pixel: at that the volume misses every cache, and these two and the fine
  // relief cost as much as all the rest. What is magnified keeps its level. The first is
  // read from one level alone, not between two: that is half its cost again, and its steps do not show.)
  // (Drawn out along one axis, as the drifts of a wind that once blew; each axis fits the wrapped place's period.)
  const vec3 drawn=vec3(.045,.045,.0125);
  vec4 r1=fbm3(det*drawn+vec3(.2,.5,.9),lm<4.474?lm-4.474:floor(lm-2.974)),r2=vec4(.5,0.,0.,0.);
#ifdef CRATER_SHADOWS
  if(pixel<3.)r2=NOISE(det,.7,vec3(.8,.1,.3),lm+clamp(lm-.515,0.,1.));
#else
  // (On \`low\` it gives way near the eye to the tile below, which has what this one lacks there: grain.)
  if(pixel<1.2&&pixel>.08)r2=mix(vec4(.5,0.,0.,0.),NOISE(det,.7,vec3(.8,.1,.3),lm+clamp(lm-.515,0.,1.)),smoothstep(.08,.16,pixel)*smoothstep(1.2,.8,pixel));
#endif
  float bare=basin*(1.-smoothstep(.34,.74,r1.x*.45+m3.x*.3+m2.x*.25));
  float w4=ICE_FINE>0&&pixel<4.?(1.25*basin-.25)*smoothstep(.34,.52,r1.x):0.;
  if(w4>.03){
    vec4 s4,s6;seamNear(det,1.,0.,vec3(.4,2.3,1.6),s4,s6);
    seams=max(seams,seamAt(s4,SEAM_CELL,p,.4*swell,5.,pixel,w4,G));
  }
  vec3 inward=normalize(-V-p*.6);
  float clear=smoothstep(.2,.7,bare)*(1.-smoothstep(.06,.9,pixel)),sheet=0.,bubble=0.;
  if(pixel<.25&&bare>.02){
    // Hairlines, white where they hold air, and the sheets they go down in: seen through the ice, brightest at the
    // surface and gone a metre or two down.
    vec4 h1,h2;seamNear(det,11.,3.,vec3(.7,2.9,4.4),h1,h2);
    float sharp=.7+.6*r2.x,some=smoothstep(.25,.7,r1.x),cell1=SEAM_CELL/11.;
    fine=max(seamAt(h1,cell1,p,.012*sharp,.05,pixel,bare,G),seamAt(h2,cell1,p,.007*sharp,.03,pixel,bare*some,G));
    float sheets=max(sheetAt(h1,cell1,p,inward,1.8*sharp,pixel),some*sheetAt(h2,cell1,p,inward,.9,pixel));
    if(ICE_FINE>0&&pixel<.06){
      vec4 h3,h4;seamNear(det.yzx,41.,9.,vec3(2.1,.4,1.3),h3,h4);h3=h3.xwyz;h4=h4.xwyz;
      float few=smoothstep(.3,.62,r1.x);
      fine=max(fine,seamAt(h3,SEAM_CELL/41.,p,.004*sharp,.02,pixel,.8*bare*few,G));
      sheets=max(sheets,.8*few*sheetAt(h3,SEAM_CELL/41.,p,inward,.45,pixel));
      fine=max(fine,seamAt(h4,SEAM_CELL/41.,p,.003*sharp,.015,pixel,.7*bare*smoothstep(.56,.36,r1.x),G));
    }
    fine.y*=.35;
    sheet=sheets*bare*(.35+1.1*r2.x);
#if TERRAIN_OCTAVES>6
    // Air frozen in, in strings: seen half a metre down.
    if(pixel<.02){
      vec3 q=(det+inward*(.5/max(-dot(inward,p),.3)))*7.,c=floor(q),h=vec3(iceHash(c),iceHash(c+11.3),iceHash(c+29.1));
      bubble=step(.87,h.x)*(1.-smoothstep(.6,1.,length(q-c-.5-(h.zxy-.5)*.5)/(.1+.16*h.y)))*smoothstep(.5,.6,r2.x)*bare*(1.-smoothstep(.006,.02,pixel));
    }
#endif
  }
  // Frost drifts over the high ground and lies in streaks on the ice.
  float drift=r1.x*.55+r2.x*.45,grain=1.;
  G+=(r1.yzw*vec3(1.,1.,.28)*.09+r2.yzw*.11)*(1.-.92*bare);
#ifdef CRATER_SHADOWS
#define GRIT_TO .35
#else
#define GRIT_TO .12
#endif
#ifdef GROUND_DETAIL
  if(pixel<GRIT_TO){
    // (The tile's level from the pixel, without its slant: half the price of its gradients.)
    float gl=log2(pixel*.64*float(textureSize(earthMap,0).x));
    vec3 gritSlope=vec3(0.),q=gdP*.64;vec4 grit=vec4(0.),t;
#ifndef CRATER_SHADOWS
    // (On \`low\` one lookup of one level, laid out across the axis that stands up most where the eye is.)
    vec3 a=abs(noiseToFixed*(surfaceRotation*moonRel));gl=floor(max(gl,0.)+.5);
    if(a.y>max(a.x,a.z)){grit=textureLod(earthMap,q.xz,gl);gritSlope=vec3(grit.g-.5,0.,grit.b-.5);}
    else if(a.x>a.z){grit=textureLod(earthMap,q.zy,gl);gritSlope=vec3(0.,grit.b-.5,grit.g-.5);}
    else{grit=textureLod(earthMap,q.xy,gl);gritSlope=vec3(grit.g-.5,grit.b-.5,0.);}
#else
    if(gdW.y>0.){t=textureLod(earthMap,q.xz,gl);grit+=gdW.y*t;gritSlope+=gdW.y*vec3(t.g-.5,0.,t.b-.5);}
    if(gdW.x>0.){t=textureLod(earthMap,q.zy,gl);grit+=gdW.x*t;gritSlope+=gdW.x*vec3(0.,t.b-.5,t.g-.5);}
    if(gdW.z>0.){t=textureLod(earthMap,q.xy,gl);grit+=gdW.z*t;gritSlope+=gdW.z*vec3(t.g-.5,t.b-.5,0.);}
#endif
    gritSlope*=RELIEF_RANGE;
    G+=(gritSlope*noiseToFixed)*.38*(1.-bare);
    grain=mix(1.,mix(1.,2.*grit.r,.4)*mix(.86,1.14,grit.a),1.-.7*bare);
  }
#endif
  vec3 Gt=G-p*dot(G,p),N=normalize(pm-Gt);
  float up=dot(p,sunF),open=smoothstep(-.015,.03,up);
  float level=dot(pm,sunF),lit=level-dot(Gt,sunF);
  float ndv=max(dot(pm,V),.03);
  // Light that has gone through ice comes out blue: round an edge the red ends first.
  vec3 soft=vec3(.04,.075,.1),ndl=(lit+soft)/(1.+soft);
  ndl=min(.5*(ndl+sqrt(ndl*ndl+.006)),1.3)*open;
  float shadow=1.;
#if defined(USE_SHADOWMAP)&&NUM_DIR_LIGHT_SHADOWS>0
  if(receiveShadow){
    DirectionalLightShadow ls=directionalLightShadows[0];
    shadow=getShadow(directionalShadowMap[0],ls.shadowMapSize,ls.shadowIntensity,ls.shadowBias,ls.shadowRadius,vDirectionalShadowCoord[0]);
  }
#endif
  vec3 sunlight=SUN_L*lookGain.x*vec3(1.);
  // The two grounds. Marbled: broad swathes of the high ground are greener or bluer.
  vec3 frost=mix(bodyTintA,bodyTintB,smoothstep(.3,.7,m2.x*.6+m1.x*.4))*bodyAlbedo.x*(.86+.28*m3.x)*(.92+.16*drift)*grain;
  // Bare ice is clear, and the clearer the darker; under a skin of frost it is milk.
  vec3 ice=bodyTintC.rgb*bodyAlbedo.y*mix(vec3(1.1,1.05,1.03),vec3(.72,.84,.88),bare)*(.88+.24*m2.x);
  vec3 base=mix(frost,mix(ice,frost,.45*(1.-bare)*smoothstep(.35,.8,drift)),basin*bodyTintC.a);
  base*=pits*(1.+.25*ridge);
  base=mix(base,vec3(.085,.25,.34),(.5+.3*smoothstep(60.,400.,pixel))*seams.y);
  // Veils of old snow and air frozen in, deeper than the cracks.
  base*=1.+bare*(.5*(r1.x-.5)+.35*(r2.x-.5));
  base+=vec3(.13,.24,.25)*fine.y+vec3(.24,.31,.32)*fine.x;
  // Clear ice, near enough to look into: the light goes in and does not come back but from what stands in it. The
  // steeper one looks the deeper, and the darker.
  float into=clear*(.55+.45*max(dot(p,V),0.));
  base=mix(base,vec3(.028,.13,.17)*(.6+.8*r1.x),.92*into*(1.-.6*clamp(fine.x+seams.y,0.,1.)));
  base+=(vec3(.22,.52,.54)*sheet+vec3(.4,.5,.52)*bubble)*mix(.45,1.,clear);
  vec3 light=sunlight*(ndl*mix(vec3(.07,.12,.16),vec3(1.),shadow));
  vec3 colour=base*light;
  // The cleft: dark in its depth, its walls full of the light that fell on the ice round about.
  vec3 within=mix(vec3(.05,.235,.26),vec3(.006,.05,.075),seams.z)*(.45+.5*m3.x+.6*drift)*sunlight*(.25+.75*smoothstep(-.05,.5,up))*open*mix(.4,1.,shadow);
  colour=mix(colour,within,seams.x*.94);
  // What bare ice mirrors: the lit rim of the world, the planet, the sun.
  vec3 toPlanet=normalize(planetRel-rel),planetF=surfaceRotation*toPlanet;
  float smoothly=bare*(1.-seams.x);
  vec3 H=normalize(V+sunF);
  // (frost mirrors nothing: the high ground is spared all this)
  if(smoothly>.004){
    vec3 ns=normalize(p-Gt*.12),R=reflect(-V,ns);
    float rise=max(dot(R,p),0.),facing=clamp(dot(ns,V),0.,1.);
    float mirror=(.02+.98*pow(1.-facing,5.))*smoothly;
    vec3 around=vec3(.5,.85,1.)*bodyAlbedo.x*sunlight*max(up,0.)*exp(-rise*26.)*.5;
    // (the planet as it hangs there: its size, its lit side)
    float reach=RP/length(planetRel-rel);vec3 off=(R-planetF)/reach;float in2=dot(off,off);
    if(in2<1.3&&dot(R,planetF)>0.){
      float lit2=max(dot(off-planetF*sqrt(max(1.-in2,0.)),sunF),0.);
      around+=vec3(.3,.5,.8)*(1.5*sqrt(lit2))*(1.-smoothstep(.8,1.15,in2));
    }
    colour=mix(colour,around,mirror);
    // The sun's own image, a bright core, and round it its light on ice that is not quite even, drawn out into streaks
    // along the look: brighter than white and rolled off, not cut, so it glows from the middle.
    vec3 level=normalize(p-Gt*.05);
    float fresnel=.02+.98*pow(1.-clamp(dot(V,H),0.,1.),5.),ndh=max(dot(level,H),0.);
    float streak=.35+1.3*smoothstep(.3,.7,r1.x*.5+r2.x*.5),wide=mix(.42,.135+.04*streak,smoothly);
    float n=2./(wide*wide*wide*wide)-2.,broad=pow(ndh,n)*(n+2.)*.125*mix(1.,streak,smoothly);
    float core=smoothly*exp(-(1.-min(ndh,1.))*22000.)*900.;
    float glint=(broad+core)*fresnel;glint=glint/(1.+glint*.09)*max(up,0.)*shadow;
    colour+=sunlight*glint*smoothly*smoothly;
  }
#if TERRAIN_OCTAVES>6
  {
    // Frost in the sun: more of it the lower it stands, none where a crystal is no longer a pixel wide.
    float size=max(pixel*2.6,.006),lod=log2(size),step0=exp2(floor(lod)),part=lod-floor(lod);
    float near=(1.-smoothstep(.03,.12,pixel))*(1.-bare)*open*shadow;
    if(near>0.)
      colour+=sunlight*near*1.5*(frostAt(det/step0,H)*(1.-part)+frostAt(det/(2.*step0),H)*part);
  }
#endif
  // Light of the planet, and an eye used to the dark (as on the Moon).
  // From far a dark ball; near the ground enough to land by.
  float even=(up+.075)/1.075,sunned=SUN_L*lookGain.x*.5*(even+sqrt(even*even+.006))*open;
  // The planet's light gives the land form, not brightness: a lighter middle of the night would leave a dark ring round it.
  float dark=mix(.055,.2,1.-smoothstep(8000.,70000.,crEye)),over=dot(p,planetF),moonlit=.4*(1.-dot(sunDir,toPlanet))*smoothstep(0.,.3,over);
  float form=mix(.35+.65*max(dot(N,V),0.),max(dot(N,planetF),0.)/max(over,.2),moonlit);
  colour+=base*vec3(.5,.7,1.)*.002;
  colour+=mix(base,vec3(.02,.22,.26),seams.x)*vec3(.52,.76,1.)*(beside(dark,sunned)*form);
  vec3 trans,haze=scatter(-planetRel,rd,dist,sunDir,trans);
  outgoingLight=colour*trans+haze*skyGain;
}
`;

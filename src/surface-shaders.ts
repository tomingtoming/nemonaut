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
import {MOON} from './celestial.js';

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
`;

/**
 * The cloud layer: a thin shell at RC whose cover is a function of the direction from the planet's
 * centre in a slowly drifting frame, so the dome (from below), the surface (from above) and the ground
 * shadows all agree. Needs `cloudFrame`, `cloudPhase`, the noise and the atmosphere chunks.
 */
export const cloudGLSL = `
uniform mat3 cloudFrame;uniform float cloudPhase;
// Cover 0..1 at the unit direction q; size is a pixel's extent in q.
float cloudCover(vec3 q,float size){
  float lod=log2(max(size,1e-9))+4.;
  // Weather systems; the finer cloud is carried along their contours (read from a blurred level), which
  // winds it into fronts and spirals.
  vec4 w=NOISE(q,1.9,vec3(.3,cloudPhase,.7),max(lod,-3.1));
  vec3 s=q+cross(q,w.yzw)*.009;
  // Fair weather where the launch site starts out (the layer drifts on from there).
  float shape=w.x*.36-.08*exp(-dot(q-vec3(0.,1.,0.),q-vec3(0.,1.,0.))*10.)+NOISE(s,15.,vec3(5.1,1.3,cloudPhase*3.),lod).x*.36;
  shape+=NOISE(s,117.,vec3(2.7,cloudPhase*9.,8.9),lod).x*.28;
#if CLOUD_OCTAVES>3
  shape+=(NOISE(s,930.,vec3(4.2,6.6,cloudPhase*27.),lod).x-.5)*.11;
#endif
  // Octaves smaller than a pixel average out; widening the threshold keeps the mean cover they gave.
  float soft=.04+.14*smoothstep(.0002,.002,size)+.16*smoothstep(.002,.02,size);
  return smoothstep(.56-soft,.56+soft,shape);
}
// Light blocked on the ground under the direction n (unit, inertial) from the planet's centre.
float cloudShadow(vec3 n,vec3 sun,float size){
  float mu=dot(n,sun);
  vec3 q=cloudFrame*normalize(n+(sun-n*mu)*((RC-RP)/RP/max(mu,.12)));
  return 1.-.62*cloudCover(q,max(size,.0004))*smoothstep(-.05,.1,mu);
}
// Colour (not premultiplied) and cover of the layer at p (from the centre) seen along d; below = 1 when
// the eye is under the layer and sees the shaded bases.
// size is a pixel's extent on the layer in radians (taken outside any branch by the caller).
vec4 cloudLayer(vec3 p,vec3 d,vec3 sun,float below,float size){
  vec3 n=normalize(p);
  float cover=cloudCover(cloudFrame*n,size);
  if(cover<.004)return vec4(0.);
  float mu=dot(n,sun);
  float shade=1.;
#ifdef CLOUD_LIGHT
  // Cover a little way toward the sun stands for the cloud's own thickness in the light's path.
  shade=exp(-1.6*cloudCover(cloudFrame*normalize(n+(sun-n*mu)*.0026),size));
#else
  shade=exp(-1.1*cover);
#endif
  vec3 direct=pow(sunTransmittance(RC,mu),vec3(.6))*SUN_L;
  vec3 ambient=skyAmbient(mu)*1.8;
  float forward=pow(max(dot(d,sun),0.),5.)*(1.-cover);
  // Thick cloud is dark from below and bright from above; thin edges glow toward the sun.
  float body=mix(1.1,mix(.95,.36,below),cover*cover);
  vec3 colour=direct*(mix(.35,1.,shade)*body+forward*1.5)*.95+ambient*mix(1.,.6,below*cover);
  return vec4(colour,cover);
}
`;

/** Uniform declarations of the planet and Moon surface shaders (prepended to the fragment shader). */
export const bodyParsGLSL = `
uniform mat3 surfaceRotation,noiseToFixed;
uniform vec3 planetRel,moonRel,sunDir,camDetail,seaCenter,north,waterColor,patchDir,hazeColor,moonDir;
uniform float surfaceTime,seaChord,waterDepth,patchCos,skyGain,day,hazeDensity,moonLight;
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
  float shafts=smoothstep(.16,.5,rays)*c*c*exp(-depth/22.)*light;
  return tint*(.55+1.1*smoothstep(-.5,1.,dot(d,up))+shafts*3.5)+vec3(.3,.6,.5)*pow(c,10.)*exp(-depth/16.)*light*.35;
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
#ifdef BODY_GLOBE
  // The surface patch follows the craft and is exact there; under it the coarse globe would only cost.
  if(dot(nw,patchDir)>patchCos)discard;
#endif
  // surfaceRotation takes inertial axes to the body-fixed frame turned by a fixed, oblique rotation:
  // near the launch site the ground would otherwise slice the noise lattice along its own planes, and
  // the lattice shows.
  vec3 p=surfaceRotation*nw,relF=surfaceRotation*rel,det=camDetail+relF;
  vec3 sunF=surfaceRotation*sunDir,rdF=surfaceRotation*rd,V=-rdF;
  float pixel=footprintOf(rel),lm=log2(pixel)+4.,lp=lm-log2(RP);
  float mus=dot(p,sunF);
  // Metres to the shore, positive on land: the field of coast.ts over its slope along the ground.
  vec3 pFixed=noiseToFixed*p,coastSlope;
  float coastValue=coastField(pFixed,pixel/RP,coastSlope);
  coastSlope-=pFixed*dot(coastSlope,pFixed);
  float shoreM=-coastValue*RP/max(length(coastSlope),RP*.05);
  float siteM=(length(p-seaCenter)-seaChord)*RP;
  // The drawn waterline wanders a few metres about the true one and breathes with the swash.
  vec4 n5=NOISE(det,.01,vec3(.5,.25,.75),lm),n6=NOISE(det,.08,vec3(.1,.6,.3),lm);
  float close=1.-smoothstep(.5,4.,pixel);
  shoreM+=close*((n5.x-.5)*9.+(n6.x-.5)*6.+1.3*sin(surfaceTime*.55+n5.x*25.));
  float edge=max(fwidth(shoreM),.02),wet=1.-smoothstep(-edge,edge,shoreM);
  vec3 sunT=sunTransmittance(RP+2.,mus);
  // A display has no eye's adaptation: twilight and night ground gets more of the sky than it is due.
  vec3 sunL=pow(sunT,vec3(.6))*SUN_L,amb=skyAmbient(mus)*(1.+1.6*(1.-smoothstep(-.12,.3,mus)))+vec3(.012,.017,.028);
  vec3 moonF=surfaceRotation*moonDir,moonL=vec3(.5,.66,1.)*moonLight;
  float shadow=1.;
#if defined(USE_SHADOWMAP)&&NUM_DIR_LIGHT_SHADOWS>0
  if(receiveShadow){
    DirectionalLightShadow ls=directionalLightShadows[0];
    shadow=getShadow(directionalShadowMap[0],ls.shadowMapSize,ls.shadowIntensity,ls.shadowBias,ls.shadowRadius,vDirectionalShadowCoord[0]);
  }
#endif
#ifdef CLOUD_SHADOWS
  shadow*=cloudShadow(nw,sunDir,pixel/RP);
#endif
  vec4 n3=NOISE(p,95.,vec3(8.3,2.2,5.9),lp);
  vec4 n4=NOISE(p,770.,vec3(1.9,4.4,7.3),lp);
  vec3 colour=vec3(0.);
  if(wet<1.){
    vec4 n1=NOISE(p,1.43,vec3(.31,.77,.12),max(lp,-2.6));
    vec4 n2=NOISE(p+cross(p,n1.yzw)*.012,11.7,vec3(3.1,7.9,1.7),lp);
#if TERRAIN_OCTAVES>6
    vec4 n7=NOISE(det,.64,vec3(.7,.2,.9),lm);
    vec4 n8=NOISE(det,5.12,vec3(.4,.8,.15),lm);
    vec4 n9=NOISE(det,40.96,vec3(.3,.9,.6),lm);
#else
    vec4 n7=NOISE(det,.64,vec3(.7,.2,.9),lm),n8=vec4(.5,0.,0.,0.),n9=n8;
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
    land=mix(land,savanna*vec3(.9,1.,.85),green*smoothstep(.35,.85,n5.x*.5+n4.x*.5)*.65);
    land=mix(land,vec3(.07,.1,.035),green*smoothstep(.4,.85,n6.x*.45+n5.x*.55)*.5);
    land*=.78+.44*n3.x;
    // Bare soil where the turf is worn, and tracks: thin level lines of the field-scale noise.
    float soil=green*smoothstep(.6,.74,n6.x*.55+n7.x*.45);
    float track=(1.-smoothstep(.012,.03,abs(n5.x-.5+(n6.x-.5)*.1)))*smoothstep(.5,.62,n4.x)*(1.-smoothstep(3.,20.,pixel))*green;
    land=mix(land,vec3(.25,.19,.12),max(soil*.8,track*.85));
    // Rock breaking the surface.
    float outcrop=smoothstep(.69,.78,n6.x*.45+n5.x*.3+n7.x*.25)*(1.-.5*green)+mount*.3;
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
    // Grain down to the blade: tufts and gaps at half a metre, speckle at centimetres.
    float plant=(1.-beach)*(1.-snow)*(1.-.6*min(outcrop,1.));
    float tuft=smoothstep(.36,.64,n8.x*.7+n7.x*.3);
    land*=mix(1.,mix(.66,1.22,tuft),plant)*(.84+.32*smoothstep(.3,.7,n9.x));
    land*=mix(vec3(1.1,1.,.84),vec3(.9,1.,1.08),n7.x)*(.8+.4*n6.x);
    // Relief exists only in the normal: the collision surface is the smooth sphere.
    float rough=mix(.55,1.7,mount)*(1.-.6*beach);
    vec3 G=n2.yzw*.07+(n3.yzw*.2+n4.yzw*.22)*rough+n5.yzw*.16+n6.yzw*(.2+.3*outcrop)+n7.yzw*(.26+.3*outcrop)+n8.yzw*.3+n9.yzw*.22;
    G*=1.-.75*beach;
    // The beach falls toward the water: its face catches or loses the sun.
    G-=normalize(transpose(noiseToFixed)*coastSlope+1e-9)*(.14*(1.-smoothstep(0.,70.,shoreM))*beach);
    vec3 N=normalize(p-(G-p*dot(G,p)));
    // Plants catch a low sun that bare, level ground would not: the light wraps a little.
    float wrap=.22*(1.-snow)*(1.-.5*mount);
    float ndl=max((dot(N,sunF)+wrap)/(1.+wrap),0.)*smoothstep(-.03,.04,mus);
    colour=land*(sunL*ndl*shadow+amb*(.7+.3*dot(N,p))*(.75+.25*n6.x)*1.35+moonL*max(dot(N,moonF),0.));
  }
  if(wet>0.){
    float depthM=max(-shoreM,0.),t=surfaceTime;
    vec4 w1=fbm3(det*.025+vec3(t*.0234375,t*.0078125,t*.0078125),lm+log2(.025));
    vec4 w2=fbm3(det*.2+vec3(-t*.0625,t*.03125,t*.09375),lm+log2(.2));
    vec4 w3=fbm3(det*1.6+vec3(t*.3125,t*.125,-t*.21875),lm+log2(1.6));
    float calm=.35+.65*smoothstep(0.,80.,depthM);
    vec3 Gw=(w1.yzw*.03+w2.yzw*.05+w3.yzw*.055)*calm;
    vec3 N=normalize(p-(Gw-p*dot(Gw,p)));
    vec3 water;
    if(dot(V,p)<0.){
      // From below: the sky fills Snell's window, total reflection of the deep surrounds it.
      float ci=dot(rdF,N),window=smoothstep(.6,.7,ci);
      vec3 through=refract(rdF,-N,1.333);
      float up=max(dot(through,p),0.);
      vec3 sky=amb*(1.5+2.7*pow(1.-up,3.))+sunT*pow(max(dot(through,sunF),0.),900.)*40.;
      water=mix(waterColor*.55,sky*.9+waterColor*.4,window);
    }else{
      float ndv=max(dot(N,V),.02),fresnel=.02+.98*pow(1.-ndv,5.);
      vec3 R=reflect(rdF,N);R=normalize(R+p*max(-dot(R,p),0.)*1.02);
      float up=max(dot(R,p),0.);
      // The reflected sky: mean radiance brightening toward the horizon, plus the sun's haze glow.
      vec3 sky=amb*(1.3+3.4*pow(1.-up,3.))+sunT*miePhase(dot(R,sunF))*(skyGain*SUN_E*BM*HM/(up+.15));
      // Sun glitter; waves smaller than a pixel widen the lobe instead of vanishing.
      float alpha=mix(.03,.2,smoothstep(.01,2.5,pixel)),a2=alpha*alpha;
      vec3 H=normalize(V+sunF);float ndh=max(dot(N,H),0.),den=ndh*ndh*(a2-1.)+1.;
      float glint=a2/(3.14159*den*den)*(.02+.98*pow(1.-max(dot(V,H),0.),5.))/(4.*ndv);
      vec3 spec=sunT*min(SUN_E*glint,28.)*step(0.,dot(N,sunF))*shadow;
      // The bottom falls away unevenly: shelves, bars and reef patches reach far out from some shores,
      // so the shallows are not a ring.
      float shelf=depthM*(.35+1.5*smoothstep(.3,.7,n4.x))*(.7+.6*n3.x);
      float bars=smoothstep(.5,.72,n5.x*.55+n4.x*.45)*exp(-depthM/1400.);
      vec3 body=mix(vec3(.004,.024,.055),vec3(.008,.07,.11),exp(-shelf/1800.));
      body=mix(body,vec3(.016,.16,.17),max(exp(-shelf/260.),bars*.7));
      body=mix(body,vec3(.2,.26,.19),exp(-shelf/20.)*.65);
      body*=sunL*max(mus,0.)*(.55+.45*shadow)+amb+moonL*max(dot(p,moonF),0.);
      water=mix(body,sky,fresnel)+spec;
      // Surf breaks in sets along some stretches of shore and not others.
      float stretch=.15+.85*smoothstep(.35,.6,n4.x*.6+n5.x*.4);
      float foam=smoothstep(.5,.85,w3.x*.55+w2.x*.55)*exp(-depthM/(4.+5.*w1.x))*stretch;
      // The swash: a thin line of foam at the very edge, everywhere.
      foam+=(1.-smoothstep(0.,1.6+1.5*w2.x,depthM))*(.55+.45*w3.x);
      foam+=smoothstep(.55,.95,sin(depthM*.42-t*.8+w1.x*9.))*exp(-depthM/16.)*.5*stretch*smoothstep(.4,.6,w2.x);
      foam+=smoothstep(.74,.9,w2.x*.55+w3.x*.45)*.3*calm*(1.-smoothstep(.3,2.,pixel));
      foam*=1.-smoothstep(1.5,8.,pixel);
      water=mix(water,(sunL*max(mus,0.)*shadow+amb)*.85,clamp(foam,0.,1.));
    }
    colour=mix(colour,water,wet);
  }
#ifdef CLOUDS
  {
    float re=length(eye);
    if(waterDepth<=0.&&re>RC){
      float b=dot(eye,rd);vec3 perp=eye-rd*b;float h2=RC*RC-dot(perp,perp);
      if(h2>0.){
        float tc=-b-sqrt(h2);
        if(tc>0.&&tc<dist){
          vec4 c=cloudLayer(eye+rd*tc,rd,sunDir,0.,pixel/RP);
          // Seen edge-on the layer would alias into dashes along the limb: it thins out instead.
          colour=mix(colour,c.rgb,c.a*smoothstep(20.,300.,re-RC)*smoothstep(.03,.22,-dot(rd,normalize(eye+rd*tc))));
        }
      }
    }
  }
#endif
  vec3 trans,haze=scatter(eye,rd,dist,sunDir,trans);
  colour=colour*trans+haze*skyGain;
  // Low haze, denser than the air model's: the horizon is a few kilometres off on this small planet and
  // would cut the sky like a knife. The same fog is handed to three.js for everything else in the scene.
  float hazed=hazeDensity*dist;
  colour=mix(hazeColor,colour,exp(-hazed*hazed));
  if(waterDepth>0.){
    float fogged=.012*dist;
    colour=mix(waterVolume(rd,normalize(eye),sunDir,waterColor,waterDepth,day,surfaceTime),colour,exp(-fogged*fogged));
  }
  outgoingLight=colour;
}
`;

/**
 * The Moon: maria, crater fields at up to fourteen scales from the cell volume, regolith grain, airless
 * lighting (a Lambert / Lommel-Seeliger blend with an opposition surge), the planet's light on the night
 * side and the planet's air in front of it when seen from the ground.
 */
export const moonGLSL = `
{
  mat3 toWorld=transpose(mat3(viewMatrix));
  vec3 rel=toWorld*(-vViewPosition),rd;float dist;
  if(isOrthographic){rd=toWorld*vec3(0.,0.,-1.);dist=vViewPosition.z;}else{dist=length(rel);rd=rel/max(dist,1e-6);}
  vec3 p=normalize(rel-moonRel);
#ifdef BODY_GLOBE
  if(dot(p,patchDir)>patchCos)discard;
#endif
  // Everything below is in the noise frame (surfaceRotation: a fixed oblique turn, see the planet).
  p=surfaceRotation*p;
  vec3 det=camDetail+surfaceRotation*rel,sunF=surfaceRotation*sunDir,V=-(surfaceRotation*rd);
  float footprint=footprintOf(rel),lm=log2(footprint)+4.,lp=lm-log2(${MOON.radius.toFixed(1)});
  vec4 m1=NOISE(p,1.1,vec3(.2,.6,.4),lp);
  vec4 m2=NOISE(p,9.,vec3(4.4,1.2,7.7),lp);
  vec4 m3=NOISE(p,75.,vec3(2.8,9.1,3.3),lp);
  float mare=smoothstep(.48,.56,m1.x+(m2.x-.5)*.18);
  // Regolith is dark; the frame is exposed for it by the harsh, unfilled sunlight.
  float albedo=mix(.27,.09,mare)*(.8+.4*m2.x)*(.88+.24*m3.x);
  vec3 G=(m2.yzw*.08+m3.yzw*.2)*(1.-.6*mare);
  float fresh=1.-.55*mare;
  G+=craters(p*3.+vec3(.3,.1,.7),${(MOON.radius / 3).toFixed(1)},footprint,albedo)*fresh;
  G+=craters(p*14.+vec3(5.7,2.3,.9),${(MOON.radius / 14).toFixed(1)},footprint,albedo)*fresh;
  G+=craters(p*65.+vec3(1.1,7.4,3.6),${(MOON.radius / 65).toFixed(1)},footprint,albedo);
  G+=craters(p*300.+vec3(8.2,4.9,6.3),${(MOON.radius / 300).toFixed(1)},footprint,albedo);
  G+=craters(det*.01+vec3(.1,.7,.4),100.,footprint,albedo);
  G+=craters(det*.08+vec3(.6,.4,.8),12.5,footprint,albedo);
  G+=craters(det*.64+vec3(.9,.2,.6),1.5625,footprint,albedo)*.7;
#if TERRAIN_OCTAVES>6
  G+=craters(p*6.5+vec3(2.2,6.1,4.3),${(MOON.radius / 6.5).toFixed(1)},footprint,albedo)*fresh;
  G+=craters(p*30.+vec3(7.7,3.5,1.6),${(MOON.radius / 30).toFixed(1)},footprint,albedo);
  G+=craters(p*140.+vec3(4.6,8.8,2.9),${(MOON.radius / 140).toFixed(1)},footprint,albedo);
  G+=craters(p*640.+vec3(3.3,.8,2.1),${(MOON.radius / 640).toFixed(1)},footprint,albedo);
  G+=craters(det*.025+vec3(.5,.3,.1),40.,footprint,albedo);
  G+=craters(det*.2+vec3(.2,.9,.5),5.,footprint,albedo)*.85;
  G+=craters(det*1.6+vec3(.7,.6,.2),.625,footprint,albedo)*.6;
  G+=rocks(det*.8+vec3(.4,.1,.8),1.25,footprint,albedo);
#endif
  G+=rocks(det*3.2+vec3(.6,.7,.3),.3125,footprint,albedo);
  vec4 r1=NOISE(det,.32,vec3(.2,.5,.9),lm);
  vec4 r2=NOISE(det,2.56,vec3(.8,.1,.3),lm);
  vec4 r3=NOISE(det,20.48,vec3(.5,.9,.2),lm);
  G+=r1.yzw*.2+r2.yzw*.2+r3.yzw*.18;
  albedo*=(.88+.24*r1.x)*(.88+.24*r2.x)*(.85+.3*smoothstep(.3,.7,r3.x));
  vec3 N=normalize(p-(G-p*dot(G,p)));
  float ndl=max(dot(N,sunF),0.)*smoothstep(-.015,.03,dot(p,sunF)),ndv=max(dot(N,V),.05);
  float shadow=1.;
#if defined(USE_SHADOWMAP)&&NUM_DIR_LIGHT_SHADOWS>0
  if(receiveShadow){
    DirectionalLightShadow ls=directionalLightShadows[0];
    shadow=getShadow(directionalShadowMap[0],ls.shadowMapSize,ls.shadowIntensity,ls.shadowBias,ls.shadowRadius,vDirectionalShadowCoord[0]);
  }
#endif
  float diffuse=mix(ndl,2.*ndl/(ndl+ndv),.3);
  float surge=1.+.5*exp(-sqrt(2.*max(1.-dot(sunF,V),0.))/.11);
  vec3 tint=mix(vec3(1.,.965,.92),vec3(.94,.96,1.),m2.x);
  vec3 colour=albedo*tint*SUN_L*1.35*diffuse*surge*shadow;
  // The planet's light: a faint blue fill, strongest when the planet is full in the Moon's sky.
  vec3 toPlanet=normalize(planetRel-rel);
  colour+=albedo*vec3(.5,.7,1.)*(.012*(1.-dot(sunDir,toPlanet))*max(dot(N,surfaceRotation*toPlanet),0.)+.0015);
  vec3 trans,haze=scatter(-planetRel,rd,dist,sunDir,trans);
  outgoingLight=colour*trans+haze*skyGain;
}
`;

/** One scale of craters, and of rocks; declared for the Moon's shader only. */
export const craterGLSL = `
// u in cells of size cellM metres. Returns the slope to add and brightens the ejecta of young craters.
vec3 craters(vec3 u,float cellM,float footprint,inout float albedo){
  float w=1.-smoothstep(.1,.35,footprint/cellM);
  if(w<=0.)return vec3(0.);
  vec4 c=textureLod(noiseB,u*.125,log2(footprint/cellM)+3.);
  vec3 v=(c.xyz-.5)*2.;
  // A random number for the crater, from the cell its centre lies in (wrapped like the tile, so the
  // wrapped detail origin cannot re-roll it).
  float id=fract(sin(dot(mod(floor(u-v),8.),vec3(12.9898,78.233,37.719)))*43758.5453);
  float d=c.w,rad=mix(.08,.2,fract(id*7.31)),x=d/rad;
  // Everything ends within a quarter cell of the centre, before a neighbour's cell can begin.
  float present=step(.18,id)*w*(1.-smoothstep(.215,.25,d));
  // A parabolic bowl, a raised lip and an ejecta blanket falling away outside it: steep enough that a
  // low sun leaves the wall facing away from it in the dark.
  float slope=mix(2.*x,-2.4*exp(-(x-1.)*3.5),smoothstep(.82,1.12,x));
  float young=step(.6,id);
  albedo*=1.+present*(young*.45*exp(-max(x-1.,0.)*1.6)-.16*(1.-smoothstep(.4,1.,x)));
  // Rays of bright ejecta from the youngest.
  if(present*step(.82,id)>0.&&x>.9)albedo*=1.+present*.5*smoothstep(.56,.75,fbm3(v/max(d,1e-4)*2.6+id*31.,0.).x)*exp(-(x-1.)*.7);
  return v/max(length(v),1e-4)*(slope*.62*present);
}
// Rocks: the same cells read as small domes, dark on the side away from the sun.
vec3 rocks(vec3 u,float cellM,float footprint,inout float albedo){
  float w=1.-smoothstep(.06,.25,footprint/cellM);
  if(w<=0.)return vec3(0.);
  vec4 c=textureLod(noiseB,u*.125,log2(footprint/cellM)+3.);
  vec3 v=(c.xyz-.5)*2.;
  float id=fract(sin(dot(mod(floor(u-v),8.),vec3(41.31,17.77,63.19)))*24634.6345);
  float rad=mix(.03,.11,id*id),x=c.w/rad,present=step(.45,id)*w*(1.-smoothstep(.8,1.,x));
  albedo*=1.-present*.25;
  return v/max(length(v),1e-4)*(-2.2*x*present);
}
`;

export const skyVertexGLSL =
  'varying vec3 direction;void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';

/**
 * The sky dome. Rays that meet the ground are left black (the surface draws there, and with a
 * logarithmic depth buffer nothing is rejected early, so the march would be paid twice); with ENV_PASS
 * (the environment map of the craft) the ground is filled with a flat lit colour instead.
 */
export const skyFragmentGLSL = `
varying vec3 direction;
uniform vec3 sunDir,up,planetRel,moonRel,waterColor,hazeColor;
uniform float air,day,waterDepth,starVis,skyTime,skyGain,hazeDensity;
vec3 milkyWay(vec3 d){
  float lat=dot(d,vec3(.4122,.3533,-.8398)),band=exp(-lat*lat*13.);
  if(band<.012)return vec3(0.);
  vec4 n=fbm3(d*4.6+vec3(1.7,9.2,4.1),0.),m=fbm3(d*33.+vec3(6.1,2.5,8.8),1.);
  float dust=smoothstep(.45,.72,n.x*.55+m.x*.45)*exp(-lat*lat*60.);
  float glow=band*(.35+.65*n.x)*(.65+.35*m.x)*(1.-.45*dust);
  return (vec3(.78,.86,1.)*glow+vec3(.95,.95,1.)*exp(-lat*lat*80.)*m.x*.35)*.045;
}
void main(){
  vec3 d=normalize(direction),o=-planetRel,colour;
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
    vec3 om=-moonRel;float bm=dot(om,d);vec3 pm=om-d*bm;float im=${(MOON.radius ** 2).toFixed(1)}-dot(pm,pm);
    if(bm<0.&&im>0.){
      // The Moon's lit ground is what fills the craft's shadows there.
      colour=vec3(.27,.26,.25)*SUN_L*max(dot(normalize(om+d*(-bm-sqrt(im))),sunDir),0.);
    }else
#endif
    if(ground){
      vec3 n=normalize(o+d*tmax);float mu=dot(n,sunDir);
      colour+=trans*vec3(.2,.2,.15)*(pow(sunTransmittance(RP,mu),vec3(.6))*SUN_L*max(mu,0.)+skyAmbient(mu)*2.+vec3(.012,.017,.028));
    }else{
      float s=max(dot(d,sunDir),0.);
#ifndef ENV_PASS
      // The disc is clamped far below the sun's real radiance: bloom carries the glare.
      float disc=smoothstep(.99995,.999972,s);
      colour+=trans*vec3(1.,.95,.86)*(disc*(20.+8.*smoothstep(.99997,1.,s))+pow(s,2600.)*2.2+pow(s,220.)*.1);
      colour+=trans*milkyWay(d)*starVis;
#endif
#ifdef CLOUDS
      float h2=RC*RC-i2;
      if(h2>0.){
        float tc=ro<RC?-b+sqrt(h2):b<0.?-b-sqrt(h2):-1.;
        if(tc>0.){
          vec4 c=cloudLayer(o+d*tc,d,sunDir,ro<RC?1.:0.,pixelAngle*tc/RC);
          vec3 ct=segmentTransmittance(o,d,tc);
          float facing=abs(dot(d,normalize(o+d*tc)));
          colour=mix(colour,c.rgb*ct+colour*(1.-ct),c.a*smoothstep(20.,300.,abs(ro-RC))*smoothstep(.0,ro<RC?.06:.22,facing));
        }
      }
#endif
    }
#ifndef ENV_PASS
    // The sky sinks into the same low haze the ground fades to, so the two meet softly.
    float low=1.-abs(dot(d,normalize(o)));
    colour=mix(colour,hazeColor,min(hazeDensity*4500.,1.)*pow(low,30.)*.65);
#endif
  }
  // The glow round a low sun would clip to white: above sunlit-white level the sky rolls off, keeping its hue.
  float peak=max(max(colour.r,colour.g),colour.b);
  if(peak>1.1)colour*=(1.1+(peak-1.1)/(1.+(peak-1.1)/2.2))/peak;
  gl_FragColor=vec4(colour,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Distant relief, in the vertex shader of the surface caps only. Physics is a smooth sphere, so nothing a
 * craft can touch may move: the hills are multiplied by a factor that is 0 within 4 km of the craft (the
 * cap's centre) and of the eye and 1 from 9 km. Hills therefore flatten as you approach them. That is the
 * accepted trade-off for a horizon that is not a ruler line. The sea stays level.
 */
export const reliefParsGLSL = (planet: boolean): string => `
uniform mat3 surfaceRotation,noiseToFixed;uniform vec3 planetRel,moonRel;uniform highp sampler3D noiseA;
float reliefHeight(vec3 p){
${
  planet
    ? `  vec4 a=textureLod(noiseA,(p*1.43+vec3(.31,.77,.12))*.125,0.),b=textureLod(noiseA,(p*11.7+vec3(3.1,7.9,1.7))*.125,0.);
  vec4 c=textureLod(noiseA,(p*95.+vec3(8.3,2.2,5.9))*.125,1.),d=textureLod(noiseA,(p*330.+vec3(1.7,5.2,3.9))*.125,1.);
  float mount=smoothstep(.57,.72,a.x*.5+b.x*.3+c.x*.14+.03);
  return 2400.*mount*mount*(.5+c.x)+(300.*smoothstep(.4,.8,c.x)+90.*d.x)*(.4+1.2*b.x);`
    : `  vec4 b=textureLod(noiseA,(p*9.+vec3(4.4,1.2,7.7))*.125,0.),c=textureLod(noiseA,(p*75.+vec3(2.8,9.1,3.3))*.125,0.);
  vec4 d=textureLod(noiseA,(p*260.+vec3(6.3,2.9,4.1))*.125,1.);
  return 1100.*smoothstep(.4,.8,b.x)+420.*c.x+120.*d.x;`
}
}
`;
export const reliefVertexGLSL = (planet: boolean): string => `
{
  vec3 relV=transpose(mat3(viewMatrix))*mvPosition.xyz;
  float lift=smoothstep(4000.,9000.,min(length(position.xz),length(relV)));
  if(lift>0.){
    vec3 upV=normalize(relV-${planet ? 'planetRel' : 'moonRel'}),pV=surfaceRotation*upV;
${
  planet
    ? `    vec3 slopeV,fixedV=noiseToFixed*pV;float fieldV=coastField(fixedV,.0015,slopeV);
    slopeV-=fixedV*dot(slopeV,fixedV);
    lift*=smoothstep(150.,3500.,-fieldV*600000./max(length(slopeV),3e4));`
    : ''
}
    mvPosition.xyz+=mat3(viewMatrix)*upV*(reliefHeight(pV)*lift);
    gl_Position=projectionMatrix*mvPosition;
  }
}
`;

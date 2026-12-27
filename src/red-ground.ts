// Azuki as one sees it: rust and ochre dust on the level, bare rock in bands where it is steep, dark sand in the
// dunes and on the canyon's floor, frost at the poles, all under thin dusty air. The shapes are azuki-ground.ts's,
// read by every vertex of solid-ground.ts; here are the colours, the small things no wheel can feel, and the light.
import {DUNES, GROUND_RADIUS, VOLCANO, azukiGroundGLSL} from './azuki-ground.js';
import {HAZE, redAirGLSL} from './red-air.js';
import {solidPlaceGLSL} from './solid-ground.js';
import {DETAIL_PERIOD} from './surface-shaders.js';

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** Ripples on the sand: radians a metre in the body's axes, whole turns in the ground detail's period; along
 * the ground at the dunes and in most of the canyon. */
const RIPPLE = [2.1, 5.6, 3.35].map(
  k => (Math.round((k * DETAIL_PERIOD) / (2 * Math.PI)) * 2 * Math.PI) / DETAIL_PERIOD
);
/** Before the vertex shader's main(): needs nothing. `vGround`: the slope (body axes, metres a metre) and the height. */
export const redVertexParsGLSL = (edges: number): string => `
varying vec4 vGround;
${azukiGroundGLSL}
${solidPlaceGLSL(GROUND_RADIUS, edges)}
`;
/** In place of project_vertex. The place is worked out from the eye; the mesh's matrix gives the turn alone. */
export const redVertexGLSL = (edges: number): string => `
#include <project_vertex>
{
  vec3 upV,atV=solidPlace(upV);
  float highV=azukiHeight(upV.x,upV.y,upV.z);
  // The slope over as much ground as the grid can show.
  float spanV=max(2.,tileUp.w*${f(0.5 / edges)});
  vec3 aV=normalize(tileU.xyz-upV*dot(tileU.xyz,upV)),bV=cross(upV,aV),eV=upV+aV*(spanV/${f(GROUND_RADIUS)}),nV=upV+bV*(spanV/${f(GROUND_RADIUS)});
  vGround=vec4((aV*(azukiHeight(eV.x,eV.y,eV.z)-highV)+bV*(azukiHeight(nV.x,nV.y,nV.z)-highV))/spanV,highV);
  mvPosition=vec4(mat3(viewMatrix)*(mat3(modelMatrix)*(atV+upV*highV)),1.);
  // (the craft's shadow is looked up a little off the ground along this)
  transformedNormal=mat3(viewMatrix)*(mat3(modelMatrix)*upV);
  gl_Position=projectionMatrix*mvPosition;
}
`;
export const redParsGLSL = `
varying vec4 vGround;
${redAirGLSL}`;
export const redGLSL = `
{
  mat3 toWorld=transpose(mat3(viewMatrix));
  vec3 rel=toWorld*(-vViewPosition),rd;float dist;
  if(isOrthographic){rd=toWorld*vec3(0.,0.,-1.);dist=vViewPosition.z;}else{dist=length(rel);rd=rel/max(dist,1e-6);}
  vec3 upW=normalize(rel-moonRel),p=surfaceRotation*upW,relF=surfaceRotation*rel,own=noiseToFixed*p;
  vec3 det=camDetail+relF,sunF=surfaceRotation*sunDir,V=-(surfaceRotation*rd);
  float pixel=footprintOf(rel),lm=log2(pixel)+4.,lp=lm-log2(bodyR),high=vGround.w;
  vec3 slope=vGround.xyz*noiseToFixed;
  float steep=length(slope);
  vec4 m1=NOISE(p,1.3,vec3(.2,.6,.4),lp),m2=NOISE(p,9.,vec3(4.4,1.2,7.7),lp),m3=NOISE(p,75.,vec3(2.8,9.1,3.3),lp),m4=NOISE(p,640.,vec3(1.9,5.4,7.3),lp),m5=vec4(.5,0.,0.,0.);
  vec4 r1=vec4(.5,0.,0.,0.),r2=r1;
  if(pixel<30.)r1=NOISE(det,.045,vec3(.2,.5,.9),lm+clamp(lm-4.474,0.,1.));
  if(pixel<3.)r2=NOISE(det,.7,vec3(.8,.1,.3),lm+clamp(lm-.515,0.,1.));
  // What lies there. Dust: rust, paler ochre in broad provinces; darker where wind has swept the rock bare.
  float pale=.8*smoothstep(.48,.72,m1.x*.6+m2.x*.4),swept=smoothstep(.55,.7,m1.y*.09+.35*m2.x+.45*m1.x+.2*m3.x);
  vec3 dust=mix(vec3(.40,.145,.06),vec3(.53,.25,.115),pale)*(.82+.36*m3.x)*(.88+.24*m4.x);
  dust=mix(dust,vec3(.15,.075,.052),.85*swept*(1.-pale));
  // The great volcano: dusted pale outside, like the sweet it is named after, and dark red lava in its top.
  float fromTop=length(own-vec3(${VOLCANO.map(v => v.toFixed(7)).join(',')}))*bodyR;
  dust=mix(dust,vec3(.6,.34,.19)*(.82+.36*m3.x)*(.88+.24*m4.x),.7*smoothstep(125000.,70000.,fromTop+30000.*(m2.x-.5)));
  float lava=1.-smoothstep(14500.,16500.,fromTop+2500.*(m4.x-.5));
  dust=mix(dust,vec3(.15,.05,.034)*(.7+.6*m4.x),.88*lava);
  // Rock: beds of dark and pale stone, one over the other through the whole land, a little uneven.
  float rocky=smoothstep(.17,.36,steep+.12*(m4.x-.5)+.1*(r1.x-.5));
  if(rocky>0.)m5=NOISE(p,2600.,vec3(7.1,2.6,5.9),lp);
  // Those three know the place on the map and not the height: down a wall they run as gullies and spurs.
  vec3 rock=dust;
  if(rocky>0.){
    float gully=m4.x*.55+m5.x*.45,bed=high+240.*(m3.x-.5)+110.*(m4.x-.5)+60.*(m5.x-.5)+9.*(r1.x-.5),fine=log2(max(pixel*max(steep,.05),1e-3))+4.;
    float layers=fbm3(vec3(bed/900.,.31,.77),fine-9.81).x*.5+fbm3(vec3(bed/170.,.62,.18),fine-7.41).x*.5;
    rock=mix(vec3(.15,.075,.05),mix(vec3(.4,.19,.1),vec3(.54,.33,.2),smoothstep(.52,.66,layers)),smoothstep(.36,.52,layers))*(.8+.4*r1.x);
    rock=mix(vec3(.31,.135,.07),rock,.62);
    // Scree: rust dust and broken stone lie in the gullies and over the foot of the wall, the beds stand out on the spurs.
    float scree=1.-smoothstep(.4,.75,steep*.75+.9*(gully-.5)+.3);
    rock=mix(rock,dust*(.72+.3*r1.x),.85*scree);
  }
  vec3 ground=mix(dust,rock,rocky);
  // Dark sand: the dune sea and the canyon's floor; brighter dust settles in the troughs.
  vec3 sea=own-vec3(${DUNES.map(v => v.toFixed(7)).join(',')});
  float sand=max(1.-smoothstep(62000.,98000.,length(sea)*bodyR+30000.*(m3.x-.5)),.75*(1.-smoothstep(260.,900.,high+200.*(m3.x-.5))))*(1.-rocky);
  ground=mix(ground,mix(vec3(.138,.077,.058),vec3(.24,.128,.076),smoothstep(.3,.75,m4.x*.65+r1.x*.35)),.88*sand*(.45+.55*smoothstep(.42,.56,m2.x*.5+m3.x*.5)));
  // Frost: over the poles, ragged at its edge, thin on what faces the sun; a breath of it in the volcano's top.
  float cap=min(length(own-vec3(1.,0.,0.))/.236,length(own+vec3(1.,0.,0.))/.139);
  float icy,frost=1.-smoothstep(.86,1.02,cap+.5*(m3.x-.5)+.22*(m4.x-.5)+.1*(r1.x-.5));
  frost=max(frost,.75*smoothstep(13200.,15200.,high+1800.*(m4.x-.5)))*(1.-.8*smoothstep(.1,.3,steep));
  // Fine as sugar: bright, with blown dust in its hollows.
  icy=frost*(1.-.4*smoothstep(.55,.75,m4.x*.35+r1.x*.4+r2.x*.25));
  ground=mix(ground,vec3(.93,.9,.87),icy);
  // The small shapes, in the light only.
  vec3 G=slope+(m4.yzw*(.035+.3*rocky)+m3.yzw*.12*rocky+m5.yzw*.22*rocky+r1.yzw*(.07+.12*rocky))*(1.-.6*frost)+r2.yzw*(.08+.1*frost);
  float eyeHigh=length(moonRel)-bodyR;
  vec3 sunFlat=sunF-p*dot(sunF,p);
  crEye=max(eyeHigh-high,2.);crUp=p;crSun=sunFlat/max(length(sunFlat),1e-4);crTan=dot(sunF,p)/max(length(sunFlat),1e-4);
  float pits=1.,worn=.55*(1.-rocky)*(1.-sand)*(1.-frost);
  if(worn>.05){
#ifndef CRATER_SHADOWS
    // (one size only on \`low\`)
    G+=craters(p*190.+vec3(1.1,7.4,3.6),bodyR/190.,pixel,pits)*worn;
#else
    G+=craters(p*110.+vec3(1.1,7.4,3.6),bodyR/110.,pixel,pits)*worn;
    G+=craters(p*430.+vec3(8.2,4.9,6.3),bodyR/430.,pixel,pits)*worn;
    G+=craters(det*.01+vec3(.1,.7,.4),100.,pixel,pits)*worn;
#endif
  }
#ifdef GROUND_DETAIL
  if(pixel<.35){
    groundDetailAt(own,camTile+noiseToFixed*relF);
    // Grit and flakes of stone: fewer in the sand, hardly any through the frost, and more of them in some stretches.
    vec3 gritSlope;vec4 grit=groundRelief(earthMap,.64,gritSlope);
    float loose=(1.-.65*sand)*(1.-.6*frost),strewn=.45+.55*smoothstep(.4,.62,r1.x*.5+r2.x*.5);
    G+=(gritSlope*noiseToFixed)*(.42*loose*strewn);
    ground*=mix(1.,2.*grit.r*mix(.8,1.2,grit.a),loose*strewn);
#ifdef CRATER_SHADOWS
    // The same at four times the size, turned.
    grit=groundReliefTurned(earthMap,.15625,mat2(.6,-.8,.8,.6),gritSlope);
    G+=(gritSlope*noiseToFixed)*(.5*loose*strewn);
    ground*=mix(1.,2.*grit.r*mix(.85,1.15,grit.a),loose*strewn);
#endif
  }
#endif
  // Ripples on the sand, across the wind, where a pixel is finer than they are.
  if(sand>.05&&pixel<.35){
    float wave=dot(camTile+noiseToFixed*relF,vec3(${RIPPLE.map(v => v.toFixed(7)).join(',')}))+4.*r2.x+7.*r1.x;
    G+=(vec3(${RIPPLE.map(v => f(v / Math.hypot(...RIPPLE))).join(',')})*noiseToFixed)*cos(wave)*.24*sand*(1.-smoothstep(.08,.35,pixel));
  }
  // Small dunes on the backs of the great ones: too low and too broad for a wheel to feel.
  if(sand>.05&&pixel<14.){
    if(rocky<=0.)m5=NOISE(p,2600.,vec3(7.1,2.6,5.9),lp);
    float wave=dot(own,vec3(.12,.86,.5))*bodyR*.09+4.*m5.x+2.*m4.x;
    G+=(vec3(.12,.86,.5)*noiseToFixed)*(cos(wave)+.35*cos(2.*wave+.6))*.13*sand*(1.-smoothstep(5.,14.,pixel));
  }
  G-=p*dot(G,p);
  vec3 N=normalize(p-G);
  float mu=dot(p,sunF),lit=max(dot(N,sunF),0.)*smoothstep(-.03,.02,mu);
  float shadow=1.;
#if defined(USE_SHADOWMAP)&&NUM_DIR_LIGHT_SHADOWS>0
  if(receiveShadow){
    DirectionalLightShadow ls=directionalLightShadows[0];
    shadow=getShadow(directionalShadowMap[0],ls.shadowMapSize,ls.shadowIntensity,ls.shadowBias,ls.shadowRadius,vDirectionalShadowCoord[0]);
  }
#endif
  vec3 sun=SUN_L*lookGain.x*dustSun(mu,high);
  // The sky's light, tan like its dust, more of it deep down; and what the lit ground sends up into the shade.
  vec3 sky=vec3(.62,.43,.28)*SUN_L*lookGain.y*.44*smoothstep(-.18,.14,mu)*(.55+.45*exp(-high/${f(HAZE.height)}));
  float open=.55+.45*dot(N,p);
  vec3 colour=ground*(sun*lit*shadow*pits+(sky*open+vec3(.36,.17,.08)*SUN_L*.12*max(mu,0.)*(1.-open)*2.)*(.6+.4*pits));
  // Night: from orbit a dim ground, not a hole; near it enough to see by where one lands, on dark lava too.
  float close=1.-smoothstep(8000.,90000.,eyeHigh-high),sunned=dot(sun*max(mu,0.)+sky,vec3(.3333));
  colour+=mix(ground,vec3(.2,.17,.16),.45*close)*vec3(.6,.66,.85)*(beside(mix(.1,.85,close),sunned)*(.35+.65*max(dot(N,V),0.)));
  float veil=dustVeil(eyeHigh,high,dist);
  colour=mix(colour,dustGlow(rd,upW)*SUN_L*DUST_LIGHT,veil);
  // (No way from here passes through the home planet's air.)
  outgoingLight=colour;
}
`;

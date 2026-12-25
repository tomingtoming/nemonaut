// The ground of Oboro, drawn from some twenty kilometres down to the feet: oboro-ground.ts's heights at every vertex of
// solid-ground.ts, cracked plates and dust in the light that is left under the cloud, all fading into the murk. The
// colours and the haze are cloud-air.ts's, shared with the dome that stands round it.
import {CLOUD_NEAR} from './cloud-air.js';
import {OBORO_RADIUS, oboroGroundGLSL} from './oboro-ground.js';
import {solidPlaceGLSL} from './solid-ground.js';

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
/** Before the vertex shader's main(). `vGround`: the slope (body axes, metres a metre) and the height. */
export const dimVertexParsGLSL = (edges: number): string => `
varying vec4 vGround;
// The broadest noise of the ground (cloudGround): it changes over hundreds of metres, a look for each vertex is enough.
varying float vBroad;
uniform vec3 cloudEye;uniform mat3 cloudFixed;uniform highp sampler3D noiseA;
${oboroGroundGLSL}
${solidPlaceGLSL(OBORO_RADIUS, edges)}
`;
/** In place of project_vertex. The place is worked out from the eye; the mesh's matrix gives the turn alone. */
export const dimVertexGLSL = (edges: number): string => `
#include <project_vertex>
{
  vec3 upV,atV=solidPlace(upV);
  float highV=oboroHeight(upV.x,upV.y,upV.z),spanV=max(2.,tileUp.w*${f(0.5 / edges)});
  vec3 aV=normalize(tileU.xyz-upV*dot(tileU.xyz,upV)),bV=cross(upV,aV),eV=upV+aV*(spanV/${f(OBORO_RADIUS)}),nV=upV+bV*(spanV/${f(OBORO_RADIUS)});
  vGround=vec4((aV*(oboroHeight(eV.x,eV.y,eV.z)-highV)+bV*(oboroHeight(nV.x,nV.y,nV.z)-highV))/spanV,highV);
  vec3 fromEye=mat3(modelMatrix)*(atV+upV*highV);
  vBroad=textureLod(noiseA,(cloudEye+cloudFixed*fromEye)/25600.,0.).x;
  mvPosition=vec4(mat3(viewMatrix)*fromEye,1.);
  gl_Position=projectionMatrix*mvPosition;
}
`;
/** Before the fragment shader's main(): needs cloudUnderGLSL, and groundDetailGLSL's earthMap. */
export const dimParsGLSL = `varying vec4 vGround;varying float vBroad;
// Which of the ball's axes stands up most where the eye is: the small things are laid out flat across it. And how a craft
// stands there: how far its dust has settled (0: it does not stand), the radius of its foot.
uniform float cloudAxis;uniform vec2 cloudRest;
vec2 dimFlat(vec3 q){return cloudAxis<.5?q.yz:cloudAxis<1.5?q.xz:q.xy;}
vec3 dimLay(vec2 s){return cloudAxis<.5?vec3(0.,s):cloudAxis<1.5?vec3(s.x,0.,s.y):vec3(s,0.);}
// Slabs of rock a few metres across, by the places of their middles: the way to the nearest neighbour (xy), the metres to the
// joint with it (z), and in \`own\` a number of this slab's and one of the neighbour's.
vec3 dimSlab(vec2 at,vec2 bend,float wide,out vec2 own){
  vec2 p=at/wide+bend,c=floor(p),w=p-c,A=vec2(9.),B=vec2(9.);float a=99.,b=99.;own=vec2(0.);
  for(int i=0;i<9;i++){
    vec2 g=vec2(float(i%3)-1.,float(i/3)-1.);vec3 h=fract(vec3(mod(c+g,${f(CLOUD_NEAR)}/wide).xyx)*vec3(.1031,.103,.0973));h+=dot(h,h.yzx+33.33);
    h=fract((h.xxy+h.yzz)*h.zyx);vec2 to=g+.02+.96*h.xy-w;float s=dot(to,to);
    if(s<a){b=a;B=A;own.y=own.x;a=s;A=to;own.x=h.z;}else if(s<b){b=s;B=to;own.y=h.z;}
  }
  vec2 way=normalize(B-A);
  return vec3(way,dot(.5*(A+B),way)*wide);
}
`;
export const dimGroundGLSL = `
{
  vec3 rel=transpose(mat3(viewMatrix))*(-vViewPosition);float dist=length(rel),px=footprintOf(rel),crack;
  vec3 d=rel/max(dist,1e-4),up=normalize(rel-moonRel),upE=normalize(-moonRel),slope=transpose(cloudFixed)*vGround.xyz;
  vec3 way=cloudFixed*rel,q=cloudNear+way,rock=cloudGround(vBroad,way,dist,px,vGround.w,length(vGround.xyz),crack);
  vec2 lie=dimFlat(q),lieX=dFdx(dimFlat(way)),lieY=dFdy(dimFlat(way));
  // Light from the whole sky, a little more from where the sun is behind it all; what is small tilts it too.
  vec3 G=vec3(0.);vec4 ledge=vec4(0.);float far=9.,sunk=0.,open_=1.;
  // Where a craft stands: the dust it threw up lies about its foot, and little light comes in under it.
  vec3 off=rel-cloudCraft.xyz;off-=up*dot(off,up);float foot=length(off)-cloudRest.y,bank=0.;
  if(dist<400.){
#if GROUND_DETAIL>1
    vec4 n1=textureLod(noiseA,q/50.,log2(max(px*2.56,1.)));
#else
    // (On \`low\` one coarser look serves this and the bend of the joints: close by the tile has the detail.)
    vec4 n1=textureLod(noiseA,q/50.,max(log2(max(px*2.56,1.)),2.5));
#endif
    float near=smoothstep(400.,60.,dist);
    G+=(n1.yzw-.5)*mix(1.1,.5,smoothstep(40.,8.,dist))*near;rock*=mix(1.,.62+.76*n1.x,near);
    if(dist<220.){
#if GROUND_DETAIL>1
      vec4 bend=textureLod(noiseA,q/50.,4.);
#else
      vec4 bend=n1;
#endif
      // Slabs, their joints open where the ground is broken and full of dust elsewhere.
      float by=smoothstep(220.,50.,dist),open=smoothstep(.36,.54,bend.x),fine=smoothstep(70.,25.,dist);
      vec4 grit=vec4(.5),chips=vec4(.5);
      if(fine>0.){
#if GROUND_DETAIL<2
        // (Its level from the pixel, without the slant: half the price.)
        grit=textureLod(earthMap,lie*.64,log2(max(px*327.68,1.)));
#else
        grit=textureGrad(earthMap,lie*.64,lieX*.64,lieY*.64);
        // The same once more at four times the size, turned.
        const mat2 turned=mat2(.6,-.8,.8,.6)*.15625;
        chips=textureGrad(earthMap,turned*lie,turned*lieX,turned*lieY);
        chips.gb=(chips.gb-.5)*mat2(.6,-.8,.8,.6)+.5;
#endif
      }
      vec2 own;vec3 slab=dimSlab(lie,(bend.yz-.5)*1.2,6.25,own);
      far=slab.z+((grit.a-.5)*.07+(chips.a-.5)*.2+(n1.x-.5)*.25)*fine;
      if(cloudRest.x>0.)bank=cloudRest.x*smoothstep(.55,-.05,foot+(grit.a-.5)*.2+(n1.x-.5)*.5);
      open*=1.-bank;
      float wide=.015+.05*open,// (How far one pixel goes across the joint: little along the line of sight, much athwart.)
        soft=max(.8*(abs(dot(lieX,slab.xy))+abs(dot(lieY,slab.xy))),.012),gap=(1.-smoothstep(wide-soft,wide+soft,far))*min(1.,2.*wide/soft)*by*(.1+.9*open);
      // The slab's edge falls off to the joint, worn pale; the joint is dark, and so is what lies close beside it.
      float lip=smoothstep(wide+.1+soft,wide,far)*(1.-gap)*open*fine;
      vec3 side=dimLay(slab.xy);
      G-=side*(1.1*lip);
      // (Each slab leans its own way, some stand higher than the next.)
      G+=dimLay(vec2(own.x-.5,fract(own.x*7.31)-.5))*(.1*open*by);
      ledge=vec4(transpose(cloudFixed)*side,max(own.y-own.x,0.)*.07*open*fine);
      rock*=mix(1.,.8+.4*own.x,by*(.2+.8*open))*(1.+.3*lip);
      sunk=max(gap,.45*open*fine*exp(-max(far-wide,0.)/.09));
      // Dust and grit, more of both off the slabs; flakes on them.
      float rough=mix(.45,1.,open)*(.55+.6*smoothstep(.38,.6,n1.x))*(1.-.7*bank)*fine;
      G+=dimLay((grit.gb-.5)*(1.5*rough)+(chips.gb-.5)*(.85*rough));
      rock*=mix(1.,2.*grit.r*mix(.75,1.25,grit.a),fine*(1.-.6*bank))*mix(1.,2.*chips.r*mix(.8,1.2,chips.a),rough);
      // The bank of dust leans on the craft.
      rock=mix(rock,vec3(.6,.47,.33)*(.75+.5*grit.r),.6*bank);
      G-=cloudFixed*(off/max(length(off),.05))*(.45*bank*(1.-bank)*2.);
    }
  }
  G=transpose(cloudFixed)*G+slope;
  G-=up*dot(G,up);vec3 n=normalize(up-G);
  vec3 sunward=sunDir-up*dot(sunDir,up);
  float light=(.45+.55*dot(n,up))*(1.+1.3*dot(n-up*dot(n,up),sunward/max(length(sunward),.2)));
  if(cloudRest.x>0.)open_=1.-.7*cloudRest.x*exp(-max(foot,0.)/.11);
  float day=cloudDayOf(dot(up,sunDir))+CLOUD_NIGHT;
  vec3 colour=rock*cloudDaylight(vGround.w)*(max(light,.15)*day*cloudShade(rel-cloudCraft.xyz,up)*open_*(1.-.8*sunk));
  colour+=rock*(cloudLit(rel,n,up,ledge,far,.02+.5*px)*(.75*(1.-.85*sunk))+vec3(.8,.82,1.)*(cloudFlash.w*.3*exp(-.06*pow(length(upE-cloudFlash.xyz)*CLOUD_R/22000.,2.))));
  float veil=1.-exp(-cloudMurkPath(cloudHigh,vGround.w,dist)*MURK_K);
  colour=mix(colour,cloudMurk(d,upE,cloudHigh)*day,veil);
  if(cloudHigh>SCUD)colour=cloudScud(colour/day,d,upE,cloudFixed*d,cloudHigh,px/dist)*day;
  colour=cloudPassing(colour,d,upE,cloudFixed*d,cloudHigh,px/dist,day,dist);
  outgoingLight=colour+cloudBeamed(d,dist);
}
`;

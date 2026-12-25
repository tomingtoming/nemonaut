// The ground of Oboro, drawn from some twenty kilometres down to the feet: oboro-ground.ts's heights at every vertex of
// solid-ground.ts, cracked plates and dust in the light that is left under the cloud, all fading into the murk. The
// colours and the haze are cloud-air.ts's, shared with the dome that stands round it.
import {OBORO_RADIUS, oboroGroundGLSL} from './oboro-ground.js';
import {solidPlaceGLSL} from './solid-ground.js';

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
/** Before the vertex shader's main(). `vGround`: the slope (body axes, metres a metre) and the height. */
export const dimVertexParsGLSL = (edges: number): string => `
varying vec4 vGround;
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
  mvPosition=vec4(mat3(viewMatrix)*(mat3(modelMatrix)*(atV+upV*highV)),1.);
  gl_Position=projectionMatrix*mvPosition;
}
`;
/** Before the fragment shader's main(). */
export const dimParsGLSL = 'varying vec4 vGround;\n';
export const dimGroundGLSL = `
{
  vec3 rel=transpose(mat3(viewMatrix))*(-vViewPosition);float dist=length(rel),px=footprintOf(rel),crack;
  vec3 d=rel/max(dist,1e-4),up=normalize(rel-moonRel),upE=normalize(-moonRel),slope=transpose(cloudFixed)*vGround.xyz;
  vec3 way=cloudFixed*rel,q=cloudNear+way,rock=cloudGround(way,dist,px,vGround.w,length(vGround.xyz),crack);
  // Light from the whole sky, a little more from where the sun is behind it all; what is small tilts it too.
  vec3 G=slope;
  if(dist<900.){
    vec4 n1=textureLod(noiseA,q/50.,log2(max(px*2.56,1.))),n2=textureLod(noiseA,q/6.25,log2(max(px*20.48,1.)));
    G+=transpose(cloudFixed)*((n1.yzw-.5)*1.1*smoothstep(900.,200.,dist)+(n2.yzw-.5)*1.3*smoothstep(90.,10.,dist));
  }
  G-=up*dot(G,up);vec3 n=normalize(up-G);
  vec3 sunward=sunDir-up*dot(sunDir,up);
  float light=(.45+.55*dot(n,up))*(1.+.9*dot(n-up*dot(n,up),sunward/max(length(sunward),.2)));
  float day=cloudDayOf(dot(up,sunDir))+CLOUD_NIGHT;
  vec3 colour=rock*cloudDaylight(vGround.w)*(max(light,.15)*day*cloudShade(rel-cloudCraft.xyz,up));
  colour+=rock*(cloudLit(rel,n)*.6+vec3(.8,.82,1.)*(cloudFlash.w*.3*exp(-.06*pow(length(upE-cloudFlash.xyz)*CLOUD_R/22000.,2.))));
  float veil=1.-exp(-cloudMurkPath(cloudHigh,vGround.w,dist)*MURK_K);
  colour=mix(colour,cloudMurk(d,upE,cloudHigh)*day,veil);
  if(cloudHigh>SCUD)colour=cloudScud(colour/day,d,upE,cloudFixed*d,cloudHigh,px/dist)*day;
  colour=cloudPassing(colour,d,upE,cloudFixed*d,cloudHigh,px/dist,day,dist);
  outgoingLight=colour+cloudBeamed(d,dist);
}
`;

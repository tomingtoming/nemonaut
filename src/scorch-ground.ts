// The burnt ring on the ground of home (scorch.ts): shaders and the uniforms they share. The ground's own shader draws it
// wherever on the planet it is and from any height; the turf and the runway take the same radii, so all end along one edge.
import * as T from 'three';

/** The greatest so many are drawn. */
export const SCARS = 3;
const vectors = () => Array.from({length: SCARS}, () => new T.Vector4());
export const scorchUniforms = {
  /** How many there are; 0: nothing of all this is worked out. */
  scorchCount: {value: 0},
  /** Radii (m): cleared by the wave so far, glass, burnt, singed. */
  scorchReach: {value: vectors()},
  /** How far (m) woods lie on the ground by now, and how hot the glass still is (1 to 0). */
  scorchMore: {value: vectors()},
  /** The same places in the pad's frame (x and z), burnt and singed, for what stands there. */
  scorchSite: {value: vectors()}
};
/** The places under them on home as it turns (m from its middle), and the radii of their bowls. */
export const scorchFeet: {at: T.Vector3; bowl: number}[] = [];
/** Puts them where an eye at that place of home sees them: in doubles here, metres from it in the shader. */
export function viewScorch(eye: T.Vector3, into: readonly T.Vector4[]): void {
  for (const [i, {at, bowl}] of scorchFeet.entries())
    into[i]?.set(at.x - eye.x, at.y - eye.y, at.z - eye.z, bowl);
}
/** Each ground has the places for the eye it is seen with (the map has one of its own); the rest they share. */
export const eyesScorch = vectors;
export const groundScorch = {
  scorchCount: scorchUniforms.scorchCount,
  scorchReach: scorchUniforms.scorchReach,
  scorchMore: scorchUniforms.scorchMore
};
export const scorchParsGLSL = `
uniform int scorchCount;
uniform vec4 scorchAt[${SCARS}],scorchReach[${SCARS}],scorchMore[${SCARS}];
// Whether a paving at rel (from the eye, body-fixed) is gone, and the ground shows.
bool scorchBare(vec3 rel){
  for(int i=0;i<scorchCount;i++)if(length(rel-scorchAt[i].xyz)<scorchReach[i].x*1.05+2.)return true;
  return false;
}
// Burns the land at rel: changes its colour and adds to its slope (body-fixed axes). wild is noise about 0 of several
// sizes, grain that of a few metres. x: how much of what grew there is gone; y: how glassy; z: how hot.
vec3 scorchLand(vec3 rel,float wild,float grain,inout vec3 land,inout vec3 slope){
  vec3 done=vec3(0.);
  for(int i=0;i<scorchCount;i++){
    vec3 from=rel-scorchAt[i].xyz;vec4 reach=scorchReach[i];
    float d=length(from),far=d*(1.+.5*wild);
    if(d>1.5*max(reach.w,scorchMore[i].x))continue;
    vec3 out3=from/max(d,1e-3);
    // The woods lie, what grew is grey with dust.
    float laid=scorchMore[i].x>0.?1.-smoothstep(.6*scorchMore[i].x,scorchMore[i].x,far):0.;
    land=mix(land,vec3(.15,.125,.085)*(.7+.6*grain),.6*laid);
    float singed=reach.w>0.?1.-smoothstep(.75*reach.w,reach.w,far):0.;
    land=mix(land,vec3(.21,.15,.07)*(.6+.8*grain),.85*singed);
    float burnt=reach.z>0.?1.-smoothstep(.72*reach.z,reach.z,far):0.;
    // Soot, and ash where the wind of it has swept it together.
    vec3 soot=mix(vec3(.02,.018,.016),vec3(.055,.051,.047),smoothstep(.5,.85,grain)*.6);
    land=mix(land,soot*(.75+.5*grain),.96*burnt);
    float glass=reach.y>0.?1.-smoothstep(.55*reach.y,reach.y,far):0.;
    land=mix(land,mix(vec3(.011,.014,.012),vec3(.03,.034,.028),smoothstep(.4,.75,grain)),glass);
    // The bowl: a slope and a rim, in the light only. Where it is, it lay under the fire: bare earth, melted over.
    float bowl=scorchAt[i].w,x=bowl>0.?d*(1.+.35*wild+.1*(grain-.5)*min(bowl/60.,1.))/bowl:9.;
    if(x<2.6){
      float wall=mix(x*x*.7,-.26*exp(-max(x-1.,0.)*3.),smoothstep(.82,1.18,x));
      slope+=out3*mix(wall,0.,smoothstep(1.8,2.6,x));
      // What was thrown out of it lies round it, paler than the soot, in rays; its floor is a crust of slag.
      float turn=atan(dot(out3,vec3(.36,.48,-.8)),dot(out3,vec3(.8,-.6,0.)))+.5*wild+.25*(grain-.5);
      float ray=clamp(.45+.4*sin(turn*7.+1.3)*sin(turn*19.)+.35*sin(turn*11.+2.*sin(turn*3.))+.7*(grain-.5),0.,1.);
      land=mix(land,vec3(.15,.128,.1)*(.6+.8*grain),(.35+.5*ray)*(1.-smoothstep(1.,1.5+1.1*ray,x))*smoothstep(.55,.95,x));
      land=mix(land,vec3(.05,.05,.042)*(.4+1.2*grain),1.-smoothstep(.3,.8,x));
    }
    done=max(done,vec3(max(max(burnt,.9*laid),glass),glass,glass*scorchMore[i].y));
  }
  return done;
}
`;
/** For the turf (scenery-vegetation.ts), in the pad's frame: what is left of it, and how singed that is. */
export const turfScorchGLSL = `
uniform int scorchCount;
uniform vec4 scorchSite[${SCARS}];
vec2 turfScorch(vec2 p){
  vec2 left=vec2(1.,0.);
  for(int i=0;i<scorchCount;i++){
    float d=length(p-scorchSite[i].xy);
    left=vec2(min(left.x,smoothstep(.75*scorchSite[i].z,scorchSite[i].z,d+.01)),max(left.y,1.-smoothstep(.8*scorchSite[i].w,scorchSite[i].w,d)));
  }
  return left;
}
`;

// The clouded planet from outside: the top of its cloud, on a ball that stands where the cloud ends (in the place of
// airlessGLSL, surface-shaders.ts). The look is cloud-air.ts's, which the dome takes over with as one comes down to it.
export const cloudBallGLSL = `
{
  mat3 toWorld=transpose(mat3(viewMatrix));
  vec3 rel=toWorld*(-vViewPosition);float pixel=footprintOf(rel);
  if(isOrthographic){
    // (The map's picture of it: no eye anywhere, the ball seen by parallel rays, and no tone curve to hold its white.)
    vec3 p=surfaceRotation*normalize(rel-moonRel);float lp=log2(pixel/bodyR)+4.;
    outgoingLight=.72*cloudTopLit(p,surfaceRotation*sunDir,north,surfaceRotation*(toWorld*vec3(0.,0.,-1.)),1.e7,lp,cloudHeaps(p,north,lp));
  }else{
    float dist=length(rel);
    outgoingLight=cloudSea(rel/dist,normalize(-moonRel),length(moonRel)-CLOUD_R,surfaceRotation,north,pixel/dist);
  }
}
`;

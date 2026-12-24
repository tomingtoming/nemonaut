// Highlights that hold still. A normal that turns within a pixel (a tube wall, a weld, a turned flange, a
// thin edge far away) reflects a whole cone of directions; shaded as one direction it flickers between black
// and white as the picture moves. three.js widens the highlight by how fast the geometry's own normal turns.
// Here the normal that is really shaded counts, with everything a material has bent it by: the spread it
// has within the pixel is added to the roughness (Tokuyoshi and Kaplanyan 2019).
//
// And they are limited. The samples of an edge are averaged before the picture is toned: one sample of a sun
// mirrored at fifty times white makes the whole pixel white, and the edge a row of steps. Above twice white,
// where the picture is white already, a highlight climbs slowly to six times white and no farther.
import * as T from 'three';
/** Share of the spread that is taken over, and its limit (in squared roughness squared). */
const SHARE = 0.5,
  LIMIT = 0.18;
const PEAK = [2, 4] as const;
/** GLSL that limits a reflection held in a vec3 variable. */
export const limited = (name: string): string =>
  `{ float peak = max( ${name}.r, max( ${name}.g, ${name}.b ) ), over = peak - ${PEAK[0].toFixed(1)}; if ( over > 0.0 ) ${name} *= ( ${PEAK[0].toFixed(1)} + over / ( 1.0 + over / ${PEAK[1].toFixed(1)} ) ) / peak; }`;
let installed = false;
/** Patches three.js's shader chunk once, before any material is compiled. */
export function installSpecularFilter(): void {
  if (installed) return;
  installed = true;
  for (const shader of [T.ShaderLib.standard, T.ShaderLib.physical]) {
    const gathered = 'vec3 totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;',
      coat = 'outgoingLight = outgoingLight * ( 1.0 - material.clearcoat * Fcc )';
    if (shader.fragmentShader.includes(gathered))
      shader.fragmentShader = shader.fragmentShader
        .replace(gathered, gathered + '\n' + limited('totalSpecular'))
        .replace(coat, limited('clearcoatSpecularDirect') + '\n' + coat);
  }
  const chunk = T.ShaderChunk.lights_physical_fragment,
    after = 'material.roughness = min( material.roughness, 1.0 );';
  if (!chunk.includes(after)) return;
  T.ShaderChunk.lights_physical_fragment = chunk.replace(
    after,
    `{
	vec3 turnX = dFdx( normal ), turnY = dFdy( normal );
	float spread = min( ${SHARE.toFixed(2)} * ( dot( turnX, turnX ) + dot( turnY, turnY ) ), ${LIMIT.toFixed(2)} ), sharp = material.roughness * material.roughness;
	material.roughness = sqrt( sqrt( sharp * sharp + spread ) );
}
` + after
  );
}

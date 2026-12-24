// Outline of a part for selection and hover. It is a BoxHelper to the code that drives it (setFromObject,
// update, visible), but what it draws is the part's silhouette: each mesh of the part is drawn again from
// its back faces, pushed outward along the normals by a few pixels (an inverted hull). All hulls of an
// outline share one material and the parts' own geometries: nothing is created per part but the meshes.
import * as T from 'three';
/** Outline width as a fraction of the viewport's height. */
const WIDTH = 0.0035;
export class PartOutline extends T.BoxHelper {
  private readonly hulls = new T.Group();
  private readonly pairs: [hull: T.Mesh, source: T.Mesh][] = [];
  private readonly hullMaterial: T.MeshBasicMaterial;
  private target: T.Object3D;
  /** False while the BoxHelper constructor runs its first update, before this class's fields exist. */
  private readonly ready: boolean;
  private outlined: T.Object3D | null = null;
  private outlinedMeshes = -1;
  constructor(object: T.Object3D, color: T.ColorRepresentation) {
    super(object, color);
    this.target = object;
    // The box itself is not drawn; its bounds are still kept up to date.
    this.material.visible = false;
    this.hullMaterial = new T.MeshBasicMaterial({color, side: T.BackSide, fog: false});
    this.hullMaterial.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec3 hullNormal = normalMatrix * normal;
        vec2 hullDirection = hullNormal.xy / max(length(hullNormal.xy), 0.0001);
        hullDirection.x *= projectionMatrix[0][0] / projectionMatrix[1][1];
        gl_Position.xy += hullDirection * gl_Position.w * ${(2 * WIDTH).toFixed(5)};`
      );
    };
    this.hullMaterial.customProgramCacheKey = () => 'part-outline';
    this.add(this.hulls);
    this.ready = true;
  }
  /** A mesh with the outline's material, never drawn: for compiling its program before the first outline. */
  sample(geometry: T.BufferGeometry): T.Mesh {
    return new T.Mesh(geometry, this.hullMaterial);
  }
  setFromObject(object: T.Object3D) {
    this.target = object;
    return super.setFromObject(object);
  }
  update() {
    super.update();
    if (!this.ready || !this.visible) return;
    const object = this.target;
    object.updateWorldMatrix(true, true);
    const sources: T.Mesh[] = [];
    object.traverse(node => {
      // Only the part's model: plumes and overlays that hang on it are not outlined.
      if (node instanceof T.Mesh && node.userData.sharedAsset) sources.push(node);
    });
    if (object !== this.outlined || sources.length !== this.outlinedMeshes) {
      this.outlined = object;
      this.outlinedMeshes = sources.length;
      this.hulls.clear();
      this.pairs.length = 0;
      for (const source of sources) {
        const hull = new T.Mesh(source.geometry, this.hullMaterial);
        hull.matrixAutoUpdate = false;
        hull.frustumCulled = false;
        this.hulls.add(hull);
        this.pairs.push([hull, source]);
      }
    }
    for (const [hull, source] of this.pairs) {
      hull.matrix.copy(source.matrixWorld);
      // Of a part's two levels of detail only the one in the picture.
      hull.visible = source.visible;
      hull.matrixWorldNeedsUpdate = true;
    }
  }
}

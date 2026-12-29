import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Materials with a custom shader opt in through userData.batchable
const usesDefaultShader = (material) =>
  !material.isShaderMaterial &&
  (material.userData.batchable || material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile);

/**
 * Bakes the static meshes under `root` into one mesh per material, which cuts draw calls sharply.
 * `keep` lists objects that move, hide or scale on their own: they and their children are left alone.
 */
export function mergeStaticMeshes(root, keep) {
  root.updateWorldMatrix(true, true);
  const toRoot = root.matrixWorld.clone().invert();
  const matrix = new THREE.Matrix4();
  const buckets = new Map();

  const visit = (obj) => {
    if (obj !== root && (keep.has(obj) || !obj.visible)) return;
    if (
      obj.isMesh &&
      !obj.isInstancedMesh &&
      !Array.isArray(obj.material) &&
      usesDefaultShader(obj.material) &&
      obj.children.length === 0 &&
      obj.renderOrder === 0 &&
      Object.keys(obj.geometry.morphAttributes).length === 0
    ) {
      matrix.multiplyMatrices(toRoot, obj.matrixWorld);
      if (matrix.determinant() > 0) {
        const hasColor = Boolean(obj.material.vertexColors && obj.geometry.attributes.color);
        const key = [obj.material.uuid, obj.castShadow, obj.receiveShadow, hasColor].join('|');
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push({ obj, matrix: matrix.clone(), hasColor });
      }
    }
    for (const child of obj.children) visit(child);
  };
  visit(root);

  for (const items of buckets.values()) {
    if (items.length < 2) continue;
    const parts = items.map(({ obj, matrix: m, hasColor }) => {
      const src = obj.geometry;
      const count = src.attributes.position.count;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', src.attributes.position.clone());
      g.setAttribute('normal', src.attributes.normal.clone());
      g.setAttribute('uv', src.attributes.uv ? src.attributes.uv.clone() : new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
      if (hasColor) g.setAttribute('color', src.attributes.color.clone());
      g.setIndex(src.index ? Array.from(src.index.array) : Array.from({ length: count }, (_, i) => i));
      return g.applyMatrix4(m);
    });
    const geometry = mergeGeometries(parts, false);
    if (!geometry) continue; // incompatible attributes: leave the originals in place

    const first = items[0].obj;
    const merged = new THREE.Mesh(geometry, first.material);
    merged.castShadow = first.castShadow;
    merged.receiveShadow = first.receiveShadow;
    for (const { obj } of items) obj.removeFromParent();
    root.add(merged);
  }
}

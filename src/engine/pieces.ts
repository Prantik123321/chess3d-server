/** Original chess set built from lathe profiles; each piece is one merged mesh (one draw call). */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";

const lathe = (points: [number, number][], segments: number) =>
  new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );

const base = (r: number): [number, number][] => [
  [0, 0],
  [r, 0],
  [r + 0.015, 0.03],
  [r, 0.08],
  [r - 0.05, 0.1],
  [r - 0.04, 0.14],
  [r - 0.1, 0.18],
];

const sphere = (r: number, y: number, seg: number, x = 0, z = 0) =>
  new THREE.SphereGeometry(r, seg, Math.max(8, seg / 2)).translate(x, y, z);

export function pieceGeometry(type: PieceType, segments: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const s = segments;
  if (type === "p") {
    parts.push(lathe([...base(0.3), [0.12, 0.34], [0.09, 0.46], [0.18, 0.49], [0.19, 0.52], [0.08, 0.54], [0, 0.54]], s));
    parts.push(sphere(0.14, 0.65, s));
  } else if (type === "r") {
    parts.push(lathe([...base(0.34), [0.19, 0.28], [0.17, 0.62], [0.26, 0.68], [0.26, 0.8], [0.17, 0.8], [0.17, 0.74], [0, 0.74]], s));
    for (let i = 0; i < 4; i++) {
      const battlement = new THREE.CylinderGeometry(0.26, 0.26, 0.11, Math.max(6, s / 4), 1, false, (i * Math.PI) / 2 + 0.25, Math.PI / 2 - 0.5);
      parts.push(battlement.translate(0, 0.85, 0));
    }
  } else if (type === "b") {
    parts.push(lathe([...base(0.33), [0.12, 0.36], [0.09, 0.6], [0.2, 0.64], [0.2, 0.68], [0.1, 0.71], [0.16, 0.82], [0.14, 0.93], [0.07, 1.02], [0, 1.05]], s));
    parts.push(sphere(0.055, 1.08, s));
  } else if (type === "q") {
    parts.push(lathe([...base(0.38), [0.15, 0.42], [0.1, 0.82], [0.23, 0.87], [0.22, 0.91], [0.12, 0.94], [0.2, 1.14], [0.1, 1.14], [0.1, 1.18], [0, 1.2]], s));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      parts.push(sphere(0.045, 1.16, 10, Math.cos(a) * 0.175, Math.sin(a) * 0.175));
    }
    parts.push(sphere(0.075, 1.25, s));
  } else if (type === "k") {
    parts.push(lathe([...base(0.39), [0.16, 0.44], [0.12, 0.88], [0.25, 0.93], [0.24, 0.98], [0.13, 1.01], [0.21, 1.2], [0.15, 1.24], [0, 1.26]], s));
    parts.push(new THREE.BoxGeometry(0.075, 0.26, 0.075).translate(0, 1.38, 0));
    parts.push(new THREE.BoxGeometry(0.21, 0.07, 0.075).translate(0, 1.4, 0));
  } else {
    parts.push(lathe([...base(0.35), [0.2, 0.24], [0.21, 0.3], [0, 0.3]], s));
    const head = new THREE.Shape();
    head.moveTo(-0.2, 0.26);
    head.bezierCurveTo(-0.24, 0.5, -0.02, 0.52, -0.04, 0.66);
    head.lineTo(-0.22, 0.6);
    head.lineTo(-0.3, 0.68);
    head.bezierCurveTo(-0.26, 0.84, -0.14, 0.92, -0.04, 0.96);
    head.lineTo(-0.02, 1.09);
    head.lineTo(0.06, 0.98);
    head.bezierCurveTo(0.28, 0.9, 0.3, 0.6, 0.2, 0.26);
    head.closePath();
    const extruded = new THREE.ExtrudeGeometry(head, {
      depth: 0.2,
      bevelEnabled: true,
      bevelSize: 0.035,
      bevelThickness: 0.05,
      bevelSegments: s > 20 ? 4 : 1,
      curveSegments: Math.max(6, s / 3),
    });
    extruded.translate(0, 0, -0.1);
    parts.push(extruded);
    // Ears.
    for (const z of [-0.07, 0.07]) parts.push(new THREE.ConeGeometry(0.045, 0.16, 8).translate(0.02, 1.08, z));
  }
  // Merge requires matching attributes and indexing.
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(flat, false)!;
  [...parts, ...flat].forEach((g) => g.dispose());
  merged.computeBoundingSphere();
  return merged;
}

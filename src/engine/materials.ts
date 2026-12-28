/** Original procedural PBR textures: albedo, normal and roughness from one height field. */
import * as THREE from "three";

export type Surface = "walnut" | "maple" | "blackMarble" | "whiteMarble" | "leather" | "brushed" | "stone";
type Maps = { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture };

const cache = new Map<string, Maps>();

function hash(x: number, y: number) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Value noise that tiles with the given period. */
function noise(x: number, y: number, period: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const at = (i: number, j: number) => hash(((i % period) + period) % period, ((j % period) + period) % period);
  const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * u;
  const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * u;
  return a + (b - a) * v;
}

function fbm(x: number, y: number, period: number) {
  return (
    noise(x, y, period) * 0.55 +
    noise(x * 2, y * 2, period * 2) * 0.28 +
    noise(x * 4, y * 4, period * 4) * 0.17
  );
}

type Sample = { t: number; height: number; rough: number };
const SURFACES: Record<Surface, { dark: number[]; light: number[]; sample: (u: number, v: number) => Sample }> = {
  walnut: { dark: [42, 22, 12], light: [112, 66, 36], sample: (u, v) => wood(u, v, 14) },
  maple: { dark: [204, 164, 112], light: [236, 208, 160], sample: (u, v) => wood(u, v, 10) },
  blackMarble: { dark: [14, 15, 19], light: [150, 150, 158], sample: (u, v) => marble(u, v, 1) },
  whiteMarble: { dark: [120, 122, 128], light: [240, 237, 230], sample: (u, v) => marble(u, v, 0) },
  leather: {
    dark: [30, 16, 14],
    light: [66, 34, 27],
    sample: (u, v) => {
      const n = fbm(u * 40, v * 40, 40);
      return { t: n, height: n * 1.4, rough: 0.55 + n * 0.3 };
    },
  },
  brushed: {
    dark: [150, 150, 150],
    light: [230, 230, 230],
    sample: (u, v) => {
      const n = noise(u * 2, v * 160, 160) * 0.7 + noise(u * 8, v * 240, 240) * 0.3;
      return { t: n, height: n * 0.35, rough: 0.28 + n * 0.3 };
    },
  },
  stone: {
    dark: [70, 62, 55],
    light: [138, 124, 108],
    sample: (u, v) => {
      const n = fbm(u * 10, v * 10, 10);
      return { t: n, height: n * 2, rough: 0.75 + n * 0.2 };
    },
  },
};

function wood(u: number, v: number, rings: number): Sample {
  const warp = fbm(u * 4, v * 4, 4);
  const grain = Math.sin((u * rings + warp * 3.5) * Math.PI * 2) * 0.5 + 0.5;
  const fibre = noise(u * 180, v * 12, 180);
  const t = Math.max(0, Math.min(1, grain * 0.55 + warp * 0.3 + fibre * 0.25 - 0.05));
  return { t, height: fibre * 0.6 + grain * 0.2, rough: 0.22 + (1 - fibre) * 0.18 };
}

function marble(u: number, v: number, invert: number): Sample {
  const warp = fbm(u * 5, v * 5, 5);
  const vein = 1 - Math.abs(Math.sin((u * 2 + v * 1 + warp * 2.6) * Math.PI));
  const sharp = vein ** 7;
  const cloud = fbm(u * 9, v * 9, 9);
  const t = invert ? sharp * 0.85 + cloud * 0.08 : 1 - sharp * 0.75 - cloud * 0.12;
  return { t: Math.max(0, Math.min(1, t)), height: cloud * 0.15, rough: 0.12 + cloud * 0.1 };
}

function canvasTexture(data: ImageData, color: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = data.width;
  canvas.height = data.height;
  canvas.getContext("2d")!.putImageData(data, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function surface(kind: Surface, size: number): Maps {
  const key = `${kind}:${size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const spec = SURFACES[kind];
  const albedo = new ImageData(size, size);
  const normal = new ImageData(size, size);
  const rough = new ImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = spec.sample(x / size, y / size);
      const i = (y * size + x) * 4;
      heights[y * size + x] = s.height;
      for (let c = 0; c < 3; c++) albedo.data[i + c] = spec.dark[c] + (spec.light[c] - spec.dark[c]) * s.t;
      rough.data[i] = rough.data[i + 1] = rough.data[i + 2] = s.rough * 255;
      albedo.data[i + 3] = rough.data[i + 3] = 255;
    }
  }
  const h = (x: number, y: number) => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const dx = (h(x - 1, y) - h(x + 1, y)) * 1.5;
      const dy = (h(x, y + 1) - h(x, y - 1)) * 1.5;
      const len = Math.hypot(dx, dy, 1);
      normal.data[i] = (dx / len) * 127 + 128;
      normal.data[i + 1] = (dy / len) * 127 + 128;
      normal.data[i + 2] = (1 / len) * 127 + 128;
      normal.data[i + 3] = 255;
    }
  }
  const maps = {
    map: canvasTexture(albedo, true),
    normalMap: canvasTexture(normal, false),
    roughnessMap: canvasTexture(rough, false),
  };
  cache.set(key, maps);
  return maps;
}

export function pbr(kind: Surface, size: number, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ ...surface(kind, size), roughness: 1, metalness: 0, ...extra });
}

export function glass(color: number, frosted: boolean, transmission: boolean) {
  const roughness = frosted ? 0.42 : 0.06;
  return transmission
    ? new THREE.MeshPhysicalMaterial({
        color,
        roughness,
        metalness: 0,
        transmission: 0.88,
        thickness: 0.45,
        ior: 1.45,
        envMapIntensity: 1.1,
      })
    : new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness: 0.1,
        transparent: true,
        opacity: frosted ? 0.85 : 0.66,
        envMapIntensity: 1.4,
      });
}

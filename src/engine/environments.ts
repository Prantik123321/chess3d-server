/** Five original environments: sky, image-based lighting, lights, table and props. */
import * as THREE from "three";
import { glass, pbr } from "./materials";
import type { EnvName } from "./settings";

type Spec = {
  sky: [string, string, string];
  fog: number;
  floor: "walnut" | "stone" | "blackMarble" | "whiteMarble";
  floorTint: number;
  table: "walnut" | "leather" | "blackMarble" | "whiteMarble" | "brushed";
  key: [number, number, [number, number, number]];
  hemi: [number, number, number];
  accents: [number, number, [number, number, number]][];
  panels: [number, number][];
  exposure: number;
};

const SPECS: Record<EnvName, Spec> = {
  wood: {
    sky: ["#160d08", "#4a2c1a", "#120a06"],
    fog: 0x241610,
    floor: "walnut",
    floorTint: 0x8a7266,
    table: "leather",
    key: [0xffdcb0, 2.3, [5, 10, 4]],
    hemi: [0xffe8cc, 0x2a1a10, 0.55],
    accents: [[0xff9b4a, 30, [-7, 4, -5]], [0xffc27a, 18, [7, 3, -6]]],
    panels: [[0xffc78a, 3], [0xfff0d8, 2]],
    exposure: 1.05,
  },
  glass: {
    sky: ["#9fc6e8", "#e8f2fa", "#5d7388"],
    fog: 0xbcd2e4,
    floor: "whiteMarble",
    floorTint: 0xb9c4cc,
    table: "whiteMarble",
    key: [0xffffff, 2.2, [-4, 11, 5]],
    hemi: [0xe4f2ff, 0x6b7a88, 0.9],
    accents: [[0x9fd4ff, 14, [7, 5, -5]]],
    panels: [[0xffffff, 4], [0xbfe0ff, 3]],
    exposure: 0.95,
  },
  tournament: {
    sky: ["#030407", "#10141f", "#020203"],
    fog: 0x07090e,
    floor: "blackMarble",
    floorTint: 0x666670,
    table: "leather",
    key: [0xfff4e4, 2, [2, 12, 4]],
    hemi: [0x9fb2d4, 0x14161c, 0.6],
    accents: [[0x4c6fff, 40, [-8, 5, -4]], [0xffd9a0, 25, [8, 4, 4]]],
    panels: [[0xffffff, 3], [0x5a78d8, 2]],
    exposure: 1.15,
  },
  sunset: {
    sky: ["#2b2b62", "#ff8a52", "#3b2230"],
    fog: 0xa8604e,
    floor: "stone",
    floorTint: 0xc0a090,
    table: "walnut",
    key: [0xffbd8a, 2.3, [-9, 7, -2]],
    hemi: [0xc4b8ff, 0x4a3830, 0.85],
    accents: [[0xffb070, 20, [6, 3, 5]]],
    panels: [[0xff8a4a, 4], [0x8a7ad8, 2]],
    exposure: 1.05,
  },
  arena: {
    sky: ["#0b1014", "#1b272e", "#0b1014"],
    fog: 0x121b21,
    floor: "blackMarble",
    floorTint: 0x50585e,
    table: "brushed",
    key: [0xffffff, 2.1, [4, 10, 6]],
    hemi: [0xdfefff, 0x10181d, 0.6],
    accents: [[0x2ee6c0, 14, [-7, 2, 0]], [0x2ee6c0, 14, [7, 2, 0]]],
    panels: [[0xffffff, 2.5], [0x35e0c0, 2]],
    exposure: 1,
  },
};

function skyTexture([top, mid, bottom]: Spec["sky"]) {
  const canvas = document.createElement("canvas");
  canvas.width = 8;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, top);
  gradient.addColorStop(0.55, mid);
  gradient.addColorStop(1, bottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 8, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function buildEnvironment(
  name: EnvName,
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  options: { textureSize: number; shadows: number; segments: number; rich: boolean; transmission: boolean },
) {
  const spec = SPECS[name];
  const size = Math.min(options.textureSize, 512);
  const root = new THREE.Group();
  scene.add(root);
  renderer.toneMappingExposure = spec.exposure;
  scene.background = skyTexture(spec.sky);
  scene.fog = new THREE.Fog(spec.fog, 28, 70);

  // Image-based lighting from a small studio scene matching the environment.
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(spec.sky[1]).multiplyScalar(0.55);
  spec.panels.forEach(([color, power], i) => {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 5),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }),
    );
    panel.position.set(i ? 9 : -6, 6 + i * 2, i ? -5 : 6);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
  });
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(studio, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.85;
  pmrem.dispose();

  root.add(new THREE.HemisphereLight(spec.hemi[0], spec.hemi[1], spec.hemi[2]));
  const key = new THREE.DirectionalLight(spec.key[0], spec.key[1]);
  key.position.set(...spec.key[2]);
  if (options.shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(options.shadows, options.shadows);
    Object.assign(key.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 30 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.025;
  }
  root.add(key);
  if (options.rich) {
    for (const [color, intensity, position] of spec.accents) {
      const light = new THREE.PointLight(color, intensity, 30, 1.8);
      light.position.set(...position);
      root.add(light);
    }
    const spot = new THREE.SpotLight(0xffffff, name === "tournament" ? 160 : 45, 30, 0.45, 0.7, 2);
    spot.position.set(0, 11, 0);
    root.add(spot);
  }

  const floor = new THREE.Mesh(new THREE.CircleGeometry(45, 48), pbr(spec.floor, size, { color: spec.floorTint }));
  floor.material.map!.repeat.set(1, 1);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4.2;
  root.add(floor);

  const table = new THREE.Mesh(
    new THREE.CylinderGeometry(7.2, 7.2, 0.35, 64),
    pbr(spec.table, size, spec.table === "brushed" ? { color: 0x59646b, metalness: 0.85 } : {}),
  );
  table.position.y = -0.82;
  table.receiveShadow = true;
  root.add(table);
  const trim = new THREE.Mesh(
    new THREE.TorusGeometry(7.2, 0.09, 10, 96),
    new THREE.MeshStandardMaterial({ color: 0xc8a25a, metalness: 1, roughness: 0.28 }),
  );
  trim.rotation.x = Math.PI / 2;
  trim.position.y = -0.66;
  root.add(trim);
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.6, 3.2, 24), pbr("walnut", 256));
  leg.position.y = -2.6;
  root.add(leg);

  // Props are instanced so each repeated set costs one draw call.
  const ring = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number, radius: number, y: number, skip = 0) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + skip;
      matrix.makeRotationY(-angle);
      matrix.setPosition(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      mesh.setMatrixAt(i, matrix);
    }
    root.add(mesh);
  };
  const glow = (color: number, power = 1.6) =>
    new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: power });

  if (name === "wood") {
    ring(new THREE.BoxGeometry(0.6, 11, 4.6), pbr("walnut", size), 14, 22, 1, 0.2);
    ring(new THREE.BoxGeometry(0.2, 2.6, 1.2), glow(0xffb45e, 1.3), 7, 21.4, 1.5, 0.43);
  } else if (name === "glass") {
    ring(new THREE.BoxGeometry(0.25, 14, 0.25), new THREE.MeshStandardMaterial({ color: 0xaab8c2, metalness: 1, roughness: 0.3 }), 20, 21, 2);
    ring(new THREE.BoxGeometry(0.06, 14, 6.2), glass(0xcfe8ff, false, false), 20, 21, 2, Math.PI / 20);
  } else if (name === "tournament") {
    ring(new THREE.CylinderGeometry(0.5, 0.6, 12, options.segments), pbr("blackMarble", size), 12, 20, 1.5);
    ring(new THREE.BoxGeometry(0.1, 7, 0.1), glow(0x4c6fff), 12, 19.3, 0.5);
  } else if (name === "sunset") {
    ring(new THREE.ConeGeometry(1.3, 6, 9), new THREE.MeshStandardMaterial({ color: 0x1f3a2b, roughness: 0.95 }), 17, 24, -0.6);
    ring(new THREE.CylinderGeometry(0.18, 0.28, 2, 8), pbr("walnut", 256), 17, 24, -4);
    ring(new THREE.BoxGeometry(0.4, 1.4, 0.4), pbr("stone", size), 40, 15, -3.5);
    const sun = new THREE.Mesh(new THREE.CircleGeometry(4, 40), new THREE.MeshBasicMaterial({ color: 0xffc16e, fog: false }));
    sun.position.set(-40, 8, -12);
    sun.lookAt(0, 4, 0);
    root.add(sun);
  } else {
    const edge = new THREE.Mesh(new THREE.TorusGeometry(10, 0.06, 8, 128), glow(0x2ee6c0, 2));
    edge.rotation.x = Math.PI / 2;
    edge.position.y = -4.1;
    root.add(edge);
    ring(new THREE.BoxGeometry(0.4, 1, 3), new THREE.MeshStandardMaterial({ color: 0x1c262d, roughness: 0.6 }), 24, 19, -3.6);
    ring(new THREE.BoxGeometry(0.05, 0.08, 3), glow(0x2ee6c0), 24, 18.75, -3.05);
  }

  return () => envTarget.dispose();
}

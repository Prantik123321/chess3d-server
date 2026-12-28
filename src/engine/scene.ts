/**
 * Board renderer. It only draws positions it is given; legality is decided by the
 * rules code, never by animation state. Renders on demand to keep idle cost low.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { buildEnvironment } from "./environments";
import { glass, pbr } from "./materials";
import { pieceGeometry, type PieceType } from "./pieces";
import { PRESETS, type Settings } from "./settings";

export type CameraPreset = "player" | "top" | "cinematic";
export type Stats = { fps: number; frameMs: number; calls: number; triangles: number; geometries: number; textures: number; gpu: string; heapMb: number | null; scale: number };
type Piece = { mesh: THREE.Mesh; code: string };
type Tween = { start: number; duration: number; update: (t: number) => void; done?: () => void };

const FILES = "abcdefgh";
export const squarePosition = (square: string) =>
  new THREE.Vector3(FILES.indexOf(square[0]) - 3.5, 0, 3.5 - (Number(square[1]) - 1));

function placement(fen: string) {
  const out = new Map<string, string>();
  fen
    .split(" ")[0]
    .split("/")
    .forEach((row, r) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) f += Number(ch);
        else out.set(`${FILES[f++]}${8 - r}`, (ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase());
      }
    });
  return out;
}

export class ChessScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(36, 1, 0.5, 120);
  private controls: OrbitControls;
  private pieces = new Map<string, Piece>();
  private geometries = new Map<string, THREE.BufferGeometry>();
  private materials: Record<"w" | "b", THREE.Material>;
  private tweens: Tween[] = [];
  private markers = new THREE.Group();
  private raycaster = new THREE.Raycaster();
  private observer: ResizeObserver;
  private disposeEnvironment: () => void;
  private shadowTexture: THREE.Texture;
  private frame = 0;
  private dirty = true;
  private last = 0;
  private scale = 1;
  private slowFrames = 0;
  private frames: number[] = [];
  private down: { x: number; y: number } | null = null;
  private side: "w" | "b" = "w";
  private gpu = "unknown";
  onSquare: (square: string) => void = () => {};

  constructor(
    private container: HTMLElement,
    private settings: Settings,
  ) {
    const preset = PRESETS[settings.preset];
    this.renderer = new THREE.WebGLRenderer({ antialias: settings.antialias, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = settings.shadows > 0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
    container.appendChild(this.renderer.domElement);
    const gl = this.renderer.getContext();
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    this.gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));

    this.disposeEnvironment = buildEnvironment(settings.environment, this.renderer, this.scene, {
      textureSize: settings.textureSize,
      shadows: settings.shadows,
      segments: preset.segments,
      rich: settings.preset !== "low",
      transmission: preset.transmission,
    });
    this.materials = this.pieceMaterials(preset.transmission);
    this.shadowTexture = this.blobTexture();
    this.buildBoard(preset.transmission);
    this.scene.add(this.markers);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 7;
    this.controls.maxDistance = 26;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.addEventListener("change", () => (this.dirty = true));

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
    this.setCamera("player", "w");
    this.renderer.domElement.addEventListener("pointerdown", this.pointerDown);
    this.renderer.domElement.addEventListener("pointerup", this.pointerUp);
    this.frame = requestAnimationFrame(this.loop);
  }

  private blobTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 32);
    g.addColorStop(0, "rgba(0,0,0,0.65)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  }

  private pieceMaterials(transmission: boolean): Record<"w" | "b", THREE.Material> {
    const size = Math.min(this.settings.textureSize, 512);
    switch (this.settings.pieces) {
      case "ceramic":
        return {
          w: new THREE.MeshPhysicalMaterial({ color: 0xf1e8d8, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
          b: new THREE.MeshPhysicalMaterial({ color: 0x3b1f26, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
        };
      case "marble":
        return { w: pbr("whiteMarble", size), b: pbr("blackMarble", size, { emissive: 0x1b1d27 }) };
      case "glass":
        return { w: glass(0xf4fbff, false, transmission), b: glass(0x3b6f86, true, transmission) };
      case "metal":
        return {
          w: pbr("brushed", size, { color: 0xe9edf0, metalness: 1 }),
          b: pbr("brushed", size, { color: 0xc9963f, metalness: 1 }),
        };
      default:
        return { w: pbr("maple", size), b: pbr("walnut", size, { color: 0xb59a90 }) };
    }
  }

  private buildBoard(transmission: boolean) {
    const size = this.settings.textureSize;
    const kind = this.settings.board;
    const light =
      kind === "walnut" ? pbr("maple", size) : kind === "marble" ? pbr("whiteMarble", size) : glass(0xeaf8ff, true, transmission);
    const dark =
      kind === "walnut" ? pbr("walnut", size) : kind === "marble" ? pbr("blackMarble", size) : glass(0x214a5c, false, transmission);
    const square = new THREE.BoxGeometry(1, 0.16, 1);
    const matrix = new THREE.Matrix4();
    [light, dark].forEach((material, shade) => {
      const mesh = new THREE.InstancedMesh(square, material, 32);
      let n = 0;
      for (let f = 0; f < 8; f++)
        for (let r = 0; r < 8; r++) {
          if ((f + r + 1) % 2 !== shade) continue;
          matrix.makeRotationY((((f * 3 + r * 5) % 4) * Math.PI) / 2);
          matrix.setPosition(f - 3.5, -0.08, 3.5 - r);
          mesh.setMatrixAt(n++, matrix);
        }
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    });
    const frameMaterial =
      kind === "marble" ? pbr("blackMarble", size) : kind === "glass" ? pbr("brushed", 256, { color: 0x7d8b94, metalness: 0.9 }) : pbr("walnut", size);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(9.3, 0.42, 9.3), frameMaterial);
    frame.position.y = -0.38;
    frame.receiveShadow = true;
    frame.castShadow = true;
    this.scene.add(frame);
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4af61, metalness: 1, roughness: 0.25 });
    for (let i = 0; i < 4; i++) {
      const inlay = new THREE.Mesh(new THREE.BoxGeometry(8.24, 0.04, 0.09), gold);
      const angle = (i * Math.PI) / 2;
      inlay.position.set(Math.sin(angle) * 4.08, -0.15, Math.cos(angle) * 4.08);
      inlay.rotation.y = angle;
      this.scene.add(inlay);
    }
    // Coordinates on the frame.
    for (let i = 0; i < 8; i++) {
      this.label(FILES[i], i - 3.5, 4.4, 0);
      this.label(FILES[i], i - 3.5, -4.4, Math.PI);
      this.label(String(i + 1), -4.4, 3.5 - i, 0);
      this.label(String(i + 1), 4.4, 3.5 - i, Math.PI);
    }
  }

  private label(text: string, x: number, z: number, spin: number) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    ctx.font = "600 42px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#e6c98a";
    ctx.fillText(text, 32, 34);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.34),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
    );
    mesh.rotation.set(-Math.PI / 2, 0, spin);
    mesh.position.set(x, -0.165, z);
    this.scene.add(mesh);
  }

  private createPiece(code: string, square: string): Piece {
    const type = code[1] as PieceType;
    let geometry = this.geometries.get(type);
    if (!geometry) this.geometries.set(type, (geometry = pieceGeometry(type, PRESETS[this.settings.preset].segments)));
    const mesh = new THREE.Mesh(geometry, this.materials[code[0] as "w" | "b"]);
    mesh.scale.setScalar(0.92);
    mesh.position.copy(squarePosition(square));
    // Knights face the opponent, turned enough to show the head profile.
    if (type === "n") mesh.rotation.y = (code[0] === "w" ? -Math.PI / 2 : Math.PI / 2) + 0.8;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: this.shadowTexture, transparent: true, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.006;
    blob.raycast = () => {};
    mesh.add(blob);
    this.scene.add(mesh);
    return { mesh, code };
  }

  private tween(duration: number, update: (t: number) => void, done?: () => void) {
    if (this.settings.reducedMotion) {
      update(1);
      done?.();
      this.dirty = true;
      return;
    }
    this.tweens.push({ start: performance.now(), duration, update, done });
  }

  private finishTweens() {
    for (const t of this.tweens.splice(0)) {
      t.update(1);
      t.done?.();
    }
  }

  /** Diffs the new position against the meshes and animates the difference. */
  setPosition(fen: string, lastMove?: { from: string; to: string }) {
    this.finishTweens();
    const next = placement(fen);
    const gone = new Map<string, Piece>();
    for (const [square, piece] of this.pieces) if (next.get(square) !== piece.code) gone.set(square, piece);
    gone.forEach((_, square) => this.pieces.delete(square));
    const added = [...next].filter(([square]) => !this.pieces.has(square));
    added.sort(([a]) => (a === lastMove?.to ? -1 : 0));
    const initial = this.pieces.size === 0 && gone.size === 0;

    for (const [square, code] of added) {
      let source: string | undefined;
      if (square === lastMove?.to && gone.has(lastMove.from) && gone.get(lastMove.from)!.code[0] === code[0])
        source = lastMove.from;
      source ??= [...gone]
        .filter(([, p]) => p.code === code)
        .sort(([a], [b]) => squarePosition(a).distanceTo(squarePosition(square)) - squarePosition(b).distanceTo(squarePosition(square)))[0]?.[0];
      if (!source) {
        this.pieces.set(square, this.createPiece(code, square));
        continue;
      }
      const piece = gone.get(source)!;
      gone.delete(source);
      const from = piece.mesh.position.clone();
      const to = squarePosition(square);
      const lift = piece.code[1] === "n" ? 1.3 : 0.45;
      this.pieces.set(square, piece);
      this.tween(
        320,
        (t) => {
          const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
          piece.mesh.position.lerpVectors(from, to, e);
          piece.mesh.position.y = Math.sin(Math.PI * e) * lift;
        },
        () => {
          if (piece.code === code) return;
          // Promotion: swap the pawn mesh once it arrives.
          this.remove(piece);
          this.pieces.set(square, this.createPiece(code, square));
        },
      );
    }
    // Captured pieces sink and shrink.
    for (const piece of gone.values()) {
      if (initial) this.remove(piece);
      else
        this.tween(
          420,
          (t) => {
            piece.mesh.scale.setScalar(0.92 * (1 - t));
            piece.mesh.position.y = Math.sin(Math.PI * t) * 0.8;
            piece.mesh.rotation.z = t * 1.4;
          },
          () => this.remove(piece),
        );
    }
    this.dirty = true;
  }

  private remove(piece: Piece) {
    this.scene.remove(piece.mesh);
    const blob = piece.mesh.children[0] as THREE.Mesh;
    blob.geometry.dispose();
    (blob.material as THREE.Material).dispose();
    this.dirty = true;
  }

  /** Selection, legal targets, last move, check and keyboard cursor. */
  setMarkers(marks: { square: string; kind: "selected" | "target" | "capture" | "last" | "check" | "cursor" }[]) {
    for (const child of [...this.markers.children] as THREE.Mesh[]) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
      this.markers.remove(child);
    }
    const hc = this.settings.highContrast;
    const colors = { selected: 0xffd35a, target: hc ? 0x00ffff : 0x54e0a0, capture: 0xff6a4d, last: 0xd9b45a, check: 0xff2030, cursor: 0xffffff };
    for (const { square, kind } of marks) {
      const geometry =
        kind === "target"
          ? new THREE.CircleGeometry(hc ? 0.22 : 0.16, 24)
          : kind === "capture" || kind === "cursor"
            ? new THREE.RingGeometry(0.4, 0.49, 36)
            : new THREE.PlaneGeometry(0.98, 0.98);
      const opacity = kind === "last" ? 0.3 : kind === "check" ? 0.7 : kind === "selected" ? 0.55 : 0.9;
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color: colors[kind], transparent: true, opacity, depthWrite: false, toneMapped: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.copy(squarePosition(square)).setY(kind === "last" ? 0.008 : 0.014);
      this.markers.add(mesh);
    }
    this.dirty = true;
  }

  checkmate(kingSquare: string) {
    const king = this.pieces.get(kingSquare);
    if (!king) return;
    this.tween(1100, (t) => {
      const e = t * t;
      king.mesh.rotation.z = e * (Math.PI / 2 - 0.12);
      king.mesh.position.y = e * 0.22;
    });
  }

  setCamera(preset: CameraPreset, side: "w" | "b" = this.side) {
    this.side = side;
    const sign = side === "w" ? 1 : -1;
    // Back off on narrow (portrait phone) viewports so the board stays in frame.
    const fit = Math.max(1, 1.12 / this.camera.aspect);
    const target = {
      player: new THREE.Vector3(0, 10.8, 10.4 * sign),
      top: new THREE.Vector3(0, 16.5, 0.01 * sign),
      cinematic: new THREE.Vector3(9 * sign, 6.5, 9.5 * sign),
    }[preset].multiplyScalar(fit);
    this.controls.maxDistance = 26 * fit;
    const from = this.camera.position.clone();
    if (from.lengthSq() === 0) this.camera.position.copy(target);
    else this.tween(600, (t) => void this.camera.position.lerpVectors(from, target, 1 - (1 - t) ** 3));
    this.controls.target.set(0, 0, 0);
    this.dirty = true;
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    const ratio = Math.min(window.devicePixelRatio || 1, PRESETS[this.settings.preset].maxPixelRatio);
    this.renderer.setPixelRatio(ratio * this.settings.resolution * this.scale);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private pointerDown = (e: PointerEvent) => (this.down = { x: e.clientX, y: e.clientY });

  private pointerUp = (e: PointerEvent) => {
    if (!this.down || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 8) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const meshes = [...this.pieces.values()].map((p) => p.mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (hit) {
      const square = [...this.pieces].find(([, p]) => p.mesh === hit.object)?.[0];
      if (square) return this.onSquare(square);
    }
    const point = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    if (!point) return;
    const f = Math.floor(point.x + 4);
    const r = Math.floor(4 - point.z);
    if (f >= 0 && f < 8 && r >= 0 && r < 8) this.onSquare(`${FILES[f]}${r + 1}`);
  };

  private loop = (now: number) => {
    this.frame = requestAnimationFrame(this.loop);
    if (this.settings.fpsCap && now - this.last < 1000 / this.settings.fpsCap - 2) return;
    const animating = this.tweens.length > 0;
    if (animating) {
      this.tweens = this.tweens.filter((tween) => {
        const t = Math.min(1, Math.max(0, (now - tween.start) / tween.duration));
        tween.update(t);
        if (t === 1) tween.done?.();
        return t < 1;
      });
    }
    const moved = this.controls.update();
    if (!animating && !moved && !this.dirty) return;
    const delta = now - this.last;
    this.last = now;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
    // Only consecutive frames are meaningful for frame timing.
    if (delta < 250) {
      this.frames.push(delta);
      if (this.frames.length > 40) this.frames.shift();
      // Dynamic resolution: drop detail after sustained slow frames.
      this.slowFrames = delta > 36 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
      if (this.slowFrames > 20 && this.scale > 0.6 && this.settings.fpsCap !== 30) {
        this.scale -= 0.15;
        this.slowFrames = 0;
        this.resize();
      }
    }
  };

  stats(): Stats {
    const frameMs = this.frames.length ? this.frames.reduce((a, b) => a + b, 0) / this.frames.length : 0;
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return {
      fps: frameMs ? Math.round(1000 / frameMs) : 0,
      frameMs: Math.round(frameMs * 10) / 10,
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      gpu: this.gpu,
      heapMb: memory ? Math.round(memory.usedJSHeapSize / 1048576) : null,
      scale: this.scale,
    };
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.disposeEnvironment();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      // Textures are cached across scenes; materials are not.
      for (const material of [mesh.material].flat()) material?.dispose();
    });
    this.geometries.forEach((g) => g.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

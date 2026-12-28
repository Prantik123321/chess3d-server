"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { audio } from "@/engine/audio";
import type { CameraPreset, ChessScene, Stats } from "@/engine/scene";
import { useApp } from "./context";

export const GLYPHS: Record<string, string> = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const NAMES: Record<string, string> = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
const FILES = "abcdefgh";

type Props = {
  fen: string;
  lastMove?: { from: string; to: string; san: string } | null;
  side: "w" | "b";
  /** Which colour the local user may move now; null disables input. */
  canMove: "w" | "b" | null;
  onMove?: (uci: string) => void;
};

export default function Board({ fen, lastMove, side, canMove, onMove }: Props) {
  const { settings, setSettings } = useApp();
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ChessScene | null>(null);
  const [ready, setReady] = useState(0);
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const chess = useMemo(() => new Chess(fen), [fen]);
  const view = flipped ? (side === "w" ? "b" : "w") : side;
  const use2d = settings.view2d || !!failure;

  const { preset, shadows, textureSize, antialias, resolution, fpsCap, environment, board, pieces, reducedMotion, highContrast } = settings;
  const sceneKey = [preset, shadows, textureSize, antialias, resolution, fpsCap, environment, board, pieces, reducedMotion, highContrast].join();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (settings.view2d || !host.current) return;
    let cancelled = false;
    let instance: ChessScene | null = null;
    const element = host.current;
    const lost = (e: Event) => {
      e.preventDefault();
      setFailure("The graphics context was lost.");
    };
    setFailure("");
    import("@/engine/scene")
      .then(({ ChessScene }) => {
        if (cancelled) return;
        instance = new ChessScene(element, settingsRef.current);
        element.querySelector("canvas")?.addEventListener("webglcontextlost", lost);
        scene.current = instance;
        setReady((n) => n + 1);
      })
      .catch(() => setFailure("3D graphics are unavailable on this device."));
    return () => {
      cancelled = true;
      element.querySelector("canvas")?.removeEventListener("webglcontextlost", lost);
      instance?.dispose();
      scene.current = null;
    };
  }, [sceneKey, settings.view2d, attempt]);

  useEffect(() => scene.current?.setCamera("player", view), [view, ready]);
  useEffect(() => {
    scene.current?.setPosition(fen, lastMove ?? undefined);
    if (chess.isCheckmate()) {
      const king = chess.findPiece({ type: "k", color: chess.turn() })[0];
      if (king) scene.current?.checkmate(king);
    }
    setSelected(null);
    setPromotion(null);
  }, [fen, ready]);
  useEffect(() => setCursor(null), [fen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sound follows the position, independently of rendering.
  const previous = useRef(fen);
  useEffect(() => {
    if (previous.current === fen) return;
    previous.current = fen;
    if (!lastMove) return;
    if (lastMove.san.includes("#")) audio.play("mate");
    else {
      audio.play(lastMove.san.includes("x") ? "capture" : "move");
      if (lastMove.san.includes("+")) audio.play("check");
    }
  }, [fen, lastMove]);

  const targets = useMemo(
    () => (selected ? chess.moves({ square: selected as Square, verbose: true }) : []),
    [chess, selected],
  );
  const checkSquare = chess.inCheck() ? chess.findPiece({ type: "k", color: chess.turn() })[0] : null;

  useEffect(() => {
    type Mark = Parameters<ChessScene["setMarkers"]>[0][number];
    const marks: Mark[] = [];
    if (lastMove) marks.push({ square: lastMove.from, kind: "last" }, { square: lastMove.to, kind: "last" });
    if (checkSquare) marks.push({ square: checkSquare, kind: "check" });
    if (selected) marks.push({ square: selected, kind: "selected" });
    for (const m of targets) marks.push({ square: m.to, kind: m.captured ? "capture" : "target" });
    if (cursor) marks.push({ square: cursor, kind: "cursor" });
    scene.current?.setMarkers(marks);
  }, [lastMove, checkSquare, selected, targets, cursor, ready]);

  const click = useCallback(
    (square: string) => {
      if (!canMove || chess.turn() !== canMove || promotion) return setSelected(null);
      const move = targets.find((m) => m.to === square);
      if (move) {
        if (move.promotion) return setPromotion({ from: move.from, to: move.to });
        setSelected(null);
        return onMove?.(move.from + move.to);
      }
      const piece = chess.get(square as Square);
      if (piece?.color === canMove && square !== selected) {
        audio.play("click");
        setSelected(square);
      } else setSelected(null);
    },
    [canMove, chess, targets, selected, promotion, onMove],
  );
  useEffect(() => {
    if (scene.current) scene.current.onSquare = click;
  }, [click, ready]);

  useEffect(() => {
    if (!settings.showStats) return setStats(null);
    const timer = setInterval(() => setStats(scene.current?.stats() ?? null), 500);
    return () => clearInterval(timer);
  }, [settings.showStats]);

  function keyDown(e: React.KeyboardEvent) {
    const step: Record<string, [number, number]> = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (step[e.key]) {
      e.preventDefault();
      const at = cursor ?? (view === "w" ? "e2" : "e7");
      const sign = view === "w" ? 1 : -1;
      const clamp = (n: number) => Math.max(0, Math.min(7, n));
      const f = clamp(FILES.indexOf(at[0]) + step[e.key][0] * sign);
      const r = clamp(Number(at[1]) - 1 + step[e.key][1] * sign);
      setCursor(`${FILES[f]}${r + 1}`);
    } else if ((e.key === "Enter" || e.key === " ") && cursor && e.target === e.currentTarget) {
      e.preventDefault();
      click(cursor);
    } else if (e.key === "Escape") {
      setSelected(null);
      setPromotion(null);
    }
  }

  const ranks = view === "w" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const files = view === "w" ? [...FILES] : [...FILES].reverse();
  const cursorPiece = cursor ? chess.get(cursor as Square) : null;

  return (
    <div className="board-shell">
      <div
        className="board-stage"
        tabIndex={0}
        onKeyDown={keyDown}
        onPointerDown={() => setCursor(null)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setCursor(null)}
        role="application"
        aria-label="Chess board. Use arrow keys to move the cursor and Enter to select."
      >
        {!settings.view2d && <div ref={host} className={failure ? "hidden" : "absolute inset-0"} />}
        {use2d && (
          <div className="flat-board">
            {ranks.map((r) =>
              files.map((f) => {
                const square = `${f}${r}`;
                const piece = chess.get(square as Square);
                const target = targets.find((m) => m.to === square);
                const classes = [
                  (FILES.indexOf(f) + r) % 2 ? "dark" : "light",
                  selected === square && "sel",
                  target && (target.captured ? "capture" : "target"),
                  (lastMove?.from === square || lastMove?.to === square) && "last",
                  checkSquare === square && "check",
                  cursor === square && "cursor",
                ];
                return (
                  <button
                    key={square}
                    className={classes.filter(Boolean).join(" ")}
                    onClick={() => click(square)}
                    aria-label={`${square} ${piece ? `${piece.color === "w" ? "white" : "black"} ${NAMES[piece.type]}` : "empty"}`}
                  >
                    {piece && <span className={piece.color === "w" ? "wp" : "bp"}>{GLYPHS[piece.type]}</span>}
                  </button>
                );
              }),
            )}
          </div>
        )}
        {stats && !use2d && (
          <div className="stats">
            <div>{stats.fps ? `${stats.fps} fps · ${stats.frameMs} ms` : "idle"} · scale {Math.round(stats.scale * 100)}%</div>
            <div>{stats.calls} draws · {(stats.triangles / 1000).toFixed(0)}k tris</div>
            <div>{stats.geometries} meshes · {stats.textures} textures · {stats.heapMb ? `${stats.heapMb} MB heap` : "heap n/a"}</div>
            <div className="max-w-64 truncate">{stats.gpu}</div>
          </div>
        )}
        {promotion && (
          <div className="overlay">
            <div className="card text-center">
              <p className="mb-3 font-semibold">Promote to</p>
              <div className="flex gap-2">
                {["q", "r", "b", "n"].map((p) => (
                  <button
                    key={p}
                    autoFocus={p === "q"}
                    className="btn text-4xl"
                    aria-label={NAMES[p]}
                    onClick={() => {
                      onMove?.(promotion.from + promotion.to + p);
                      setPromotion(null);
                      setSelected(null);
                    }}
                  >
                    {GLYPHS[p]}
                  </button>
                ))}
              </div>
              <button className="btn btn-ghost mt-3" onClick={() => setPromotion(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
      {failure && (
        <p className="notice">
          {failure} Showing the 2D board.{" "}
          <button className="underline" onClick={() => setAttempt((n) => n + 1)}>Retry 3D</button>
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {lastMove ? `Last move ${lastMove.san}. ` : ""}
        {cursor ? `Cursor ${cursor} ${cursorPiece ? NAMES[cursorPiece.type] : "empty"}` : ""}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {!use2d &&
          (["player", "top", "cinematic"] as CameraPreset[]).map((p) => (
            <button key={p} className="btn btn-sm capitalize" onClick={() => scene.current?.setCamera(p, view)}>{p} view</button>
          ))}
        <button className="btn btn-sm" onClick={() => setFlipped((f) => !f)}>Flip board</button>
        <button className="btn btn-sm" onClick={() => setSettings({ view2d: !settings.view2d })}>{settings.view2d ? "3D board" : "2D board"}</button>
      </div>
    </div>
  );
}

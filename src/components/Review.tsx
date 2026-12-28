"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Engine, type SearchResult } from "@/engine/stockfish";
import { classify, formatScore, identifyOpening, moveAccuracy, winPercent, type Label } from "@/lib/chess/analysis";
import { toPgn, tryMove } from "@/lib/chess/rules";
import type { GameView } from "@/lib/server/games";
import Board from "./Board";
import { Moves } from "./GameViews";
import { api, useApp } from "./context";

type Line = { start: string; moves: string[]; white: string; black: string; result: string; times: number[] };
type Evaluated = { label: Label; loss: number; best: string; missed: boolean; color: "w" | "b" };

export default function Review({ id }: { id: string }) {
  const { toast } = useApp();
  const [line, setLine] = useState<Line | null>(null);
  const [error, setError] = useState("");
  const [ply, setPly] = useState(0);
  const [evals, setEvals] = useState<SearchResult[]>([]);
  const [analysing, setAnalysing] = useState(false);
  const [text, setText] = useState("");
  const engine = useRef<Engine | null>(null);
  const run = useRef(0);

  useEffect(() => {
    const load = async (): Promise<Line> => {
      const blank = { start: new Chess().fen(), white: "White", black: "Black", result: "*", times: [] as number[] };
      if (id === "local") return { ...blank, moves: JSON.parse(sessionStorage.getItem("review-moves") ?? "[]") };
      const { game } = await api<{ game: GameView }>(`games/${id}`);
      if (game.status !== "finished") throw new Error("Analysis opens once the game is over.");
      return {
        ...blank,
        moves: game.moves,
        times: game.moveTimes,
        white: game.white?.username ?? "Stockfish",
        black: game.black?.username ?? "Stockfish",
        result: game.result ?? "*",
      };
    };
    load().then(setLine, (e) => setError(e.message));
    return () => {
      run.current++;
      engine.current?.dispose();
      engine.current = null;
    };
  }, [id]);

  const history = useMemo(() => {
    if (!line) return [];
    const chess = new Chess(line.start);
    for (const uci of line.moves) if (!tryMove(chess, uci)) break;
    return chess.history({ verbose: true });
  }, [line]);
  const positions = useMemo(() => [line?.start ?? new Chess().fen(), ...history.map((m) => m.after)], [line, history]);
  const last = useMemo(() => history[ply - 1] ?? null, [history, ply]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,.board-stage")) return;
      if (e.key === "ArrowLeft") setPly((p) => Math.max(0, p - 1));
      if (e.key === "ArrowRight") setPly((p) => Math.min(history.length, p + 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [history.length]);

  async function analyse() {
    const ticket = ++run.current;
    setAnalysing(true);
    setEvals([]);
    try {
      engine.current ??= new Engine();
      await engine.current.ready();
      const results: SearchResult[] = [];
      for (const fen of positions) {
        const chess = new Chess(fen);
        const over = chess.isGameOver();
        const result: SearchResult = over
          ? { best: "", pv: [], depth: 0, score: chess.isCheckmate() ? { mate: chess.turn() === "w" ? -1 : 1 } : { cp: 0 } }
          : await engine.current.search(fen, { depth: 11 });
        if (ticket !== run.current) return;
        results.push(result);
        setEvals([...results]);
      }
    } catch (e) {
      if (ticket === run.current) setError((e as Error).message);
    }
    if (ticket === run.current) setAnalysing(false);
  }

  const review: Evaluated[] = history.slice(0, Math.max(0, evals.length - 1)).map((move, i) => {
    const sign = move.color === "w" ? 1 : -1;
    const loss = Math.max(0, sign * (winPercent(evals[i].score) - winPercent(evals[i + 1].score)));
    const best = evals[i].best;
    const chess = new Chess(move.before);
    const bestMove = tryMove(chess, best);
    const playedBest = best === move.lan || move.san.includes("#");
    return {
      color: move.color,
      loss,
      label: classify(loss, playedBest),
      best: bestMove?.san ?? "-",
      missed: !playedBest && loss >= 10 && !!bestMove && (!!bestMove.captured || bestMove.san.includes("+") || bestMove.san.includes("#")),
    };
  });
  const summary = (color: "w" | "b") => {
    const own = review.filter((r) => r.color === color);
    const count = (l: Label) => own.filter((r) => r.label === l).length;
    return {
      accuracy: own.length ? (own.reduce((s, r) => s + moveAccuracy(r.loss), 0) / own.length).toFixed(1) : "-",
      blunders: count("blunder"),
      mistakes: count("mistake"),
      inaccuracies: count("inaccuracy"),
      missed: own.filter((r) => r.missed).length,
    };
  };

  function download(name: string, content: string) {
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    URL.revokeObjectURL(url);
  }

  function importText() {
    const value = text.trim();
    try {
      let next: Line;
      const blank = { white: "White", black: "Black", result: "*", times: [] };
      if (/^[pnbrqkPNBRQK1-8/]+ [wb] /.test(value)) next = { ...blank, start: new Chess(value).fen(), moves: [] };
      else {
        const chess = new Chess();
        chess.loadPgn(value);
        const h = chess.history({ verbose: true });
        if (!h.length) throw new Error("empty");
        next = { ...blank, start: h[0].before, moves: h.map((m) => m.lan) };
      }
      run.current++;
      setAnalysing(false);
      setEvals([]);
      setPly(0);
      setError("");
      setLine(next);
    } catch {
      toast("That is not a valid PGN or FEN");
    }
  }

  if (!line) return <div className="card">{error || "Loading game…"}</div>;
  const current = evals[ply];
  const info = review[ply - 1];

  return (
    <div className="game-layout">
      <div className="min-w-0 space-y-2">
        <Board fen={positions[ply] ?? positions[0]} lastMove={last} side="w" canMove={null} />
        <div className="flex justify-center gap-2">
          <button className="btn" onClick={() => setPly(0)} aria-label="First position">⏮</button>
          <button className="btn" onClick={() => setPly(Math.max(0, ply - 1))} aria-label="Previous move">◀</button>
          <span className="self-center text-sm">{ply}/{history.length}</span>
          <button className="btn" onClick={() => setPly(Math.min(history.length, ply + 1))} aria-label="Next move">▶</button>
          <button className="btn" onClick={() => setPly(history.length)} aria-label="Last position">⏭</button>
        </div>
      </div>
      <aside className="space-y-3">
        <div className="card space-y-2">
          <h2>Game review</h2>
          <p className="text-sm">{line.white} vs {line.black} · {line.result}</p>
          <p className="muted text-sm">{identifyOpening(history.map((m) => m.san))}</p>
          {current && (
            <>
              <div className="evalbar" aria-label={`Engine evaluation ${formatScore(current.score)}`}>
                <div style={{ width: `${winPercent(current.score)}%` }} />
              </div>
              <p className="text-sm">Engine evaluation: <strong>{formatScore(current.score)}</strong> (depth {current.depth})</p>
            </>
          )}
          {info && (
            <p className="text-sm">
              <span className={`tag ${info.label}`}>{info.label}</span> {history[ply - 1].san}
              {info.label !== "best" && <> · engine preferred <strong>{info.best}</strong></>}
              {info.missed && " · missed tactical chance"}
            </p>
          )}
          <Moves san={history.map((m, i) => m.san + (review[i] ? ({ blunder: "??", mistake: "?", inaccuracy: "?!" }[review[i].label as string] ?? "") : ""))} current={ply} onPick={setPly} />
          <button className="btn btn-gold w-full" disabled={analysing} onClick={analyse}>
            {analysing ? `Analysing ${evals.length}/${positions.length}…` : "Analyse with Stockfish"}
          </button>
          {error && <p className="notice">{error}</p>}
          <div className="flex gap-2">
            <button className="btn" onClick={() => download("game.pgn", line.start === new Chess().fen() ? toPgn(line.moves, { White: line.white, Black: line.black }, line.result) : new Chess(line.start).pgn())}>Export PGN</button>
            <button className="btn" onClick={() => download("position.fen", positions[ply])}>Export FEN</button>
          </div>
        </div>
        {review.length > 0 && (
          <div className="card text-sm">
            <h3>Engine estimates</h3>
            <table className="w-full">
              <thead><tr><th /><th>White</th><th>Black</th></tr></thead>
              <tbody>
                {(["accuracy", "blunders", "mistakes", "inaccuracies", "missed"] as const).map((k) => (
                  <tr key={k}>
                    <td className="capitalize">{k === "missed" ? "Missed tactics" : k === "accuracy" ? "Accuracy %" : k}</td>
                    <td className="text-center">{summary("w")[k]}</td>
                    <td className="text-center">{summary("b")[k]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted mt-2 text-xs">Computed by a shallow engine search; these are estimates, not verified performance ratings.</p>
          </div>
        )}
        <div className="card space-y-2">
          <h3>Import a position or game</h3>
          <textarea className="input h-20" value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste PGN or FEN" aria-label="PGN or FEN" />
          <button className="btn" onClick={importText}>Load</button>
        </div>
      </aside>
    </div>
  );
}

"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { audio } from "@/engine/audio";
import { Engine, LEVELS } from "@/engine/stockfish";
import { automaticEnding, claimableDraw, replay, timeoutEnding, toPgn, tryMove } from "@/lib/chess/rules";
import { formatScore, identifyOpening } from "@/lib/chess/analysis";
import { formatClock, tcLabel, TIME_CONTROLS } from "@/lib/chess/timecontrols";
import type { GameView } from "@/lib/server/games";
import Board from "./Board";
import { api, useApp } from "./context";

export type ChatLine = { id: number; senderId: number; name: string; body: string; createdAt: string };
export type LiveGame = { view: GameView; receivedAt: number };

export const moveList = (moves: string[]) => {
  const chess = replay(moves);
  return chess.history({ verbose: true });
};

export function Moves({ san, current, onPick }: { san: string[]; current?: number; onPick?: (ply: number) => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!onPick) end.current?.scrollTo({ top: 1e6 });
  }, [san.length, onPick]);
  return (
    <div ref={end} className="moves" aria-label="Move history">
      {san.length === 0 && <p className="muted">No moves yet.</p>}
      {Array.from({ length: Math.ceil(san.length / 2) }, (_, i) => (
        <div key={i} className="grid grid-cols-[2.5rem_1fr_1fr]">
          <span className="muted">{i + 1}.</span>
          {[2 * i, 2 * i + 1].map((ply) =>
            san[ply] ? (
              <button key={ply} disabled={!onPick} onClick={() => onPick?.(ply + 1)} className={`text-left ${current === ply + 1 ? "current" : ""}`}>
                {san[ply]}
              </button>
            ) : (
              <span key={ply} />
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function PlayerBar({ name, detail, ms, active }: { name: string; detail: string; ms: number | null; active: boolean }) {
  return (
    <div className={`player ${active ? "active" : ""}`}>
      <div className="min-w-0">
        <p className="truncate font-semibold">{name}</p>
        <p className="muted text-xs">{detail}</p>
      </div>
      {ms !== null && <span className={`clock ${ms < 20_000 ? "low" : ""}`} role="timer">{formatClock(ms)}</span>}
    </div>
  );
}

function useTicker(on: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((t) => t + 1), 100);
    return () => clearInterval(timer);
  }, [on]);
}

export function OnlineGame({ live, chat }: { live: LiveGame; chat: ChatLine[] }) {
  const { user, go, toast, confirm } = useApp();
  const g = live.view;
  const me = user!.id;
  const mine = g.white?.id === me ? "w" : g.black?.id === me ? "b" : null;
  const [optimistic, setOptimistic] = useState<{ ply: number; uci: string } | null>(null);
  const [message, setMessage] = useState("");
  useTicker(g.running);

  const moves = useMemo(
    () => (optimistic && optimistic.ply === g.moves.length ? [...g.moves, optimistic.uci] : g.moves),
    [g.moves, optimistic],
  );
  const history = useMemo(() => moveList(moves), [moves]);
  const fen = history.length ? history[history.length - 1].after : new Chess().fen();
  const last = useMemo(() => history[history.length - 1] ?? null, [history]);
  const turn = moves.length % 2 === 0 ? "w" : "b";

  const status = useRef(g.status);
  useEffect(() => {
    if (status.current !== g.status) {
      if (g.status === "active") audio.play("start");
      if (g.status === "finished" && mine) {
        if (g.result === "1/2-1/2") audio.play("notify");
        else audio.play((g.result === "1-0") === (mine === "w") ? "win" : "lose");
      }
      status.current = g.status;
    }
  }, [g.status, g.result, mine]);

  async function act(action: string, body: unknown = {}) {
    try {
      await api(`games/${g.id}/${action}`, body);
    } catch (e) {
      setOptimistic(null);
      toast((e as Error).message);
    }
  }
  const move = (uci: string) => {
    setOptimistic({ ply: g.moves.length, uci });
    void act("move", { uci, ply: g.moves.length });
  };

  const elapsed = g.running ? performance.now() - live.receivedAt : 0;
  const ms = (color: "w" | "b") => {
    const base = color === "w" ? g.clocks.white : g.clocks.black;
    return Math.max(0, base - (g.running && (g.moves.length % 2 === 0 ? "w" : "b") === color ? elapsed : 0));
  };
  const bar = (color: "w" | "b") => {
    const p = color === "w" ? g.white : g.black;
    const delta = color === "w" ? g.whiteDelta : g.blackDelta;
    const link = p ? `${p.avatar} ${p.username}` : "Waiting for opponent…";
    const presence = g.running && p && p.id !== me && !p.connected ? " · disconnected (clock still running)" : "";
    const change = delta !== null && delta !== undefined ? ` · ${delta >= 0 ? "+" : ""}${delta}` : "";
    return (
      <PlayerBar name={link} detail={`${color === "w" ? "White" : "Black"}${p ? ` · ${p.rating}${change}` : ""}${presence}`} ms={ms(color)} active={g.running && turn === color} />
    );
  };
  const side = mine ?? "w";
  const other = side === "w" ? "b" : "w";
  const opponent = mine ? (mine === "w" ? g.black : g.white) : null;

  if (g.status === "waiting" || g.status === "cancelled") {
    const invited = g.inviteeId === me;
    return (
      <div className="card mx-auto max-w-md space-y-4 text-center">
        {g.status === "cancelled" ? (
          <>
            <h2>Game cancelled</h2>
            <button className="btn btn-gold" onClick={() => go("play")}>Back to lobby</button>
          </>
        ) : (
          <>
            {g.kind === "matchmaking" && <><div className="spinner" /><h2>Searching for an opponent…</h2></>}
            {g.kind === "private" && (
              <>
                <h2>Private room</h2>
                <p className="muted">Share this code with your opponent.</p>
                <p className="text-4xl font-bold tracking-[0.3em] text-amber-300">{g.code}</p>
                <button className="btn" onClick={() => navigator.clipboard?.writeText(g.code ?? "").then(() => toast("Code copied"), () => toast("Copy is blocked; select the code instead"))}>Copy code</button>
              </>
            )}
            {g.kind === "challenge" && <h2>{invited ? "You have been challenged" : "Waiting for your opponent to accept…"}</h2>}
            <p className="muted">{tcLabel(g.base, g.increment)} · {g.category} · {g.rated ? "rated" : "casual"}</p>
            {g.creatorId === me && <button className="btn" onClick={() => act("cancel").then(() => go("play"))}>Cancel</button>}
            {g.creatorId !== me && (g.kind === "private" || invited) && (
              <div className="flex justify-center gap-2">
                <button className="btn btn-gold" onClick={() => act("accept")}>Accept</button>
                {invited && <button className="btn" onClick={() => act("decline").then(() => go("play"))}>Reject</button>}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="game-layout">
      <div className="min-w-0 space-y-2">
        {bar(other)}
        <Board fen={fen} lastMove={last} side={side} canMove={g.running && mine === turn ? mine : null} onMove={move} />
        {bar(side)}
      </div>
      <aside className="space-y-3">
        <div className="card space-y-2">
          <p className="muted text-sm">{tcLabel(g.base, g.increment)} · {g.category} · {g.rated ? "rated" : "casual"} · {mine ? "You are playing" : "Spectating"}</p>
          <p className="text-sm">{identifyOpening(history.map((m) => m.san))}</p>
          {g.status === "finished" && (
            <div className="result">
              <strong>{g.result}</strong> by {g.reason}
            </div>
          )}
          <Moves san={history.map((m) => m.san)} />
          {g.running && mine && (
            <div className="flex flex-wrap gap-2">
              {g.drawOfferBy && g.drawOfferBy !== me ? (
                <>
                  <button className="btn btn-gold" onClick={() => act("draw-accept")}>Accept draw</button>
                  <button className="btn" onClick={() => act("draw-decline")}>Decline</button>
                </>
              ) : (
                <button className="btn" disabled={g.drawOfferBy === me} onClick={() => act("draw-offer")}>{g.drawOfferBy === me ? "Draw offered" : "Offer draw"}</button>
              )}
              {g.claimable && <button className="btn btn-gold" onClick={() => act("claim-draw")}>Claim draw ({g.claimable})</button>}
              {g.moves.length < 2 && <button className="btn" onClick={() => act("abort")}>Abort</button>}
              <button className="btn btn-danger" onClick={async () => (await confirm("Resign this game?")) && act("resign")}>Resign</button>
            </div>
          )}
          {g.status === "finished" && (
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-gold" onClick={() => go(`review/${g.id}`)}>Analyse</button>
              {opponent && (
                <button className="btn" onClick={() => api<{ id: string }>("games", { opponentId: opponent.id, base: g.base, increment: g.increment, rated: g.rated, color: mine === "w" ? "black" : "white" }).then((r) => go(`game/${r.id}`), (e) => toast(e.message))}>Rematch</button>
              )}
              <button className="btn" onClick={() => go("play")}>New game</button>
            </div>
          )}
        </div>
        <div className="card">
          <h3>Game chat</h3>
          <div className="chat" aria-live="polite">
            {chat.length === 0 && <p className="muted">No messages yet.</p>}
            {chat.map((c) => (
              <p key={c.id}>
                <span className="muted text-xs">{new Date(c.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>{" "}
                <strong>{c.name}:</strong> {c.body}
              </p>
            ))}
          </div>
          {mine && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!message.trim()) return;
                api("messages", { gameId: g.id, body: message }).then(() => setMessage(""), (err) => toast(err.message));
              }}
            >
              <input className="input" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} placeholder="Say something" aria-label="Chat message" />
              <button type="button" className="btn" aria-label="Add handshake emoji" onClick={() => setMessage((m) => m + "🤝")}>🤝</button>
              <button type="button" className="btn" aria-label="Add clap emoji" onClick={() => setMessage((m) => m + "👏")}>👏</button>
              <button className="btn btn-gold">Send</button>
            </form>
          )}
          {opponent && (
            <div className="mt-2 flex gap-3 text-xs">
              <button className="link" onClick={() => api("friends", { userId: opponent.id, action: "request" }).then(() => toast("Friend request sent"), (e) => toast(e.message))}>Add friend</button>
              <button className="link" onClick={async () => (await confirm(`Report ${opponent.username} for abuse or cheating?`)) && api("friends", { userId: opponent.id, action: "report", reason: `Reported from game ${g.id}` }).then(() => toast("Report submitted"), (e) => toast(e.message))}>Report</button>
              <button className="link" onClick={async () => (await confirm(`Block ${opponent.username}?`)) && api("friends", { userId: opponent.id, action: "block" }).then(() => toast("Player blocked"), (e) => toast(e.message))}>Block</button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

type Setup = { level: number; color: "w" | "b"; tc: number };

export function AiGame() {
  const { user, go, toast, confirm } = useApp();
  const [setup, setSetup] = useState<Setup>({ level: 1, color: "w", tc: 5 });
  const [started, setStarted] = useState(false);
  const [moves, setMoves] = useState<string[]>([]);
  const [ending, setEnding] = useState<{ result: string; reason: string } | null>(null);
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const [engine, setEngine] = useState<Engine | null>(null);
  const [retry, setRetry] = useState(0);
  const times = useRef({ w: 0, b: 0, since: 0 });
  const saved = useRef(false);
  const movesCount = useRef(0);
  const tc = TIME_CONTROLS[setup.tc];
  const history = useMemo(() => moveList(moves), [moves]);
  const fen = history.length ? history[history.length - 1].after : new Chess().fen();
  const last = useMemo(() => history[history.length - 1] ?? null, [history]);
  const turn = moves.length % 2 === 0 ? "w" : "b";
  const playing = started && !ending;
  movesCount.current = moves.length;
  useTicker(playing);

  useEffect(() => {
    const instance = new Engine();
    setError("");
    instance.ready().then(() => setEngine(instance), (e) => setError(e.message));
    return () => {
      instance.dispose();
      setEngine(null);
    };
  }, [retry]);

  const remaining = (c: "w" | "b") => Math.max(0, times.current[c] - (playing && turn === c ? performance.now() - times.current.since : 0));

  // Flag fall.
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      if (remaining(turn) <= 0) setEnding(timeoutEnding(replay(moves), turn));
    }, 200);
    return () => clearInterval(timer);
  });

  function push(uci: string) {
    const chess = replay(moves);
    if (!tryMove(chess, uci)) return;
    const now = performance.now();
    const left = times.current[turn] - (now - times.current.since);
    if (left <= 0) return setEnding(timeoutEnding(replay(moves), turn));
    times.current[turn] = left + tc.increment * 1000;
    times.current.since = now;
    setMoves((m) => [...m, uci]);
    setHint("");
    const end = automaticEnding(chess) ?? (claimableDraw(chess) ? { result: "1/2-1/2" as const, reason: claimableDraw(chess)! } : null);
    if (end) setEnding(end);
  }

  useEffect(() => {
    if (!playing || !engine || turn === setup.color) return;
    let stale = false;
    const level = LEVELS[setup.level];
    const think = async () => {
      const chess = replay(moves);
      // Never spend more than a twentieth of the remaining clock.
      const budget = Math.max(50, times.current[turn] / 20);
      let best: string;
      if (Math.random() < level.blunder) {
        const legal = chess.moves({ verbose: true });
        best = legal[Math.floor(Math.random() * legal.length)].lan;
      } else {
        best = (await engine.search(chess.fen(), { skill: level.skill, depth: level.depth, movetime: level.movetime && Math.min(level.movetime, budget) })).best;
      }
      await new Promise((r) => setTimeout(r, Math.min(350, budget)));
      if (!stale) push(best);
    };
    think().catch((e) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [moves, playing, engine]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ending) return;
    audio.play(ending.result === "1/2-1/2" ? "notify" : (ending.result === "1-0") === (setup.color === "w") ? "win" : "lose");
    if (saved.current || !user || moves.length < 2) return;
    saved.current = true;
    api("ai-games", { moves, color: setup.color, result: ending.result, reason: ending.reason, level: LEVELS[setup.level].name, base: tc.base, increment: tc.increment }).catch((e) => toast(`Game not saved: ${e.message}`));
  }, [ending]); // eslint-disable-line react-hooks/exhaustive-deps

  function start() {
    times.current = { w: tc.base * 1000, b: tc.base * 1000, since: performance.now() };
    saved.current = false;
    setMoves([]);
    setEnding(null);
    setHint("");
    setStarted(true);
    audio.play("start");
  }

  async function askHint() {
    if (!engine) return;
    setHint("Thinking…");
    const asked = moves.length;
    const chess = new Chess(fen);
    const result = await engine.search(fen, { depth: 12 });
    if (asked !== movesCount.current) return;
    const move = tryMove(chess, result.best);
    if (!move) return setHint("No hint available.");
    const why = [
      move.san.includes("#") && "it delivers checkmate",
      move.captured && "it captures material",
      move.san.includes("+") && "it gives check",
      /O-O/.test(move.san) && "it brings the king to safety",
      move.promotion && "it promotes a pawn",
    ].filter(Boolean);
    setHint(`${move.san} (engine eval ${formatScore(result.score)}${why.length ? `; ${why.join(" and ")}` : "; it keeps the best position in the engine line"}).`);
  }

  function review() {
    sessionStorage.setItem("review-moves", JSON.stringify(moves));
    go("review/local");
  }

  if (!started)
    return (
      <div className="card mx-auto max-w-lg space-y-4">
        <h2>Play the computer</h2>
        <label className="label">
          Difficulty
          <select className="input" value={setup.level} onChange={(e) => setSetup({ ...setup, level: +e.target.value })}>
            {LEVELS.map((l, i) => <option key={l.name} value={i}>{l.name}: {l.about}</option>)}
          </select>
        </label>
        <label className="label">
          Time control
          <select className="input" value={setup.tc} onChange={(e) => setSetup({ ...setup, tc: +e.target.value })}>
            {TIME_CONTROLS.map((t, i) => <option key={t.label} value={i}>{t.group} {t.label}</option>)}
          </select>
        </label>
        <label className="label">
          Your colour
          <select className="input" value={setup.color} onChange={(e) => setSetup({ ...setup, color: e.target.value as "w" | "b" })}>
            <option value="w">White</option>
            <option value="b">Black</option>
          </select>
        </label>
        {error ? (
          <p className="notice">{error} <button className="underline" onClick={() => setRetry((r) => r + 1)}>Retry</button></p>
        ) : null}
        <button className="btn btn-gold w-full" disabled={!engine} onClick={start}>{engine ? "Start game" : "Loading Stockfish…"}</button>
        {!user && <p className="muted text-sm">Sign in to save computer games to your history.</p>}
      </div>
    );

  const bar = (c: "w" | "b") => (
    <PlayerBar name={c === setup.color ? (user?.username ?? "You") : `Stockfish · ${LEVELS[setup.level].name}`} detail={c === "w" ? "White" : "Black"} ms={remaining(c)} active={playing && turn === c} />
  );
  return (
    <div className="game-layout">
      <div className="min-w-0 space-y-2">
        {bar(setup.color === "w" ? "b" : "w")}
        <Board fen={fen} lastMove={last} side={setup.color} canMove={playing && turn === setup.color ? setup.color : null} onMove={push} />
        {bar(setup.color)}
      </div>
      <aside className="card h-fit space-y-3">
        <p className="text-sm">{identifyOpening(history.map((m) => m.san))}</p>
        {ending && <div className="result"><strong>{ending.result}</strong> by {ending.reason}</div>}
        {error && <p className="notice">{error} <button className="underline" onClick={() => setRetry((r) => r + 1)}>Retry</button></p>}
        <Moves san={history.map((m) => m.san)} />
        {hint && <p className="notice" aria-live="polite">{hint}</p>}
        <div className="flex flex-wrap gap-2">
          {playing && <button className="btn" disabled={turn !== setup.color || !engine} onClick={askHint}>Hint</button>}
          {playing && (
            <button className="btn btn-danger" onClick={async () => (await confirm("Resign this game?")) && setEnding({ result: setup.color === "w" ? "0-1" : "1-0", reason: "resignation" })}>Resign</button>
          )}
          {ending && <button className="btn btn-gold" onClick={review}>Analyse</button>}
          <button className="btn" onClick={async () => (ending || (await confirm("Abandon this game?"))) && setStarted(false)}>New game</button>
          <button className="btn" onClick={() => navigator.clipboard?.writeText(toPgn(moves, {}, ending?.result)).then(() => toast("PGN copied"), () => toast("Copy is blocked in this browser"))}>Copy PGN</button>
        </div>
      </aside>
    </div>
  );
}

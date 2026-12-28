"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { audio } from "@/engine/audio";
import { defaultSettings, loadSettings, storeSettings, type Settings } from "@/engine/settings";
import { api, AppContext, type Me, type Rating, type Summary } from "./context";
import { AiGame, OnlineGame, type ChatLine, type LiveGame } from "./GameViews";
import * as P from "./Pages";
import Review from "./Review";

const PROTECTED = ["play", "game", "friends", "messages", "profile", "u", "history", "notifications", "admin"];

export default function App() {
  const [route, setRoute] = useState("home");
  const [user, setUser] = useState<Me | null>(null);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [live, setLive] = useState<LiveGame | null>(null);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [settings, setAll] = useState<Settings>(defaultSettings());
  const [loading, setLoading] = useState<{ progress: number; step: string; error: string; done: boolean }>({ progress: 0, step: "Starting", error: "", done: false });
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [dialog, setDialog] = useState<{ text: string; answer: (ok: boolean) => void } | null>(null);
  const [connection, setConnection] = useState(true);
  const [gameError, setGameError] = useState("");
  const toastId = useRef(0);

  const toast = useCallback((text: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  const confirm = useCallback((text: string) => new Promise<boolean>((resolve) => setDialog({ text, answer: (ok) => { setDialog(null); resolve(ok); } })), []);
  const go = useCallback((path: string) => {
    window.location.hash = `/${path}`;
    window.scrollTo(0, 0);
  }, []);
  const setSettings = useCallback((patch: Partial<Settings>) => {
    setAll((old) => {
      const next = { ...old, ...patch };
      storeSettings(next);
      return next;
    });
  }, []);
  const refresh = useCallback(async () => {
    const data = await api<{ user: Me | null; ratings?: Rating[] }>("me");
    setUser(data.user);
    setRatings(data.ratings ?? []);
    if (!data.user) setSummary(null);
  }, []);

  const boot = useCallback(async () => {
    const step = (progress: number, text: string) => setLoading({ progress, step: text, error: "", done: false });
    const pause = () => new Promise((r) => setTimeout(r, 30));
    try {
      step(10, "Reading your settings");
      const stored = loadSettings();
      setAll(stored);
      step(25, "Contacting the hall");
      await refresh().catch((e) => toast(`${e.message}. Computer play still works.`));
      step(45, "Carving boards and pieces");
      const { surface } = await import("@/engine/materials");
      const kinds = ["walnut", "maple", "leather"] as const;
      for (let i = 0; i < kinds.length; i++) {
        await pause();
        surface(kinds[i], stored.textureSize);
        step(55 + i * 10, `Finishing ${kinds[i]} texture`);
      }
      step(85, "Loading the chess engine");
      await fetch("/engine/stockfish-19-lite-single.wasm").then((r) => {
        if (!r.ok) throw new Error();
        return r.arrayBuffer();
      }).catch(() => toast("The chess engine could not be preloaded; it will retry when needed."));
      setLoading({ progress: 100, step: "Ready", error: "", done: true });
    } catch {
      setLoading((l) => ({ ...l, error: "Something failed to load." }));
    }
  }, [refresh, toast]);

  useEffect(() => {
    void boot();
    const read = () => setRoute(window.location.hash.replace(/^#\/?/, "") || "home");
    read();
    window.addEventListener("hashchange", read);
    const unlock = () => audio.unlock();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => {});
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [boot]);

  useEffect(() => audio.setLevels(settings.music, settings.effects, settings.muted), [settings]);

  const [page, ...rest] = route.split("/");
  const arg = rest.join("/");
  const gameId = page === "game" ? arg : null;

  // One server-sent event stream carries account events and the open game.
  useEffect(() => {
    setLive(null);
    setChat([]);
    if (!user) return;
    const source = new EventSource(`/api/stream${gameId ? `?game=${encodeURIComponent(gameId)}` : ""}`);
    source.onopen = () => setConnection(true);
    source.onerror = () => setConnection(false);
    source.addEventListener("user", (e) => setSummary(JSON.parse(e.data)));
    source.addEventListener("game", (e) => setLive({ view: JSON.parse(e.data), receivedAt: performance.now() }));
    source.addEventListener("chat", (e) => setChat(JSON.parse(e.data)));
    return () => source.close();
  }, [user?.id, gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  const previous = useRef<Summary | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = summary;
    if (!before || !summary) return;
    if (summary.messages > before.messages) {
      audio.play("message");
      toast("New message");
    }
    if (summary.lastNotification > before.lastNotification) {
      api<{ notifications: { type: string; text: string; link: string }[] }>("notifications").then(({ notifications }) => {
        const latest = notifications[0];
        if (!latest) return;
        audio.play(latest.type === "friend" ? "friend" : "notify");
        toast(latest.text);
        if (latest.type === "match" && latest.link !== route) go(latest.link);
      }).catch(() => {});
      void refresh().catch(() => {});
    }
  }, [summary]); // eslint-disable-line react-hooks/exhaustive-deps

  // Surface a bad or removed game link instead of waiting on the stream.
  useEffect(() => {
    setGameError("");
    if (gameId && user) api(`games/${encodeURIComponent(gameId)}`).catch((e) => setGameError(e.message));
  }, [gameId, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ratings change when a game ends.
  useEffect(() => {
    if (live?.view.status === "finished") void refresh().catch(() => {});
  }, [live?.view.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const state = useMemo(() => ({ user, ratings, summary, settings, setSettings, refresh, go, toast, confirm }), [user, ratings, summary, settings, setSettings, refresh, go, toast, confirm]);

  if (!loading.done)
    return (
      <div className="splash">
        <div className="logo">♞</div>
        <h1>Gambit Hall</h1>
        <div className="progress" role="progressbar" aria-valuenow={loading.progress} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${loading.progress}%` }} /></div>
        <p>{loading.error || `${loading.step}… ${loading.progress}%`}</p>
        {loading.error && <button className="btn btn-gold" onClick={boot}>Retry</button>}
      </div>
    );

  const nav: [string, string, number?][] = [
    ["home", "Home"],
    ["play", "Play"],
    ["ai", "Computer"],
    ...(user
      ? ([
          ["friends", "Friends"],
          ["messages", "Messages", summary?.messages],
          ["history", "History"],
          ["notifications", "Alerts", summary?.notifications],
        ] as [string, string, number?][])
      : []),
    ["leaderboard", "Ranks"],
    ["settings", "Settings"],
    ...(user?.admin ? ([["admin", "Admin"]] as [string, string][]) : []),
  ];

  let view;
  if (PROTECTED.includes(page) && !user) view = <P.Auth />;
  else if (page === "auth") view = <P.Auth />;
  else if (page === "play") view = <P.Lobby />;
  else if (page === "game") view = live?.view.id === arg ? <OnlineGame key={arg} live={live} chat={chat} /> : <div className="card text-center">{gameError ? <p>{gameError}</p> : <><div className="spinner" /><p>Connecting to the game…</p></>}<button className="btn mt-3" onClick={() => go("play")}>Back to lobby</button></div>;
  else if (page === "ai") view = <AiGame />;
  else if (page === "review") view = <Review key={arg} id={arg || "local"} />;
  else if (page === "friends") view = <P.Friends />;
  else if (page === "messages") view = <P.Messages withId={Number(arg) || null} />;
  else if (page === "profile") view = <P.Profile key={user!.username} name={user!.username} />;
  else if (page === "u") view = <P.Profile key={arg} name={arg} />;
  else if (page === "history") view = <P.GameHistory />;
  else if (page === "leaderboard") view = <P.Leaderboard />;
  else if (page === "notifications") view = <P.Notifications />;
  else if (page === "settings") view = <P.SettingsPage />;
  else if (page === "admin") view = <P.Admin />;
  else view = <P.Home />;

  return (
    <AppContext.Provider value={state}>
      <header>
        <button className="brand" onClick={() => go("home")}><span>♞</span> Gambit Hall</button>
        <nav aria-label="Main">
          {nav.map(([path, label, count]) => (
            <button key={path} aria-current={page === path ? "page" : undefined} onClick={() => go(path)}>
              {label}{count ? <span className="badge">{count}</span> : null}
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <button className="btn btn-sm" aria-label={settings.muted ? "Unmute" : "Mute"} onClick={() => setSettings({ muted: !settings.muted })}>{settings.muted ? "🔇" : "🔊"}</button>
          <button className="btn btn-sm" onClick={() => go(user ? "profile" : "auth")}>{user ? `${user.avatar} ${user.username}` : "Sign in"}</button>
        </div>
      </header>
      {user && !connection && <p className="notice text-center" role="status">Connection interrupted. Reconnecting…</p>}
      <main key={page} className="fade-in">{view}</main>
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id}>{t.text}</div>)}</div>
      {dialog && (
        <div className="overlay fixed" role="alertdialog" aria-modal="true" aria-label={dialog.text} onKeyDown={(e) => e.key === "Escape" && dialog.answer(false)}>
          <div className="card space-y-3 text-center">
            <p>{dialog.text}</p>
            <div className="flex justify-center gap-2">
              <button className="btn" autoFocus onClick={() => dialog.answer(false)}>Cancel</button>
              <button className="btn btn-gold" onClick={() => dialog.answer(true)}>Confirm</button>
            </div>
          </div>
        </div>
      )}
    </AppContext.Provider>
  );
}

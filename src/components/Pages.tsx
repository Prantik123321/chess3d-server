"use client";
import { useCallback, useEffect, useState } from "react";
import { audio } from "@/engine/audio";
import { ENVIRONMENT_NAMES, PRESETS, type Preset, type Settings } from "@/engine/settings";
import { tcLabel, TIME_CONTROLS } from "@/lib/chess/timecontrols";
import type { GameView } from "@/lib/server/games";
import { api, useApp, type Rating } from "./context";

type Person = { id: number; username: string; avatar: string; country: string; online: boolean };
type Friend = Person & { activity: string; gameId: string | null; unread: number };
type HistoryGame = GameView & { finishedAt: string };

/** Loads data with explicit loading, error and retry states. */
export function useLoad<T>(path: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(
    () =>
      api<T>(path).then(
        (d) => {
          setData(d);
          setError("");
        },
        (e) => setError(e.message),
      ),
    [path],
  );
  useEffect(() => {
    void reload();
  }, [reload, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  const state = error ? (
    <div className="card">{error} <button className="btn ml-2" onClick={reload}>Retry</button></div>
  ) : !data ? (
    <div className="card"><div className="spinner" /></div>
  ) : null;
  return { data, state, reload };
}

const countryName = (code: string) => (code ? (new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code) : "");
const COUNTRIES = "AE AR AT AU BD BE BG BR CA CH CL CN CO CU CZ DE DK DZ EE EG ES ET FI FR GB GE GH GR HK HR HU ID IE IL IN IQ IR IS IT JM JO JP KE KR KZ LB LK LT LV MA MX MY NG NL NO NP NZ PE PH PK PL PT RO RS RU SA SE SG SI SK TH TN TR TW TZ UA UG US UY UZ VE VN ZA ZW".split(" ");

export function Home() {
  const { user, go, ratings, summary } = useApp();
  const tiles = [
    ["play", "♞", "Play Online", "Matchmaking, private rooms and live games"],
    ["ai", "♜", "Play the Computer", "Six Stockfish levels, works without an account"],
    ["friends", "♟", "Friends", "Search, challenge and chat"],
    ["review/local", "♝", "Game Analysis", "Review your last game or import a PGN"],
    ["leaderboard", "♛", "Leaderboards", "Separate ratings for each time control"],
    ["settings", "♚", "Settings", "Graphics, sound and accessibility"],
  ];
  return (
    <div className="space-y-6">
      <section className="hero">
        <h1>Gambit Hall</h1>
        <p>{user ? `Welcome back, ${user.username}.` : "Real boards, real rivals. Sign in to play people online."}</p>
        <div className="flex flex-wrap gap-2">
          {summary?.activeGameId && <button className="btn btn-gold" onClick={() => go(`game/${summary.activeGameId}`)}>Return to your game</button>}
          <button className="btn btn-gold" onClick={() => go(user ? "play" : "auth")}>{user ? "Find a match" : "Sign in or register"}</button>
          <button className="btn" onClick={() => go("ai")}>Play Stockfish</button>
        </div>
      </section>
      {user && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {ratings.map((r) => (
            <div key={r.category} className="card">
              <p className="muted capitalize">{r.category}</p>
              <p className="text-3xl font-bold">{r.rating}</p>
              <p className="muted text-xs">{r.wins}W {r.losses}L {r.draws}D</p>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map(([path, icon, title, about]) => (
          <button key={path} className="tile" onClick={() => go(path)}>
            <span aria-hidden>{icon}</span>
            <strong>{title}</strong>
            <small>{about}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Auth() {
  const { refresh, go } = useApp();
  const [mode, setMode] = useState<"login" | "register" | "recover">("login");
  const [form, setForm] = useState({ email: "", username: "", password: "", recoveryCode: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const field = (name: keyof typeof form, label: string, type: string, auto: string) => (
    <label className="label">
      {label}
      <input className="input" type={type} autoComplete={auto} required value={form[name]} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
    </label>
  );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ recoveryCode?: string }>(`auth/${mode}`, form);
      await refresh();
      if (result.recoveryCode) setCode(result.recoveryCode);
      else go("home");
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }
  if (code)
    return (
      <div className="card mx-auto max-w-md space-y-3 text-center">
        <h2>Save your recovery code</h2>
        <p className="muted">It is shown once. It is the only way to reset a forgotten password.</p>
        <p className="font-mono text-xl text-amber-300">{code}</p>
        <button className="btn btn-gold" onClick={() => go("home")}>I have saved it</button>
      </div>
    );
  return (
    <form className="card mx-auto max-w-md space-y-3" onSubmit={submit}>
      <h2>{mode === "login" ? "Sign in" : mode === "register" ? "Create your account" : "Recover your account"}</h2>
      {field("email", "Email", "email", "email")}
      {mode === "register" && field("username", "Username", "text", "username")}
      {mode === "recover" && field("recoveryCode", "Recovery code", "text", "off")}
      {field("password", mode === "recover" ? "New password" : "Password", "password", mode === "login" ? "current-password" : "new-password")}
      {error && <p className="notice" role="alert">{error}</p>}
      <button className="btn btn-gold w-full" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : mode === "register" ? "Register" : "Reset password"}</button>
      <div className="flex justify-between text-sm">
        <button type="button" className="link" onClick={() => setMode(mode === "register" ? "login" : "register")}>{mode === "register" ? "I have an account" : "Create account"}</button>
        <button type="button" className="link" onClick={() => setMode(mode === "recover" ? "login" : "recover")}>{mode === "recover" ? "Back to sign in" : "Forgot password?"}</button>
      </div>
    </form>
  );
}

export function Lobby() {
  const { go, toast, summary } = useApp();
  const [rated, setRated] = useState(false);
  const [color, setColor] = useState("random");
  const [custom, setCustom] = useState({ minutes: 20, increment: 5 });
  const [tc, setTc] = useState({ base: 300, increment: 0 });
  const [code, setCode] = useState("");
  const live = useLoad<{ games: GameView[] }>("games/live");
  const open = (path: string, body: unknown) =>
    api<{ id: string }>(path, body).then(
      (r) => go(`game/${r.id}`),
      (e) => {
        toast(e.message);
        if (e.data?.gameId) go(`game/${e.data.gameId}`);
      },
    );
  const customTc = { base: Math.round(custom.minutes * 60), increment: custom.increment };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {summary?.activeGameId && (
        <button className="btn btn-gold lg:col-span-2" onClick={() => go(`game/${summary.activeGameId}`)}>You have a game in progress. Reconnect</button>
      )}
      <div className="card space-y-3">
        <h2>Quick match <small className="muted">rated</small></h2>
        {["Bullet", "Blitz", "Rapid", "Classical"].map((group) => (
          <div key={group}>
            <p className="muted text-sm">{group}</p>
            <div className="flex flex-wrap gap-2">
              {TIME_CONTROLS.filter((t) => t.group === group).map((t) => (
                <button key={t.label} className="btn min-w-20" onClick={() => open("matchmaking", { base: t.base, increment: t.increment })}>{t.label}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="card space-y-3">
        <h2>Play with a friend</h2>
        <label className="label">
          Time control
          <select
            className="input"
            onChange={(e) => {
              const found = TIME_CONTROLS.find((t) => t.label === e.target.value);
              setTc(found ? { base: found.base, increment: found.increment } : { base: -1, increment: 0 });
            }}
            defaultValue="5+0"
          >
            {TIME_CONTROLS.map((t) => <option key={t.label}>{t.label}</option>)}
            <option value="custom">Custom…</option>
          </select>
        </label>
        {tc.base === -1 && (
          <div className="flex gap-2">
            <label className="label flex-1">Minutes<input className="input" type="number" min={1} max={180} value={custom.minutes} onChange={(e) => setCustom({ ...custom, minutes: +e.target.value })} /></label>
            <label className="label flex-1">Increment (s)<input className="input" type="number" min={0} max={180} value={custom.increment} onChange={(e) => setCustom({ ...custom, increment: +e.target.value })} /></label>
          </div>
        )}
        <label className="label">
          Your colour
          <select className="input" value={color} onChange={(e) => setColor(e.target.value)}>
            <option value="random">Random</option>
            <option value="white">White</option>
            <option value="black">Black</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={rated} onChange={(e) => setRated(e.target.checked)} /> Rated game</label>
        <button className="btn btn-gold w-full" onClick={() => open("games", { ...(tc.base === -1 ? customTc : tc), color, rated })}>Create private room</button>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void open("games/join", { code }); }}>
          <input className="input uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Room code" maxLength={6} aria-label="Room code" />
          <button className="btn">Join</button>
        </form>
        <button className="link text-sm" onClick={() => go("friends")}>Challenge a friend directly →</button>
      </div>
      <div className="card lg:col-span-2">
        <div className="flex justify-between"><h2>Live games</h2><button className="btn btn-sm" onClick={live.reload}>Refresh</button></div>
        {live.state ?? (live.data!.games.length === 0 ? <p className="muted">No games are being played right now.</p> : live.data!.games.map((g) => (
          <div key={g.id} className="row">
            <span>{g.white?.username} vs {g.black?.username} · {tcLabel(g.base, g.increment)} · move {Math.ceil(g.moves.length / 2)}</span>
            <button className="btn btn-sm" onClick={() => go(`game/${g.id}`)}>Watch</button>
          </div>
        )))}
      </div>
    </div>
  );
}

export function Friends() {
  const { go, toast, confirm, summary } = useApp();
  const list = useLoad<{ friends: Friend[]; incoming: Friend[]; outgoing: Friend[]; blocked: Friend[] }>("friends", [summary?.lastNotification, summary?.lastMessage]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Person[] | null>(null);
  useEffect(() => {
    const timer = setInterval(list.reload, 15_000);
    return () => clearInterval(timer);
  }, [list.reload]);
  const act = (userId: number, action: string, done: string) =>
    api("friends", { userId, action, reason: "Reported from friends list" }).then(() => { toast(done); void list.reload(); }, (e) => toast(e.message));
  const challenge = (friend: Friend) =>
    api<{ id: string }>("games", { opponentId: friend.id, base: 300, increment: 0, rated: false }).then((r) => go(`game/${r.id}`), (e) => toast(e.message));
  const name = (p: Person) => (
    <button className="text-left" onClick={() => go(`u/${p.username}`)}>
      <span className={`dot ${p.online ? "on" : ""}`} aria-label={p.online ? "online" : "offline"} /> {p.avatar} <strong>{p.username}</strong>
    </button>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="card space-y-2">
        <h2>Find players</h2>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); api<{ users: Person[] }>(`search?q=${encodeURIComponent(query)}`).then((r) => setFound(r.users), (err) => toast(err.message)); }}>
          <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Username (2+ characters)" aria-label="Search users" />
          <button className="btn">Search</button>
        </form>
        {found?.length === 0 && <p className="muted">No players matched.</p>}
        {found?.map((p) => <div key={p.id} className="row">{name(p)}<button className="btn btn-sm" onClick={() => act(p.id, "request", "Request sent")}>Add friend</button></div>)}
      </div>
      {list.state ?? (
        <div className="card space-y-2">
          <h2>Friends ({list.data!.friends.filter((f) => f.online).length} online)</h2>
          {list.data!.friends.length === 0 && <p className="muted">No friends yet. Search for a username to begin.</p>}
          {list.data!.friends.map((f) => (
            <div key={f.id} className="row flex-wrap">
              <div>{name(f)}<p className="muted text-xs">{f.activity}</p></div>
              <div className="flex flex-wrap gap-1">
                <button className="btn btn-sm" onClick={() => go(`messages/${f.id}`)}>Message{f.unread ? ` (${f.unread})` : ""}</button>
                <button className="btn btn-sm" onClick={() => challenge(f)}>Challenge 5+0</button>
                {f.gameId && <button className="btn btn-sm" onClick={() => go(`game/${f.gameId}`)}>Watch</button>}
                <button className="btn btn-sm" onClick={async () => (await confirm(`Remove ${f.username}?`)) && act(f.id, "remove", "Friend removed")}>Remove</button>
                <button className="btn btn-sm" onClick={async () => (await confirm(`Block ${f.username}?`)) && act(f.id, "block", "Blocked")}>Block</button>
              </div>
            </div>
          ))}
          {list.data!.incoming.length > 0 && <h3>Requests for you</h3>}
          {list.data!.incoming.map((f) => <div key={f.id} className="row">{name(f)}<div className="flex gap-1"><button className="btn btn-sm btn-gold" onClick={() => act(f.id, "accept", "You are now friends")}>Accept</button><button className="btn btn-sm" onClick={() => act(f.id, "reject", "Request rejected")}>Reject</button></div></div>)}
          {list.data!.outgoing.length > 0 && <h3>Sent requests</h3>}
          {list.data!.outgoing.map((f) => <div key={f.id} className="row">{name(f)}<button className="btn btn-sm" onClick={() => act(f.id, "cancel", "Request cancelled")}>Cancel</button></div>)}
          {list.data!.blocked.length > 0 && <h3>Blocked</h3>}
          {list.data!.blocked.map((f) => <div key={f.id} className="row">{name(f)}<button className="btn btn-sm" onClick={() => act(f.id, "unblock", "Unblocked")}>Unblock</button></div>)}
        </div>
      )}
    </div>
  );
}

type Message = { id: number; senderId: number; body: string; createdAt: string; deliveredAt: string | null; readAt: string | null };

export function Messages({ withId }: { withId: number | null }) {
  const { go, toast, user, summary } = useApp();
  const friends = useLoad<{ friends: Friend[] }>("friends", [summary?.lastMessage, withId]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const load = useCallback(() => {
    if (withId) api<{ messages: Message[] }>(`messages/${withId}`).then((r) => setMessages(r.messages), (e) => toast(e.message));
  }, [withId, toast]);
  useEffect(() => {
    setMessages([]);
  }, [withId]);
  useEffect(load, [load, summary?.lastMessage, summary?.readReceipts]);
  if (friends.state) return friends.state;
  const partner = friends.data!.friends.find((f) => f.id === withId);
  return (
    <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
      <div className="card">
        <h2>Messages</h2>
        {friends.data!.friends.length === 0 && <p className="muted">Add a friend to start chatting.</p>}
        {friends.data!.friends.map((f) => (
          <button key={f.id} className={`row w-full ${f.id === withId ? "current" : ""}`} onClick={() => go(`messages/${f.id}`)}>
            <span><span className={`dot ${f.online ? "on" : ""}`} /> {f.username}</span>
            {f.unread > 0 && <span className="badge">{f.unread}</span>}
          </button>
        ))}
      </div>
      <div className="card flex min-h-96 flex-col">
        {!partner ? <p className="muted">Choose a friend to open a conversation.</p> : (
          <>
            <h3>{partner.avatar} {partner.username}</h3>
            <div className="chat flex-1" aria-live="polite">
              {messages.length === 0 && <p className="muted">No messages yet. Say hello.</p>}
              {messages.map((m) => (
                <div key={m.id} className={`bubble ${m.senderId === user!.id ? "mine" : ""}`}>
                  <p>{m.body}</p>
                  <small>{new Date(m.createdAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}{m.senderId === user!.id && ` · ${m.readAt ? "read" : m.deliveredAt ? "delivered" : "sent"}`}</small>
                </div>
              ))}
            </div>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) api("messages", { to: partner.id, body: text }).then(() => { setText(""); load(); }, (err) => toast(err.message)); }}>
              <input className="input" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Message" aria-label="Message" />
              {["😊", "♟️"].map((emoji) => <button key={emoji} type="button" className="btn" onClick={() => setText((t) => t + emoji)}>{emoji}</button>)}
              <button className="btn btn-gold">Send</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export function HistoryList({ games, userId }: { games: HistoryGame[]; userId: number }) {
  const { go } = useApp();
  if (!games.length) return <p className="muted">No finished games yet.</p>;
  return (
    <>
      {games.map((g) => {
        const white = g.white?.id === userId;
        const outcome = g.result === "1/2-1/2" ? "Draw" : (g.result === "1-0") === white ? "Won" : "Lost";
        const opponent = (white ? g.black : g.white)?.username ?? `Stockfish (${g.aiLevel})`;
        const delta = white ? g.whiteDelta : g.blackDelta;
        return (
          <div key={g.id} className="row">
            <span><strong>{outcome}</strong> vs {opponent} <span className="muted text-xs">{g.reason} · {tcLabel(g.base, g.increment)} · {new Date(g.finishedAt).toLocaleDateString()}{delta !== null && ` · ${delta >= 0 ? "+" : ""}${delta}`}</span></span>
            <button className="btn btn-sm" onClick={() => go(`review/${g.id}`)}>Review</button>
          </div>
        );
      })}
    </>
  );
}

type ProfileData = { profile: Person & { background: string; bio: string; createdAt: string; ratings: Rating[] }; games: HistoryGame[] };
const AVATARS = ["♔", "♕", "♖", "♗", "♘", "♙", "♚", "♛", "♜", "♝", "♞", "♟"];

export function Profile({ name }: { name: string }) {
  const { user, refresh, toast, go } = useApp();
  const { data, state, reload } = useLoad<ProfileData>(`users/${encodeURIComponent(name)}`);
  const [edit, setEdit] = useState<{ avatar: string; background: string; bio: string; country: string } | null>(null);
  if (state) return state;
  const p = data!.profile;
  const totals = p.ratings.reduce((t, r) => ({ games: t.games + r.games, wins: t.wins + r.wins, losses: t.losses + r.losses, draws: t.draws + r.draws }), { games: 0, wins: 0, losses: 0, draws: 0 });
  const mine = p.id === user?.id;
  return (
    <div className="space-y-4">
      <div className={`banner ${p.background}`}>
        <span className="text-6xl">{p.avatar}</span>
        <div>
          <h2>{p.username}</h2>
          <p className="text-sm">{p.online ? "Online" : "Offline"}{p.country && ` · ${countryName(p.country)}`} · joined {new Date(p.createdAt).toLocaleDateString()}</p>
          <p>{p.bio}</p>
        </div>
      </div>
      <p>Rated record: {totals.games} games · {totals.wins} wins · {totals.losses} losses · {totals.draws} draws</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {p.ratings.map((r) => <div key={r.category} className="card"><p className="muted capitalize">{r.category}</p><p className="text-2xl font-bold">{r.rating}</p><p className="muted text-xs">{r.games} games</p></div>)}
      </div>
      {mine && <p className="muted text-xs">Account ID: {p.id}</p>}
      {mine && !edit && <button className="btn" onClick={() => setEdit({ avatar: user!.avatar, background: user!.background, bio: user!.bio, country: user!.country })}>Edit profile</button>}
      {edit && (
        <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); api("me", edit).then(async () => { await refresh(); await reload(); setEdit(null); toast("Profile saved"); }, (err) => toast(err.message)); }}>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Avatar">
            {AVATARS.map((a) => <button type="button" key={a} role="radio" aria-checked={edit.avatar === a} className={`btn text-2xl ${edit.avatar === a ? "btn-gold" : ""}`} onClick={() => setEdit({ ...edit, avatar: a })}>{a}</button>)}
          </div>
          <label className="label">Background<select className="input" value={edit.background} onChange={(e) => setEdit({ ...edit, background: e.target.value })}>{["walnut", "marble", "midnight", "sunset", "emerald"].map((b) => <option key={b}>{b}</option>)}</select></label>
          <label className="label">Country<select className="input" value={edit.country} onChange={(e) => setEdit({ ...edit, country: e.target.value })}><option value="">Not set</option>{COUNTRIES.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}</select></label>
          <label className="label">Bio<textarea className="input" maxLength={280} value={edit.bio} onChange={(e) => setEdit({ ...edit, bio: e.target.value })} /></label>
          <div className="flex gap-2"><button className="btn btn-gold">Save</button><button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
        </form>
      )}
      <div className="card"><h3>Recent activity</h3><HistoryList games={data!.games} userId={p.id} /></div>
      {mine && <button className="btn" onClick={() => api("auth/logout", {}).then(async () => { await refresh(); go("home"); }, (e) => toast(e.message))}>Log out</button>}
    </div>
  );
}

export function GameHistory() {
  const { user } = useApp();
  const { data, state } = useLoad<{ games: HistoryGame[] }>("games/history");
  return state ?? <div className="card"><h2>Game history</h2><HistoryList games={data!.games} userId={user!.id} /></div>;
}

export function Leaderboard() {
  const [category, setCategory] = useState("blitz");
  const { go } = useApp();
  const { data, state } = useLoad<{ players: (Person & { rating: number; games: number; wins: number; losses: number; draws: number })[] }>(`leaderboard?category=${category}`);
  return (
    <div className="card">
      <h2>Leaderboard</h2>
      <div className="mb-3 flex flex-wrap gap-2">
        {["bullet", "blitz", "rapid", "classical"].map((c) => <button key={c} className={`btn btn-sm capitalize ${c === category ? "btn-gold" : ""}`} onClick={() => setCategory(c)}>{c}</button>)}
      </div>
      {state ?? (data!.players.length === 0 ? <p className="muted">No rated {category} games yet.</p> : data!.players.map((p, i) => (
        <button key={p.id} className="row w-full" onClick={() => go(`u/${p.username}`)}>
          <span>{i + 1}. {p.avatar} {p.username}</span>
          <span><strong>{p.rating}</strong> <span className="muted text-xs">{p.wins}W {p.losses}L {p.draws}D</span></span>
        </button>
      )))}
    </div>
  );
}

export function Notifications() {
  const { go, summary } = useApp();
  const { data, state, reload } = useLoad<{ notifications: { id: number; text: string; link: string; read: boolean; createdAt: string }[] }>("notifications", [summary?.lastNotification]);
  return state ?? (
    <div className="card">
      <div className="flex justify-between"><h2>Notifications</h2><button className="btn btn-sm" onClick={() => api("notifications", {}).then(reload)}>Mark all read</button></div>
      {data!.notifications.length === 0 && <p className="muted">You are all caught up.</p>}
      {data!.notifications.map((n) => (
        <button key={n.id} className="row w-full text-left" onClick={() => go(n.link)}>
          <span>{!n.read && <span className="dot on" />} {n.text}</span>
          <span className="muted text-xs">{new Date(n.createdAt).toLocaleString()}</span>
        </button>
      ))}
    </div>
  );
}

export function SettingsPage() {
  const { settings, setSettings } = useApp();
  const select = <K extends keyof Settings>(label: string, key: K, options: [Settings[K], string][]) => (
    <label className="label">
      {label}
      <select className="input" value={String(settings[key])} onChange={(e) => setSettings({ [key]: options.find(([v]) => String(v) === e.target.value)![0] } as Partial<Settings>)}>
        {options.map(([v, text]) => <option key={String(v)} value={String(v)}>{text}</option>)}
      </select>
    </label>
  );
  const toggle = (label: string, key: "antialias" | "showStats" | "view2d" | "reducedMotion" | "highContrast" | "muted") => (
    <label className="flex items-center gap-2"><input type="checkbox" checked={settings[key]} onChange={(e) => setSettings({ [key]: e.target.checked })} /> {label}</label>
  );
  const slider = (label: string, key: "music" | "effects") => (
    <label className="label">{label}: {Math.round(settings[key] * 100)}%<input type="range" min={0} max={1} step={0.05} value={settings[key]} onChange={(e) => setSettings({ [key]: +e.target.value })} /></label>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="card space-y-3">
        <h2>Graphics</h2>
        <label className="label">
          Profile
          <select
            className="input"
            value={settings.preset}
            onChange={(e) => {
              const preset = e.target.value as Preset;
              const { shadows, textureSize, antialias } = PRESETS[preset];
              setSettings({ preset, shadows, textureSize, antialias });
            }}
          >
            {Object.keys(PRESETS).map((p) => <option key={p} value={p}>{p.toUpperCase()}</option>)}
          </select>
        </label>
        {select("Resolution scale", "resolution", [[0.6, "60%"], [0.8, "80%"], [1, "100%"], [1.25, "125%"]])}
        {select("Shadow quality", "shadows", [[0, "Off"], [1024, "Medium"], [2048, "High"], [4096, "Ultra"]])}
        {select("Texture quality", "textureSize", [[256, "Low"], [512, "Medium"], [1024, "High"]])}
        {select("Frame limit (VSync follows the browser)", "fpsCap", [[0, "Display refresh"], [60, "60 fps"], [30, "30 fps"]])}
        {toggle("Anti-aliasing", "antialias")}
        {toggle("Show FPS, GPU and memory", "showStats")}
      </div>
      <div className="card space-y-3">
        <h2>Scene</h2>
        {select("Environment", "environment", Object.entries(ENVIRONMENT_NAMES) as [Settings["environment"], string][])}
        {select("Board", "board", [["walnut", "Walnut and maple"], ["marble", "Black and white marble"], ["glass", "Clear and frosted glass"]])}
        {select("Pieces", "pieces", [["wood", "Wood"], ["ceramic", "Ceramic"], ["marble", "Marble"], ["glass", "Glass"], ["metal", "Brushed metal and gold"]])}
        <h3>Accessibility</h3>
        {toggle("2D board", "view2d")}
        {toggle("Reduce motion", "reducedMotion")}
        {toggle("High-contrast move hints", "highContrast")}
        <p className="muted text-xs">Board keys: arrows move the cursor, Enter selects, Escape cancels.</p>
      </div>
      <div className="card space-y-3">
        <h2>Sound</h2>
        {slider("Music", "music")}
        {slider("Effects", "effects")}
        {toggle("Mute all", "muted")}
        <button className="btn" onClick={() => { audio.unlock(); setTimeout(() => audio.play("notify"), 100); }}>Test sound</button>
      </div>
    </div>
  );
}

type AdminData = { totals: Record<string, number>; modes: { kind: string; category: string; n: number }[]; events: { id: number; action: string; detail: string; createdAt: string }[]; reports: { id: number; targetId: number; reason: string; createdAt: string }[] };

export function Admin() {
  const { data, state } = useLoad<AdminData>("admin");
  return state ?? (
    <div className="space-y-4">
      <h2>Administration</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Object.entries(data!.totals).map(([k, v]) => <div key={k} className="card"><p className="muted text-xs">{k.replace(/([A-Z])/g, " $1")}</p><p className="text-2xl font-bold">{v}</p></div>)}
      </div>
      <div className="card"><h3>Popular modes</h3>{data!.modes.map((m) => <div key={m.kind + m.category} className="row"><span>{m.kind} · {m.category}</span><strong>{m.n}</strong></div>)}</div>
      <div className="card"><h3>Errors, suspicious activity and failed sign-ins</h3>{data!.events.map((e) => <div key={e.id} className="row text-xs"><span>{e.action} {e.detail}</span><span>{new Date(e.createdAt).toLocaleString()}</span></div>)}</div>
      <div className="card"><h3>Player reports</h3>{data!.reports.length === 0 && <p className="muted">None.</p>}{data!.reports.map((r) => <div key={r.id} className="row text-sm"><span>Player #{r.targetId}: {r.reason}</span><span>{new Date(r.createdAt).toLocaleDateString()}</span></div>)}</div>
    </div>
  );
}

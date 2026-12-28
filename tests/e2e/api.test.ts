/**
 * End-to-end tests against a running server and its database.
 * BASE_URL=http://127.0.0.1:3100 DATABASE_URL=... node --test tests/e2e/api.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const DB = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/app_db";
const run = Date.now().toString(36).slice(-6);
const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.7`;

async function sql(query: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    return (await client.query(query, params)).rows;
  } finally {
    await client.end();
  }
}

class Player {
  cookie = "";
  id = 0;
  recovery = "";
  name: string;
  constructor(name: string) {
    this.name = name;
  }
  get email() {
    return `${this.name}@test.invalid`;
  }
  async call(path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(`${BASE}/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "x-real-ip": ip,
        ...(this.cookie && { cookie: this.cookie }),
        ...(body !== undefined && { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = response.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, data: (await response.json().catch(() => ({}))) as any };
  }
  async ok(path: string, body?: unknown) {
    const r = await this.call(path, body);
    assert.equal(r.status, 200, `${path}: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  async register() {
    const data = await this.ok("auth/register", { email: this.email, username: this.name, password: "correct-horse" });
    this.recovery = data.recoveryCode;
    this.id = (await this.ok("me")).user.id;
  }
  rating = async (category: string) =>
    (await this.ok("me")).ratings.find((r: { category: string }) => r.category === category);
}

const alice = new Player(`al_${run}`);
const bob = new Player(`bo_${run}`);
const eve = new Player(`ev_${run}`);

/** Creates a private room and joins it; returns players as [white, black]. */
async function room(rated: boolean, base = 300) {
  const { id, code } = await alice.ok("games", { base, increment: 0, color: "white", rated });
  await bob.ok("games/join", { code });
  return id as string;
}

async function play(id: string, moves: string[], from = 0) {
  for (let i = from; i < moves.length; i++) await (i % 2 ? bob : alice).ok(`games/${id}/move`, { uci: moves[i], ply: i });
}

test("registration, validation and sessions", async () => {
  await Promise.all([alice.register(), bob.register(), eve.register()]);
  assert.match(alice.recovery, /^[0-9A-F]{4}(-[0-9A-F]{4}){4}$/);
  const again = await new Player(alice.name).call("auth/register", { email: alice.email, username: alice.name, password: "correct-horse" });
  assert.equal(again.status, 409);
  const short = await new Player("x").call("auth/register", { email: "x@y.zz", username: "shorty", password: "1" });
  assert.equal(short.status, 400);
  const [row] = await sql("select password_hash, recovery_hash from users where id = $1", [alice.id]);
  assert.ok(!row.password_hash.includes("correct-horse") && !row.recovery_hash.includes(alice.recovery));
});

test("login, logout, recovery and invalid sessions", async () => {
  const other = new Player(alice.name);
  assert.equal((await other.call("auth/login", { email: alice.email, password: "wrong-password" })).status, 401);
  await other.ok("auth/login", { email: alice.email, password: "correct-horse" });
  const old = other.cookie;
  await other.ok("auth/logout", {});
  other.cookie = old;
  assert.equal((await other.call("friends")).status, 401);
  other.cookie = `gh_session=${"0".repeat(64)}`;
  assert.equal((await other.call("friends")).status, 401);
  assert.equal((await other.call("auth/recover", { email: alice.email, recoveryCode: "AAAA-BBBB-CCCC", password: "new-password-1" })).status, 401);
  const data = await alice.ok("auth/recover", { email: alice.email, recoveryCode: alice.recovery, password: "new-password-1" });
  assert.notEqual(data.recoveryCode, alice.recovery);
});

test("cross-origin and non-JSON writes are rejected; admin is closed", async () => {
  assert.equal((await alice.call("me", { bio: "x" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await alice.call("me", { bio: "x" }, { "content-type": "text/plain" })).status, 415);
  assert.equal((await alice.call("admin")).status, 403);
});

test("profile is saved", async () => {
  await alice.ok("me", { bio: "Knight lover", country: "GB", avatar: "♛", background: "emerald" });
  const { profile } = await bob.ok(`users/${alice.name}`);
  assert.deepEqual([profile.bio, profile.country, profile.avatar, profile.background], ["Knight lover", "GB", "♛", "emerald"]);
  assert.equal(profile.email, undefined);
});

test("friends, private messages, delivery status and blocking", async () => {
  assert.equal((await alice.ok(`search?q=bo_${run}`)).users[0].id, bob.id);
  assert.equal((await alice.call("messages", { to: bob.id, body: "hi" })).status, 403);
  await alice.ok("friends", { userId: bob.id, action: "request" });
  assert.equal((await bob.call("friends", { userId: alice.id, action: "request" })).status, 409);
  await bob.ok("friends", { userId: alice.id, action: "accept" });
  await alice.ok("messages", { to: bob.id, body: "good luck ♟️" });
  assert.equal((await alice.ok(`messages/${bob.id}`)).messages[0].readAt, null);
  assert.equal((await bob.ok(`messages/${alice.id}`)).messages[0].body, "good luck ♟️");
  assert.ok((await alice.ok(`messages/${bob.id}`)).messages[0].readAt);
  assert.equal((await eve.ok(`messages/${alice.id}`)).messages.length, 0);
  assert.ok((await bob.ok("notifications")).notifications.length >= 1);
  await bob.ok("friends", { userId: alice.id, action: "block" });
  assert.equal((await alice.call("messages", { to: bob.id, body: "?" })).status, 403);
  assert.equal((await alice.call("friends", { userId: bob.id, action: "request" })).status, 403);
  assert.equal((await alice.call("games", { opponentId: bob.id, base: 300, increment: 0 })).status, 403);
  await bob.ok("friends", { userId: alice.id, action: "unblock" });
});

test("server validates turns, legality and duplicates; rating applied once", async () => {
  const before = (await alice.rating("blitz")).rating;
  const id = await room(true);
  assert.equal((await bob.call(`games/${id}/move`, { uci: "e7e5", ply: 0 })).status, 409);
  assert.equal((await alice.call(`games/${id}/move`, { uci: "e2e5", ply: 0 })).status, 422);
  assert.equal((await eve.call(`games/${id}/move`, { uci: "f2f3", ply: 0 })).status, 403);
  assert.equal((await eve.call("messages", { gameId: id, body: "kibitz" })).status, 403);
  await alice.ok("messages", { gameId: id, body: "have fun" });
  const race = await Promise.all([1, 2, 3].map(() => alice.call(`games/${id}/move`, { uci: "f2f3", ply: 0 })));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409, 409]);
  await play(id, ["f2f3", "e7e5", "g2g4", "d8h4"], 1);
  const { game } = await eve.ok(`games/${id}`);
  assert.deepEqual([game.status, game.result, game.reason, game.moves.length], ["finished", "0-1", "checkmate", 4]);
  assert.equal((await alice.call(`games/${id}/resign`, {})).status, 422);
  const a = await alice.rating("blitz");
  const b = await bob.rating("blitz");
  assert.deepEqual([a.rating, a.losses, a.games], [before + game.whiteDelta, 1, 1]);
  assert.deepEqual([b.wins, b.games], [1, 1]);
  assert.ok(game.whiteDelta < 0 && game.blackDelta > 0);
  assert.equal((await alice.ok("games/history")).games[0].id, id);
});

test("draw by agreement and by claimed repetition", async () => {
  const first = await room(false);
  await alice.ok(`games/${first}/draw-offer`, {});
  assert.equal((await alice.call(`games/${first}/draw-accept`, {})).status, 409);
  await bob.ok(`games/${first}/draw-accept`, {});
  assert.equal((await alice.ok(`games/${first}`)).game.reason, "agreement");
  const second = await room(false);
  assert.equal((await alice.call(`games/${second}/claim-draw`, {})).status, 409);
  const loop = ["g1f3", "g8f6", "f3g1", "f6g8"];
  await play(second, [...loop, ...loop]);
  await alice.ok(`games/${second}/claim-draw`, {});
  assert.equal((await alice.ok(`games/${second}`)).game.reason, "threefold repetition");
});

test("clocks are server-authoritative and expire", async () => {
  const id = await room(false, 60);
  await sql("update games set turn_started_at = now() - interval '61 seconds' where id = $1", [id]);
  const late = await alice.call(`games/${id}/move`, { uci: "e2e4", ply: 0 });
  assert.equal(late.status, 422);
  const { game } = await alice.ok(`games/${id}`);
  assert.deepEqual([game.result, game.reason, game.clocks.white], ["0-1", "timeout", 0]);
});

test("event stream synchronises two players and survives reconnection", async () => {
  const id = await room(false);
  const listen = async () => {
    const abort = new AbortController();
    const response = await fetch(`${BASE}/api/stream?game=${id}`, { headers: { cookie: bob.cookie }, signal: abort.signal });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    let buffer = "";
    const until = async (ply: number) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        for (const match of buffer.matchAll(/event: game\ndata: (.*)\n\n/g)) {
          const game = JSON.parse(match[1]);
          if (game.moves.length >= ply) return game;
        }
        const { value, done } = await reader.read();
        if (done) break;
        buffer += new TextDecoder().decode(value);
      }
      throw new Error("stream did not deliver the move");
    };
    return { until, close: () => abort.abort() };
  };
  let stream = await listen();
  await stream.until(0);
  const sent = performance.now();
  await alice.ok(`games/${id}/move`, { uci: "e2e4", ply: 0 });
  await stream.until(1);
  console.log(`move visible to opponent after ${Math.round(performance.now() - sent)} ms (local)`);
  stream.close();
  await bob.ok(`games/${id}/move`, { uci: "e7e5", ply: 1 });
  stream = await listen();
  assert.deepEqual((await stream.until(2)).moves, ["e2e4", "e7e5"]);
  stream.close();
  await alice.ok(`games/${id}/resign`, {});
});

test("matchmaking pairs two searching players", async () => {
  const tc = { base: 900, increment: 10 };
  await sql("update games set status = 'cancelled' where status = 'waiting' and kind = 'matchmaking'");
  const a = await alice.ok("matchmaking", tc);
  assert.equal(a.matched, false);
  const b = await bob.ok("matchmaking", tc);
  assert.deepEqual(b, { id: a.id, matched: true });
  const { game } = await alice.ok(`games/${a.id}`);
  assert.equal(game.status, "active");
  assert.equal(game.rated, true);
  assert.equal((await alice.call("matchmaking", tc)).status, 409);
  await alice.ok(`games/${a.id}/abort`, {});
});

test("challenge can be accepted or rejected", async () => {
  const first = await alice.ok("games", { opponentId: bob.id, base: 180, increment: 2 });
  assert.equal((await eve.call(`games/${first.id}/accept`, {})).status, 403);
  await bob.ok(`games/${first.id}/decline`, {});
  assert.equal((await alice.ok(`games/${first.id}`)).game.status, "cancelled");
  const second = await alice.ok("games", { opponentId: bob.id, base: 180, increment: 2 });
  await bob.ok(`games/${second.id}/accept`, {});
  await bob.ok(`games/${second.id}/resign`, {});
});

test("computer games are replayed server-side before saving", async () => {
  const base = { color: "w", result: "1-0", reason: "resignation", level: "Casual", base: 300, increment: 0 };
  assert.equal((await alice.call("ai-games", { ...base, moves: ["e2e4", "e2e4"] })).status, 422);
  const saved = await alice.ok("ai-games", { ...base, moves: ["f2f3", "e7e5", "g2g4", "d8h4"] });
  const { game } = await alice.ok(`games/${saved.id}`);
  assert.deepEqual([game.result, game.rated], ["0-1", false]);
});

test("leaderboard and login rate limit", async () => {
  const { players } = await alice.ok("leaderboard?category=blitz");
  assert.ok(players.some((p: { id: number }) => p.id === bob.id));
  let status = 0;
  for (let i = 0; i < 11; i++) status = (await eve.call("auth/login", { email: eve.email, password: "bad-password" })).status;
  assert.equal(status, 429);
});

test("administrator dashboard reports real totals", { skip: !process.env.E2E_ADMIN }, async () => {
  const admin = new Player(`ad_${run}`);
  await admin.register();
  const stats = await admin.ok("admin");
  assert.ok(stats.totals.registered >= 4 && stats.totals.completed >= 5);
  assert.ok(stats.modes.length > 0 && Array.isArray(stats.events));
});

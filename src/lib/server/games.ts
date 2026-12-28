import { randomBytes, randomInt } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { blocks, friendships, games, notifications, ratings, users } from "@/db/schema";
import { automaticEnding, claimableDraw, replay, timeoutEnding, tryMove, type Result } from "@/lib/chess/rules";
import { categoryFor, eloDelta, INITIAL_RATING } from "@/lib/chess/elo";
import { ApiError, audit, int, str } from "./http";
import type { User } from "./auth";

export type Game = typeof games.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const newId = () => randomBytes(9).toString("base64url");
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

const turnOf = (game: Game) => (game.moves.length % 2 === 0 ? "w" : "b");
export const colorOf = (game: Game, userId: number) =>
  game.whiteId === userId ? "w" : game.blackId === userId ? "b" : null;

/** Server-side remaining time; the client only displays it. */
export function clocks(game: Game, now = Date.now()) {
  let white = game.whiteMs;
  let black = game.blackMs;
  if (game.status === "active" && game.turnStartedAt) {
    const elapsed = Math.max(0, now - game.turnStartedAt.getTime());
    if (turnOf(game) === "w") white -= elapsed;
    else black -= elapsed;
  }
  return { white: Math.max(0, white), black: Math.max(0, black) };
}

async function lockGame(tx: Tx, id: string) {
  const [game] = await tx.select().from(games).where(eq(games.id, id)).for("update");
  if (!game) throw new ApiError(404, "Game not found");
  return game;
}

async function save(tx: Tx, game: Game, patch: Partial<Game>): Promise<Game> {
  const [row] = await tx
    .update(games)
    .set({ ...patch, version: game.version + 1 })
    .where(eq(games.id, game.id))
    .returning();
  return row;
}

async function notify(tx: Tx | typeof db, userId: number, type: string, text: string, link: string) {
  await tx.insert(notifications).values({ userId, type, text, link });
}

/**
 * The only path that ends a game. Callers hold the row lock and have checked
 * status === "active", so ratings are applied exactly once.
 */
async function finish(tx: Tx, game: Game, result: Result, reason: string, extra: Partial<Game> = {}) {
  const remaining = clocks(game);
  const patch: Partial<Game> = {
    status: "finished",
    result,
    reason,
    finishedAt: new Date(),
    turnStartedAt: null,
    drawOfferBy: null,
    whiteMs: remaining.white,
    blackMs: remaining.black,
    ...extra,
  };
  if (game.rated && game.whiteId && game.blackId) {
    const ids = [game.whiteId, game.blackId];
    await tx
      .insert(ratings)
      .values(ids.map((userId) => ({ userId, category: game.category, rating: INITIAL_RATING })))
      .onConflictDoNothing();
    const rows = await tx
      .select()
      .from(ratings)
      .where(and(inArray(ratings.userId, ids), eq(ratings.category, game.category)))
      .orderBy(asc(ratings.userId))
      .for("update");
    const white = rows.find((r) => r.userId === game.whiteId)!;
    const black = rows.find((r) => r.userId === game.blackId)!;
    const whiteScore = result === "1-0" ? 1 : result === "0-1" ? 0 : 0.5;
    const apply = async (me: typeof white, opp: typeof white, score: 0 | 0.5 | 1) => {
      const delta = eloDelta(me.rating, opp.rating, score, me.games);
      await tx
        .update(ratings)
        .set({
          rating: me.rating + delta,
          games: me.games + 1,
          wins: me.wins + (score === 1 ? 1 : 0),
          losses: me.losses + (score === 0 ? 1 : 0),
          draws: me.draws + (score === 0.5 ? 1 : 0),
        })
        .where(and(eq(ratings.userId, me.userId), eq(ratings.category, game.category)));
      return delta;
    };
    patch.whiteRatingBefore = white.rating;
    patch.blackRatingBefore = black.rating;
    patch.whiteRatingDelta = await apply(white, black, whiteScore);
    patch.blackRatingDelta = await apply(black, white, (1 - whiteScore) as 0 | 0.5 | 1);
  }
  return save(tx, game, patch);
}

/** Applies a flag fall if the side to move is out of time. */
async function settleLocked(tx: Tx, game: Game) {
  if (game.status !== "active") return game;
  const remaining = clocks(game);
  const turn = turnOf(game);
  if ((turn === "w" ? remaining.white : remaining.black) > 0) return game;
  const ending = timeoutEnding(replay(game.moves), turn);
  return finish(tx, game, ending.result, ending.reason);
}

export async function getGame(id: string): Promise<Game> {
  const [game] = await db.select().from(games).where(eq(games.id, id));
  if (!game) throw new ApiError(404, "Game not found");
  if (game.status === "active") {
    const remaining = clocks(game);
    if (remaining.white <= 0 || remaining.black <= 0)
      return db.transaction(async (tx) => settleLocked(tx, await lockGame(tx, id)));
  }
  return game;
}

export async function viewGame(game: Game) {
  const ids = [game.whiteId, game.blackId, game.inviteeId].filter((v): v is number => v !== null);
  const people = ids.length
    ? await db
        .select({ id: users.id, username: users.username, avatar: users.avatar, country: users.country })
        .from(users)
        .where(inArray(users.id, ids))
    : [];
  const rows = ids.length
    ? await db
        .select()
        .from(ratings)
        .where(and(inArray(ratings.userId, ids), eq(ratings.category, game.category)))
    : [];
  const player = (id: number | null, seen: Date | null) => {
    const p = people.find((x) => x.id === id);
    if (!p) return null;
    return {
      ...p,
      rating: rows.find((r) => r.userId === id)?.rating ?? INITIAL_RATING,
      connected: !!seen && Date.now() - seen.getTime() < 12_000,
    };
  };
  return {
    id: game.id,
    kind: game.kind,
    status: game.status,
    code: game.status === "waiting" ? game.code : null,
    rated: game.rated,
    category: game.category,
    base: game.baseSeconds,
    increment: game.incrementSeconds,
    moves: game.moves,
    moveTimes: game.moveTimes,
    clocks: clocks(game),
    running: game.status === "active",
    white: player(game.whiteId, game.whiteSeenAt),
    black: player(game.blackId, game.blackSeenAt),
    creatorId: game.creatorId,
    inviteeId: game.inviteeId,
    drawOfferBy: game.drawOfferBy,
    claimable: game.status === "active" ? claimableDraw(replay(game.moves)) : null,
    result: game.result,
    reason: game.reason,
    whiteDelta: game.whiteRatingDelta,
    blackDelta: game.blackRatingDelta,
    aiLevel: game.aiLevel,
    version: game.version,
  };
}
export type GameView = Awaited<ReturnType<typeof viewGame>>;

export async function isBlocked(a: number, b: number) {
  const [row] = await db
    .select()
    .from(blocks)
    .where(
      or(and(eq(blocks.userId, a), eq(blocks.blockedId, b)), and(eq(blocks.userId, b), eq(blocks.blockedId, a))),
    )
    .limit(1);
  return !!row;
}

export async function activeGameId(userId: number) {
  const [row] = await db
    .select({ id: games.id })
    .from(games)
    .where(and(eq(games.status, "active"), or(eq(games.whiteId, userId), eq(games.blackId, userId))))
    .limit(1);
  if (!row) return null;
  const game = await getGame(row.id);
  return game.status === "active" ? game.id : null;
}

async function assertFree(userId: number) {
  const id = await activeGameId(userId);
  if (id) throw new ApiError(409, "Finish your active game first", { gameId: id });
}

function timeControl(body: Record<string, unknown>) {
  const baseSeconds = int(body.base, "time control", 30, 10800);
  const incrementSeconds = int(body.increment, "increment", 0, 180);
  return {
    baseSeconds,
    incrementSeconds,
    category: categoryFor(baseSeconds, incrementSeconds),
    whiteMs: baseSeconds * 1000,
    blackMs: baseSeconds * 1000,
  };
}

/** At most five rated games per pair per day, to limit rating farming. */
async function ratedAllowed(a: number, b: number) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(games)
    .where(
      and(
        eq(games.rated, true),
        gt(games.startedAt, new Date(Date.now() - 864e5)),
        or(and(eq(games.whiteId, a), eq(games.blackId, b)), and(eq(games.whiteId, b), eq(games.blackId, a))),
      ),
    );
  return row.n < 5;
}

function activation(white: number, black: number) {
  const now = new Date();
  return { status: "active", whiteId: white, blackId: black, startedAt: now, turnStartedAt: now };
}

export async function matchmake(user: User, body: Record<string, unknown>) {
  await assertFree(user.id);
  const tc = timeControl(body);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('matchmaking'))`);
    // One pending search per player.
    await tx
      .update(games)
      .set({ status: "cancelled" })
      .where(and(eq(games.kind, "matchmaking"), eq(games.status, "waiting"), eq(games.creatorId, user.id)));
    const candidates = await tx
      .select({ game: games })
      .from(games)
      .innerJoin(users, eq(users.id, games.creatorId))
      .where(
        and(
          eq(games.kind, "matchmaking"),
          eq(games.status, "waiting"),
          eq(games.baseSeconds, tc.baseSeconds),
          eq(games.incrementSeconds, tc.incrementSeconds),
          ne(games.creatorId, user.id),
          // Only pair with someone whose client is still connected.
          gt(users.lastSeenAt, new Date(Date.now() - 20_000)),
          sql`not exists (select 1 from ${blocks} b where (b.user_id = ${user.id} and b.blocked_id = ${games.creatorId}) or (b.blocked_id = ${user.id} and b.user_id = ${games.creatorId}))`,
          sql`not exists (select 1 from ${games} a where a.status = 'active' and (a.white_id = ${games.creatorId} or a.black_id = ${games.creatorId}))`,
        ),
      )
      .orderBy(asc(games.createdAt))
      .limit(1)
      .for("update", { of: games });
    const match = candidates[0]?.game;
    if (match) {
      const mine = randomInt(2) === 0;
      const [white, black] = mine ? [user.id, match.creatorId!] : [match.creatorId!, user.id];
      await save(tx, match, { ...activation(white, black), rated: await ratedAllowed(white, black) });
      await notify(tx, match.creatorId!, "match", `Match found against ${user.username}`, `game/${match.id}`);
      return { id: match.id, matched: true };
    }
    const id = newId();
    await tx
      .insert(games)
      .values({ id, kind: "matchmaking", status: "waiting", creatorId: user.id, rated: true, ...tc });
    return { id, matched: false };
  });
}

export async function createGame(user: User, body: Record<string, unknown>) {
  await assertFree(user.id);
  const tc = timeControl(body);
  const color = ["white", "black"].includes(body.color as string) ? (body.color as string) : "random";
  const id = newId();
  const base = {
    id,
    status: "waiting",
    creatorId: user.id,
    preferredColor: color,
    rated: body.rated === true,
    ...tc,
  };
  if (body.opponentId !== undefined) {
    const opponentId = int(body.opponentId, "opponent", 1, 2 ** 31 - 1);
    if (opponentId === user.id || (await isBlocked(user.id, opponentId)))
      throw new ApiError(403, "You cannot challenge this player");
    const [friend] = await db
      .select()
      .from(friendships)
      .where(
        and(
          eq(friendships.status, "accepted"),
          or(
            and(eq(friendships.userId, user.id), eq(friendships.friendId, opponentId)),
            and(eq(friendships.userId, opponentId), eq(friendships.friendId, user.id)),
          ),
        ),
      );
    const [played] = await db
      .select({ id: games.id })
      .from(games)
      .where(
        or(
          and(eq(games.whiteId, user.id), eq(games.blackId, opponentId)),
          and(eq(games.blackId, user.id), eq(games.whiteId, opponentId)),
        ),
      )
      .limit(1);
    if (!friend && !played) throw new ApiError(403, "Challenges are limited to friends and past opponents");
    await db.insert(games).values({ ...base, kind: "challenge", inviteeId: opponentId });
    await notify(db, opponentId, "challenge", `${user.username} challenged you`, `game/${id}`);
    return { id };
  }
  const code = newCode();
  await db.insert(games).values({ ...base, kind: "private", code });
  return { id, code };
}

export async function joinGame(user: User, id: string) {
  await assertFree(user.id);
  return db.transaction(async (tx) => {
    const game = await lockGame(tx, id);
    if (game.status !== "waiting") throw new ApiError(409, "This game is no longer open");
    if (game.kind === "matchmaking") throw new ApiError(403, "Use matchmaking to join");
    if (game.creatorId === user.id) throw new ApiError(400, "You cannot join your own game");
    if (game.kind === "challenge" && game.inviteeId !== user.id)
      throw new ApiError(403, "This challenge was sent to someone else");
    if (await isBlocked(user.id, game.creatorId!)) throw new ApiError(403, "You cannot join this game");
    const creatorWhite =
      game.preferredColor === "white" || (game.preferredColor === "random" && randomInt(2) === 0);
    const [white, black] = creatorWhite ? [game.creatorId!, user.id] : [user.id, game.creatorId!];
    await save(tx, game, { ...activation(white, black), rated: game.rated && (await ratedAllowed(white, black)) });
    await notify(tx, game.creatorId!, "match", `${user.username} joined your game`, `game/${id}`);
    return { id };
  });
}

export async function joinByCode(user: User, body: Record<string, unknown>) {
  const code = str(body.code, "Room code", 6, 6).toUpperCase();
  const [game] = await db.select().from(games).where(eq(games.code, code));
  if (!game) throw new ApiError(404, "No room with that code");
  if (game.status !== "waiting") return { id: game.id, spectate: true };
  return joinGame(user, game.id);
}

export async function gameAction(user: User, id: string, action: string, body: Record<string, unknown>) {
  if (action === "join" || action === "accept") return joinGame(user, id);
  const outcome = await db.transaction(async (tx) => {
    let game = await lockGame(tx, id);
    if (action === "cancel" || action === "decline") {
      if (game.status !== "waiting") throw new ApiError(409, "The game has already started");
      const allowed = action === "cancel" ? game.creatorId === user.id : game.inviteeId === user.id;
      if (!allowed) throw new ApiError(403, "Not allowed");
      await save(tx, game, { status: "cancelled" });
      if (action === "decline")
        await notify(tx, game.creatorId!, "challenge", `${user.username} declined your challenge`, "play");
      return {};
    }
    const color = colorOf(game, user.id);
    if (!color) throw new ApiError(403, "You are not a player in this game");
    game = await settleLocked(tx, game);
    if (game.status !== "active") return { error: "The game is over" };
    const loses: Result = color === "w" ? "0-1" : "1-0";

    switch (action) {
      case "move": {
        const ply = int(body.ply, "ply", 0, 2000);
        // A repeated or stale request carries an old ply and is ignored.
        if (ply !== game.moves.length) throw new ApiError(409, "Position is out of date");
        if (turnOf(game) !== color) throw new ApiError(409, "It is not your turn");
        const chess = replay(game.moves);
        const uci = str(body.uci, "move", 4, 5);
        if (!tryMove(chess, uci)) {
          await audit("illegal_move", user.id, id);
          return { error: "Illegal move" };
        }
        const now = Date.now();
        const spent = Math.max(0, now - game.turnStartedAt!.getTime());
        const left = (color === "w" ? game.whiteMs : game.blackMs) - spent + game.incrementSeconds * 1000;
        const patch: Partial<Game> = {
          moves: [...game.moves, uci],
          moveTimes: [...game.moveTimes, spent],
          turnStartedAt: new Date(now),
          drawOfferBy: game.drawOfferBy === user.id ? user.id : null,
          ...(color === "w" ? { whiteMs: left } : { blackMs: left }),
        };
        const ending = automaticEnding(chess);
        // The moving side's clock is final, so finish() must not charge the next side.
        if (ending) await finish(tx, { ...game, ...patch, turnStartedAt: null }, ending.result, ending.reason, patch.moves ? { moves: patch.moves, moveTimes: patch.moveTimes } : {});
        else await save(tx, game, patch);
        return {};
      }
      case "resign":
        await finish(tx, game, loses, "resignation");
        return {};
      case "abort":
        if (game.moves.length >= 2) throw new ApiError(409, "Too late to abort; resign instead");
        await save(tx, game, { status: "cancelled", turnStartedAt: null, reason: "aborted" });
        return {};
      case "draw-offer":
        if (game.drawOfferBy === user.id) throw new ApiError(409, "Draw already offered");
        if (game.drawOfferBy) await finish(tx, game, "1/2-1/2", "agreement");
        else await save(tx, game, { drawOfferBy: user.id });
        return {};
      case "draw-accept":
        if (!game.drawOfferBy || game.drawOfferBy === user.id) throw new ApiError(409, "No draw offer to accept");
        await finish(tx, game, "1/2-1/2", "agreement");
        return {};
      case "draw-decline":
        await save(tx, game, { drawOfferBy: null });
        return {};
      case "claim-draw": {
        const claim = claimableDraw(replay(game.moves));
        if (!claim) throw new ApiError(409, "No draw can be claimed here");
        await finish(tx, game, "1/2-1/2", claim);
        return {};
      }
      default:
        throw new ApiError(404, "Unknown action");
    }
  });
  if ("error" in outcome) throw new ApiError(422, outcome.error!);
  return { ok: true };
}

export async function history(userId: number) {
  const rows = await db
    .select()
    .from(games)
    .where(and(eq(games.status, "finished"), or(eq(games.whiteId, userId), eq(games.blackId, userId))))
    .orderBy(desc(games.finishedAt))
    .limit(50);
  return Promise.all(rows.map(async (g) => ({ ...(await viewGame(g)), finishedAt: g.finishedAt })));
}

export async function liveGames() {
  const rows = await db
    .select()
    .from(games)
    .where(and(eq(games.status, "active"), gt(games.startedAt, new Date(Date.now() - 6 * 36e5))))
    .orderBy(desc(games.startedAt))
    .limit(20);
  const views = await Promise.all(rows.map(async (g) => viewGame(await getGame(g.id))));
  return views.filter((v) => v.status === "active");
}

/** AI games are unrated and replayed server-side before being stored. */
export async function saveAiGame(user: User, body: Record<string, unknown>) {
  const moves = body.moves;
  if (!Array.isArray(moves) || moves.length < 2 || moves.length > 800 || moves.some((m) => typeof m !== "string"))
    throw new ApiError(400, "Invalid move list");
  let chess;
  try {
    chess = replay(moves as string[]);
  } catch {
    throw new ApiError(422, "Move list contains an illegal move");
  }
  const color = body.color === "b" ? "b" : "w";
  const forced = automaticEnding(chess);
  const claimed = str(body.result, "result", 3, 7);
  if (!["1-0", "0-1", "1/2-1/2"].includes(claimed)) throw new ApiError(400, "Invalid result");
  const id = newId();
  await db.insert(games).values({
    id,
    kind: "ai",
    status: "finished",
    creatorId: user.id,
    whiteId: color === "w" ? user.id : null,
    blackId: color === "b" ? user.id : null,
    rated: false,
    category: "classical",
    baseSeconds: int(body.base, "time", 0, 10800),
    incrementSeconds: int(body.increment, "increment", 0, 180),
    moves: moves as string[],
    whiteMs: 0,
    blackMs: 0,
    result: forced?.result ?? claimed,
    reason: forced?.reason ?? str(body.reason, "reason", 2, 60),
    aiLevel: str(body.level, "level", 3, 30),
    finishedAt: new Date(),
  });
  return { id };
}

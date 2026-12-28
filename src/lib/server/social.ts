import { and, asc, desc, eq, gt, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLog,
  blocks,
  friendships,
  games,
  messages,
  notifications,
  ratings,
  reports,
  users,
} from "@/db/schema";
import { CATEGORIES, INITIAL_RATING, type Category } from "@/lib/chess/elo";
import { ApiError, audit, int, rateLimit, str } from "./http";
import type { User } from "./auth";
import { isBlocked } from "./games";

export const isOnline = (seen: Date) => Date.now() - seen.getTime() < 45_000;

const publicFields = {
  id: users.id,
  username: users.username,
  avatar: users.avatar,
  country: users.country,
  lastSeenAt: users.lastSeenAt,
};
const present = <T extends { lastSeenAt: Date }>({ lastSeenAt, ...u }: T) => ({ ...u, online: isOnline(lastSeenAt) });

const pair = (a: number, b: number) =>
  or(
    and(eq(friendships.userId, a), eq(friendships.friendId, b)),
    and(eq(friendships.userId, b), eq(friendships.friendId, a)),
  );

export async function searchUsers(me: User, q: string) {
  const term = q.trim().replace(/[^A-Za-z0-9_]/g, "").slice(0, 20);
  if (term.length < 2) return [];
  const rows = await db
    .select(publicFields)
    .from(users)
    .where(and(ilike(users.username, `%${term.replace(/_/g, "\\_")}%`), ne(users.id, me.id)))
    .limit(15);
  return rows.map(present);
}

export async function friendData(me: User) {
  const links = await db
    .select()
    .from(friendships)
    .where(or(eq(friendships.userId, me.id), eq(friendships.friendId, me.id)));
  const blocked = await db.select().from(blocks).where(eq(blocks.userId, me.id));
  const ids = [...links.map((l) => (l.userId === me.id ? l.friendId : l.userId)), ...blocked.map((b) => b.blockedId)];
  const people = ids.length ? await db.select(publicFields).from(users).where(inArray(users.id, ids)) : [];
  const activity = ids.length
    ? await db
        .select()
        .from(games)
        .where(and(eq(games.status, "finished"), or(inArray(games.whiteId, ids), inArray(games.blackId, ids))))
        .orderBy(desc(games.finishedAt))
        .limit(100)
    : [];
  const playing = ids.length
    ? await db
        .select()
        .from(games)
        .where(and(eq(games.status, "active"), or(inArray(games.whiteId, ids), inArray(games.blackId, ids))))
    : [];
  const unread = await db
    .select({ from: messages.senderId, n: sql<number>`count(*)::int` })
    .from(messages)
    .where(and(eq(messages.recipientId, me.id), isNull(messages.readAt)))
    .groupBy(messages.senderId);
  const describe = (id: number) => {
    const p = people.find((x) => x.id === id)!;
    const live = playing.find((g) => g.whiteId === id || g.blackId === id);
    const last = activity.find((g) => g.whiteId === id || g.blackId === id);
    let note = "No games yet";
    if (live) note = "Playing now";
    else if (last) {
      const won = last.result === (last.whiteId === id ? "1-0" : "0-1");
      note = last.result === "1/2-1/2" ? "Last game: draw" : `Last game: ${won ? "won" : "lost"}`;
    }
    return { ...present(p), activity: note, gameId: live?.id ?? null, unread: unread.find((u) => u.from === id)?.n ?? 0 };
  };
  const other = (l: (typeof links)[number]) => (l.userId === me.id ? l.friendId : l.userId);
  return {
    friends: links.filter((l) => l.status === "accepted").map((l) => describe(other(l))),
    incoming: links.filter((l) => l.status === "pending" && l.friendId === me.id).map((l) => describe(l.userId)),
    outgoing: links.filter((l) => l.status === "pending" && l.userId === me.id).map((l) => describe(l.friendId)),
    blocked: blocked.map((b) => describe(b.blockedId)),
  };
}

export async function friendAction(me: User, body: Record<string, unknown>) {
  const target = int(body.userId, "user", 1, 2 ** 31 - 1);
  const action = str(body.action, "action", 3, 20);
  if (target === me.id) throw new ApiError(400, "That is you");
  const [other] = await db.select({ id: users.id }).from(users).where(eq(users.id, target));
  if (!other) throw new ApiError(404, "User not found");

  if (action === "request") {
    await rateLimit(`friend:${me.id}`, 30, 3600);
    if (await isBlocked(me.id, target)) throw new ApiError(403, "You cannot send a request to this player");
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${Math.min(me.id, target)}, ${Math.max(me.id, target)})`);
      const [existing] = await tx.select().from(friendships).where(pair(me.id, target));
      if (existing) throw new ApiError(409, "A friendship or request already exists");
      await tx.insert(friendships).values({ userId: me.id, friendId: target, status: "pending" });
      await tx
        .insert(notifications)
        .values({ userId: target, type: "friend", text: `${me.username} sent you a friend request`, link: "friends" });
    });
  } else if (action === "accept") {
    const rows = await db
      .update(friendships)
      .set({ status: "accepted" })
      .where(and(eq(friendships.userId, target), eq(friendships.friendId, me.id), eq(friendships.status, "pending")))
      .returning();
    if (!rows.length) throw new ApiError(404, "No pending request");
    await db
      .insert(notifications)
      .values({ userId: target, type: "friend", text: `${me.username} accepted your friend request`, link: "friends" });
  } else if (action === "reject") {
    await db
      .delete(friendships)
      .where(and(eq(friendships.userId, target), eq(friendships.friendId, me.id), eq(friendships.status, "pending")));
  } else if (action === "cancel" || action === "remove") {
    await db.delete(friendships).where(pair(me.id, target));
  } else if (action === "block") {
    await db.delete(friendships).where(pair(me.id, target));
    await db.insert(blocks).values({ userId: me.id, blockedId: target }).onConflictDoNothing();
    await audit("block", me.id, String(target));
  } else if (action === "unblock") {
    await db.delete(blocks).where(and(eq(blocks.userId, me.id), eq(blocks.blockedId, target)));
  } else if (action === "report") {
    await rateLimit(`report:${me.id}`, 10, 3600);
    await db
      .insert(reports)
      .values({ reporterId: me.id, targetId: target, reason: str(body.reason, "Reason", 3, 300) });
  } else throw new ApiError(400, "Unknown action");
  return { ok: true };
}

/** Private chat is limited to friends; opening a thread marks it read. */
export async function thread(me: User, withId: number) {
  await db
    .update(messages)
    .set({ readAt: new Date(), deliveredAt: sql`coalesce(${messages.deliveredAt}, now())` })
    .where(and(eq(messages.recipientId, me.id), eq(messages.senderId, withId), isNull(messages.readAt)));
  const rows = await db
    .select()
    .from(messages)
    .where(
      and(
        isNull(messages.gameId),
        or(
          and(eq(messages.senderId, me.id), eq(messages.recipientId, withId)),
          and(eq(messages.senderId, withId), eq(messages.recipientId, me.id)),
        ),
      ),
    )
    .orderBy(desc(messages.id))
    .limit(100);
  return rows.reverse();
}

export async function sendMessage(me: User, body: Record<string, unknown>) {
  await rateLimit(`msg:${me.id}`, 30, 30);
  const text = str(body.body, "Message", 1, 500);
  if (body.gameId !== undefined) {
    const gameId = str(body.gameId, "game", 6, 30);
    const [game] = await db.select().from(games).where(eq(games.id, gameId));
    if (!game || (game.whiteId !== me.id && game.blackId !== me.id))
      throw new ApiError(403, "Only players can chat in this game");
    const opponent = game.whiteId === me.id ? game.blackId : game.whiteId;
    if (opponent && (await isBlocked(me.id, opponent))) throw new ApiError(403, "Chat is unavailable");
    await db.insert(messages).values({ senderId: me.id, gameId, body: text });
    return { ok: true };
  }
  const to = int(body.to, "recipient", 1, 2 ** 31 - 1);
  const [friend] = await db
    .select()
    .from(friendships)
    .where(and(pair(me.id, to), eq(friendships.status, "accepted")));
  if (!friend || (await isBlocked(me.id, to))) throw new ApiError(403, "You can only message friends");
  await db.insert(messages).values({ senderId: me.id, recipientId: to, body: text });
  return { ok: true };
}

export async function gameChat(me: User, gameId: string) {
  const rows = await db
    .select({ id: messages.id, senderId: messages.senderId, body: messages.body, createdAt: messages.createdAt, name: users.username })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.senderId))
    .where(
      and(
        eq(messages.gameId, gameId),
        sql`not exists (select 1 from ${blocks} b where b.user_id = ${me.id} and b.blocked_id = ${messages.senderId})`,
      ),
    )
    .orderBy(asc(messages.id))
    .limit(200);
  return rows;
}

export async function ratingsFor(userId: number) {
  const rows = await db.select().from(ratings).where(eq(ratings.userId, userId));
  return CATEGORIES.map(
    (category) =>
      rows.find((r) => r.category === category) ?? {
        userId,
        category,
        rating: INITIAL_RATING,
        games: 0,
        wins: 0,
        losses: 0,
        draws: 0,
      },
  );
}

export async function profile(username: string) {
  const [user] = await db.select().from(users).where(eq(users.usernameLower, username.toLowerCase()));
  if (!user) throw new ApiError(404, "Player not found");
  return {
    id: user.id,
    username: user.username,
    avatar: user.avatar,
    background: user.background,
    bio: user.bio,
    country: user.country,
    online: isOnline(user.lastSeenAt),
    createdAt: user.createdAt,
    ratings: await ratingsFor(user.id),
  };
}

export const AVATARS = ["♔", "♕", "♖", "♗", "♘", "♙", "♚", "♛", "♜", "♝", "♞", "♟"];
export const BACKGROUNDS = ["walnut", "marble", "midnight", "sunset", "emerald"];

export async function updateProfile(me: User, body: Record<string, unknown>) {
  const avatar = AVATARS.includes(body.avatar as string) ? (body.avatar as string) : me.avatar;
  const background = BACKGROUNDS.includes(body.background as string) ? (body.background as string) : me.background;
  const bio = typeof body.bio === "string" ? body.bio.trim().slice(0, 280) : me.bio;
  const country = typeof body.country === "string" && /^([A-Z]{2})?$/.test(body.country) ? body.country : me.country;
  await db.update(users).set({ avatar, background, bio, country }).where(eq(users.id, me.id));
  return { ok: true };
}

export async function leaderboard(category: string) {
  const cat: Category = CATEGORIES.includes(category as Category) ? (category as Category) : "blitz";
  const rows = await db
    .select({ rating: ratings.rating, games: ratings.games, wins: ratings.wins, losses: ratings.losses, draws: ratings.draws, ...publicFields })
    .from(ratings)
    .innerJoin(users, eq(users.id, ratings.userId))
    .where(and(eq(ratings.category, cat), gt(ratings.games, 0)))
    .orderBy(desc(ratings.rating))
    .limit(100);
  return rows.map(present);
}

export async function listNotifications(me: User) {
  return db.select().from(notifications).where(eq(notifications.userId, me.id)).orderBy(desc(notifications.id)).limit(50);
}

export async function adminStats() {
  const one = async (query: ReturnType<typeof sql>) => (await db.execute(query)).rows as Record<string, unknown>[];
  const [totals] = await one(sql`select
    (select count(*)::int from users) as registered,
    (select count(*)::int from users where last_seen_at > now() - interval '24 hours') as "activeDay",
    (select count(*)::int from users where last_seen_at > now() - interval '45 seconds') as "onlineNow",
    (select count(*)::int from games where status = 'finished') as completed,
    (select count(*)::int from games where status = 'active') as "activeGames",
    (select coalesce(round(avg(extract(epoch from finished_at - started_at))), 0)::int from games where status = 'finished' and started_at is not null) as "avgDurationSeconds",
    (select coalesce(round(avg(t.value::int)), 0)::int from games, jsonb_array_elements_text(move_times) t) as "avgMoveMs"`);
  const modes = await one(sql`select kind, category, count(*)::int as n from games where status = 'finished' group by kind, category order by n desc limit 10`);
  const events = await db
    .select()
    .from(auditLog)
    .where(inArray(auditLog.action, ["server_error", "suspicious", "illegal_move", "login_failed"]))
    .orderBy(desc(auditLog.id))
    .limit(50);
  const userReports = await db.select().from(reports).orderBy(desc(reports.id)).limit(50);
  return { totals, modes, events, reports: userReports };
}

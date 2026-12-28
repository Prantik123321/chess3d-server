import { and, eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { notifications, users } from "@/db/schema";
import { currentUser, isAdmin, login, logout, recover, register, type User } from "@/lib/server/auth";
import * as G from "@/lib/server/games";
import * as S from "@/lib/server/social";
import { ApiError, assertSameOrigin, handleError, json, rateLimit, readBody } from "@/lib/server/http";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ path: string[] }> };

async function me(req: Request): Promise<User> {
  const user = await currentUser(req);
  if (!user) throw new ApiError(401, "Please sign in");
  await db
    .update(users)
    .set({ lastSeenAt: new Date() })
    .where(and(eq(users.id, user.id), lt(users.lastSeenAt, new Date(Date.now() - 10_000))));
  await rateLimit(`api:${user.id}`, 400, 60);
  return user;
}

async function get(req: Request, path: string[]): Promise<unknown> {
  const url = new URL(req.url);
  const [a, b] = path;
  if (a === "me") {
    const user = await currentUser(req);
    if (!user) return { user: null };
    await me(req);
    const { id, username, email, avatar, background, bio, country } = user;
    return {
      user: { id, username, email, avatar, background, bio, country, admin: isAdmin(user) },
      ratings: await S.ratingsFor(user.id),
      activeGameId: await G.activeGameId(user.id),
    };
  }
  if (a === "leaderboard") return { players: await S.leaderboard(url.searchParams.get("category") ?? "blitz") };
  const user = await me(req);
  if (a === "friends") return S.friendData(user);
  if (a === "users" && b) {
    const profile = await S.profile(b);
    return { profile, games: await G.history(profile.id) };
  }
  if (a === "search") return { users: await S.searchUsers(user, url.searchParams.get("q") ?? "") };
  if (a === "messages" && b) return { messages: await S.thread(user, Number(b) || 0) };
  if (a === "games" && b === "live") return { games: await G.liveGames() };
  if (a === "games" && b === "history") return { games: await G.history(user.id) };
  if (a === "games" && b) return { game: await G.viewGame(await G.getGame(b)) };
  if (a === "notifications") return { notifications: await S.listNotifications(user) };
  if (a === "admin") {
    if (!isAdmin(user)) throw new ApiError(403, "Administrator access only");
    return S.adminStats();
  }
  throw new ApiError(404, "Not found");
}

async function post(req: Request, path: string[]): Promise<unknown> {
  assertSameOrigin(req);
  const body = await readBody(req);
  const [a, b, c] = path;
  if (a === "auth") {
    if (b === "register") return register(req, body);
    if (b === "login") return login(req, body);
    if (b === "recover") return recover(req, body);
    if (b === "logout") return logout(req);
  }
  const user = await me(req);
  if (a === "me") return S.updateProfile(user, body);
  if (a === "friends") return S.friendAction(user, body);
  if (a === "messages") return S.sendMessage(user, body);
  if (a === "matchmaking") return G.matchmake(user, body);
  if (a === "ai-games") {
    await rateLimit(`ai:${user.id}`, 30, 3600);
    return G.saveAiGame(user, body);
  }
  if (a === "games") {
    if (!b) return G.createGame(user, body);
    if (b === "join") return G.joinByCode(user, body);
    if (c) return G.gameAction(user, b, c, body);
  }
  if (a === "notifications") {
    await db
      .update(notifications)
      .set({ read: true })
      .where(and(eq(notifications.userId, user.id), eq(notifications.read, false)));
    return { ok: true };
  }
  throw new ApiError(404, "Not found");
}

async function run(req: Request, ctx: Ctx, handler: typeof get) {
  const { path } = await ctx.params;
  try {
    const result = await handler(req, path);
    return result instanceof Response ? result : json(result);
  } catch (error) {
    return handleError(error, `${req.method} /${path[0]}`);
  }
}

export const GET = (req: Request, ctx: Ctx) => run(req, ctx, get);
export const POST = (req: Request, ctx: Ctx) => run(req, ctx, post);

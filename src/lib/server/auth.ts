import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type BinaryLike } from "node:crypto";
import { and, eq, gt, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { sessions, users } from "@/db/schema";
import { ApiError, audit, clientIp, json, rateLimit, str } from "./http";

const COOKIE = "gh_session";
const SESSION_DAYS = 30;

const scrypt = (password: BinaryLike, salt: BinaryLike) =>
  new Promise<Buffer>((resolve, reject) =>
    scryptCb(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))),
  );

export async function hashSecret(secret: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(secret, salt)).toString("hex")}`;
}

export async function verifySecret(secret: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const actual = await scrypt(secret, Buffer.from(salt, "hex"));
  return timingSafeEqual(actual, Buffer.from(hash, "hex"));
}

const sha = (v: string) => createHash("sha256").update(v).digest("hex");

export type User = typeof users.$inferSelect;

function cookie(req: Request, value: string, maxAge: number) {
  const https =
    req.headers.get("x-forwarded-proto")?.startsWith("https") || new URL(req.url).protocol === "https:";
  // SameSite=None keeps sign-in working inside an HTTPS preview iframe; CSRF is
  // covered by the Origin and Content-Type checks in assertSameOrigin.
  const flags = https ? "; Secure; SameSite=None; Partitioned" : "; SameSite=Lax";
  return `${COOKIE}=${value}; Path=/; HttpOnly; Max-Age=${maxAge}${flags}`;
}

function sessionToken(req: Request) {
  return req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`))?.[1];
}

export async function currentUser(req: Request): Promise<User | null> {
  const token = sessionToken(req);
  if (!token) return null;
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha(token)), gt(sessions.expiresAt, new Date())));
  return row?.user ?? null;
}

/** Keyed on account id: emails are unverified, so they cannot be trusted to grant access. */
export const isAdmin = (user: User) =>
  (process.env.ADMIN_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .includes(String(user.id));

async function startSession(req: Request, userId: number, extra: Record<string, unknown> = {}) {
  const token = randomBytes(32).toString("hex");
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await db.insert(sessions).values({
    tokenHash: sha(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_DAYS * 864e5),
  });
  return json({ ok: true, ...extra }, 200, { "Set-Cookie": cookie(req, token, SESSION_DAYS * 86400) });
}

const newRecoveryCode = () => randomBytes(10).toString("hex").toUpperCase().match(/.{4}/g)!.join("-");

function checkPassword(value: unknown) {
  if (typeof value !== "string" || value.length < 8 || value.length > 128)
    throw new ApiError(400, "Password must be 8-128 characters");
  return value;
}

export async function register(req: Request, body: Record<string, unknown>) {
  await rateLimit(`register:${clientIp(req)}`, 20, 3600);
  const email = str(body.email, "Email", 3, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Enter a valid email address");
  const username = str(body.username, "Username", 3, 20);
  if (!/^[A-Za-z0-9_]+$/.test(username))
    throw new ApiError(400, "Username may use letters, numbers and underscore only");
  const password = checkPassword(body.password);
  const [existing] = await db
    .select({ email: users.email })
    .from(users)
    .where(or(eq(users.email, email), eq(users.usernameLower, username.toLowerCase())));
  if (existing) throw new ApiError(409, "That email or username is already registered");
  const recoveryCode = newRecoveryCode();
  const [user] = await db
    .insert(users)
    .values({
      email,
      username,
      usernameLower: username.toLowerCase(),
      passwordHash: await hashSecret(password),
      recoveryHash: await hashSecret(recoveryCode),
    })
    .returning({ id: users.id });
  await audit("register", user.id);
  return startSession(req, user.id, { recoveryCode });
}

export async function login(req: Request, body: Record<string, unknown>) {
  const email = str(body.email, "Email", 3, 200).toLowerCase();
  const password = checkPassword(body.password);
  await rateLimit(`login:${clientIp(req)}`, 40, 900);
  await rateLimit(`login:${email}`, 10, 900);
  const [user] = await db.select().from(users).where(eq(users.email, email));
  // Hash even when the account is unknown, to avoid leaking which emails exist.
  const ok = user ? await verifySecret(password, user.passwordHash) : (await hashSecret(password), false);
  if (!ok) {
    await audit("login_failed", user?.id ?? null);
    throw new ApiError(401, "Incorrect email or password");
  }
  await audit("login", user.id);
  return startSession(req, user.id);
}

/** Password reset with the one-time recovery code; rotates the code and revokes sessions. */
export async function recover(req: Request, body: Record<string, unknown>) {
  const email = str(body.email, "Email", 3, 200).toLowerCase();
  await rateLimit(`recover:${clientIp(req)}`, 10, 3600);
  await rateLimit(`recover:${email}`, 5, 3600);
  const code = str(body.recoveryCode, "Recovery code", 10, 40).toUpperCase();
  const password = checkPassword(body.password);
  const [user] = await db.select().from(users).where(eq(users.email, email));
  const ok = user ? await verifySecret(code, user.recoveryHash) : (await hashSecret(code), false);
  if (!ok) throw new ApiError(401, "Email or recovery code is incorrect");
  const recoveryCode = newRecoveryCode();
  await db
    .update(users)
    .set({ passwordHash: await hashSecret(password), recoveryHash: await hashSecret(recoveryCode) })
    .where(eq(users.id, user.id));
  await db.delete(sessions).where(eq(sessions.userId, user.id));
  await audit("password_reset", user.id);
  return startSession(req, user.id, { recoveryCode });
}

export async function logout(req: Request) {
  const token = sessionToken(req);
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, sha(token)));
  return json({ ok: true }, 200, { "Set-Cookie": cookie(req, "", 0) });
}

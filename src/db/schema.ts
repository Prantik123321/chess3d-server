import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const userRef = (name: string) => integer(name).references(() => users.id, { onDelete: "cascade" });

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    username: text("username").notNull(),
    usernameLower: text("username_lower").notNull(),
    passwordHash: text("password_hash").notNull(),
    recoveryHash: text("recovery_hash").notNull(),
    avatar: text("avatar").notNull().default("♞"),
    background: text("background").notNull().default("walnut"),
    bio: text("bio").notNull().default(""),
    country: text("country").notNull().default(""),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_idx").on(t.email), uniqueIndex("users_name_idx").on(t.usernameLower)],
);

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: userRef("user_id").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: ts("reset_at").notNull(),
});

export const ratings = pgTable(
  "ratings",
  {
    userId: userRef("user_id").notNull(),
    category: text("category").notNull(),
    rating: integer("rating").notNull().default(1200),
    games: integer("games").notNull().default(0),
    wins: integer("wins").notNull().default(0),
    losses: integer("losses").notNull().default(0),
    draws: integer("draws").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.category] }), index("ratings_board_idx").on(t.category, t.rating)],
);

export const games = pgTable(
  "games",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(), // matchmaking | private | challenge | ai
    status: text("status").notNull(), // waiting | active | finished | cancelled
    whiteId: userRef("white_id"),
    blackId: userRef("black_id"),
    creatorId: userRef("creator_id"),
    inviteeId: userRef("invitee_id"),
    preferredColor: text("preferred_color").notNull().default("random"),
    code: text("code"),
    rated: boolean("rated").notNull().default(false),
    category: text("category").notNull(),
    baseSeconds: integer("base_seconds").notNull(),
    incrementSeconds: integer("increment_seconds").notNull(),
    moves: jsonb("moves").$type<string[]>().notNull().default([]),
    moveTimes: jsonb("move_times").$type<number[]>().notNull().default([]),
    whiteMs: bigint("white_ms", { mode: "number" }).notNull(),
    blackMs: bigint("black_ms", { mode: "number" }).notNull(),
    turnStartedAt: ts("turn_started_at"),
    drawOfferBy: integer("draw_offer_by"),
    result: text("result"),
    reason: text("reason"),
    whiteRatingBefore: integer("white_rating_before"),
    blackRatingBefore: integer("black_rating_before"),
    whiteRatingDelta: integer("white_rating_delta"),
    blackRatingDelta: integer("black_rating_delta"),
    aiLevel: text("ai_level"),
    whiteSeenAt: ts("white_seen_at"),
    blackSeenAt: ts("black_seen_at"),
    version: integer("version").notNull().default(1),
    createdAt: ts("created_at").notNull().defaultNow(),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    index("games_white_idx").on(t.whiteId, t.status),
    index("games_black_idx").on(t.blackId, t.status),
    index("games_status_idx").on(t.status, t.kind),
    uniqueIndex("games_code_idx").on(t.code),
  ],
);

/** status: pending (userId asked friendId) | accepted. One row per pair. */
export const friendships = pgTable(
  "friendships",
  {
    userId: userRef("user_id").notNull(),
    friendId: userRef("friend_id").notNull(),
    status: text("status").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.friendId] }), index("friendships_friend_idx").on(t.friendId)],
);

export const blocks = pgTable(
  "blocks",
  { userId: userRef("user_id").notNull(), blockedId: userRef("blocked_id").notNull() },
  (t) => [primaryKey({ columns: [t.userId, t.blockedId] })],
);

export const messages = pgTable(
  "messages",
  {
    id: serial("id").primaryKey(),
    senderId: userRef("sender_id").notNull(),
    recipientId: userRef("recipient_id"),
    gameId: text("game_id").references(() => games.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    deliveredAt: ts("delivered_at"),
    readAt: ts("read_at"),
  },
  (t) => [index("messages_pair_idx").on(t.recipientId, t.senderId), index("messages_game_idx").on(t.gameId)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: userRef("user_id").notNull(),
    type: text("type").notNull(),
    text: text("text").notNull(),
    link: text("link").notNull().default(""),
    read: boolean("read").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.read)],
);

export const reports = pgTable("reports", {
  id: serial("id").primaryKey(),
  reporterId: userRef("reporter_id").notNull(),
  targetId: userRef("target_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Security audit trail and server errors. Never store secrets or message bodies here. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id"),
    action: text("action").notNull(),
    detail: text("detail").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_action_idx").on(t.action, t.createdAt)],
);

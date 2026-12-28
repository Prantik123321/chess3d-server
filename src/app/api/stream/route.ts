import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { games, messages, notifications, users } from "@/db/schema";
import { currentUser } from "@/lib/server/auth";
import { activeGameId, getGame, viewGame } from "@/lib/server/games";
import { gameChat } from "@/lib/server/social";
import { handleError, json, rateLimit } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Server-Sent Events. All state lives in Postgres, so any serverless instance can
 * serve any client. The stream closes before the function limit; EventSource reconnects.
 */
export async function GET(req: Request) {
  const user = await currentUser(req);
  if (!user) return json({ error: "Please sign in" }, 401);
  try {
    await rateLimit(`stream:${user.id}`, 90, 60);
  } catch (error) {
    return handleError(error, "GET /stream");
  }
  const gameId = new URL(req.url).searchParams.get("game");
  const encoder = new TextEncoder();
  let closed = false;
  req.signal.addEventListener("abort", () => (closed = true));

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) =>
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      const started = Date.now();
      let lastUser = "";
      let lastGame = "";
      let lastChat = -1;
      let tick = 0;
      try {
        controller.enqueue(encoder.encode("retry: 1000\n\n"));
        while (!closed && Date.now() - started < 280_000) {
          if (tick % 8 === 0) await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, user.id));

          if (tick % 3 === 0) {
            await db
              .update(messages)
              .set({ deliveredAt: new Date() })
              .where(and(eq(messages.recipientId, user.id), isNull(messages.deliveredAt)));
            const [counts] = (
              await db.execute(sql`select
                (select count(*)::int from ${notifications} where user_id = ${user.id} and not read) as notifications,
                (select coalesce(max(id), 0) from ${notifications} where user_id = ${user.id}) as "lastNotification",
                (select count(*)::int from ${messages} where recipient_id = ${user.id} and read_at is null) as messages,
                (select coalesce(max(id), 0) from ${messages} where recipient_id = ${user.id} or sender_id = ${user.id}) as "lastMessage",
                (select count(*)::int from ${messages} where sender_id = ${user.id} and read_at is not null) as "readReceipts"`)
            ).rows;
            const summary = JSON.stringify({ ...counts, activeGameId: await activeGameId(user.id) });
            if (summary !== lastUser) {
              lastUser = summary;
              send("user", JSON.parse(summary));
            }
          }

          if (gameId) {
            const game = await getGame(gameId);
            if (tick % 6 === 0 && game.status === "active") {
              // Presence only: does not bump the game version.
              const column =
                game.whiteId === user.id ? "whiteSeenAt" : game.blackId === user.id ? "blackSeenAt" : null;
              if (column) await db.update(games).set({ [column]: new Date() }).where(eq(games.id, gameId));
            }
            const view = await viewGame(game);
            const signature = `${view.version}:${view.white?.connected}:${view.black?.connected}`;
            if (signature !== lastGame) {
              lastGame = signature;
              send("game", view);
            }
            if (tick % 2 === 0) {
              const chat = await gameChat(user, gameId);
              if (chat.length !== lastChat) {
                lastChat = chat.length;
                send("chat", chat);
              }
            }
          }

          if (tick % 20 === 19) controller.enqueue(encoder.encode(": ping\n\n"));
          tick++;
          await new Promise((resolve) => setTimeout(resolve, gameId ? 500 : 1000));
        }
      } catch (error) {
        if (!closed) console.error("stream error:", (error as Error).name);
      } finally {
        try {
          controller.close();
        } catch {}
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

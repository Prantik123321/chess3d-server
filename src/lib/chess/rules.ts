import { Chess } from "chess.js";

/** Authoritative game rules shared by server, client and tests. */
export type Color = "w" | "b";
export type Result = "1-0" | "0-1" | "1/2-1/2";
export type Ending = { result: Result; reason: string } | null;

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export function parseUci(uci: string) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

/** Returns the chess.js move, or null when the move is illegal. */
export function tryMove(chess: Chess, uci: string) {
  const m = parseUci(uci);
  if (!m) return null;
  try {
    const move = chess.move(m);
    // Reject a promotion suffix on a move that is not a promotion.
    if (m.promotion && !move.promotion) {
      chess.undo();
      return null;
    }
    return move;
  } catch {
    return null;
  }
}

export function replay(moves: string[], startFen = START_FEN): Chess {
  const chess = new Chess(startFen);
  for (const uci of moves) {
    if (!tryMove(chess, uci)) throw new Error(`Illegal move in history: ${uci}`);
  }
  return chess;
}

/** How often the current position (pieces, side, castling, en passant) has occurred. */
export function repetitionCount(chess: Chess): number {
  const key = (fen: string) => fen.split(" ").slice(0, 4).join(" ");
  const history = chess.history({ verbose: true });
  const current = key(chess.fen());
  let count = 1;
  for (const move of history) if (key(move.before) === current) count++;
  return count;
}

export function halfmoveClock(chess: Chess): number {
  return Number(chess.fen().split(" ")[4]);
}

/**
 * Endings that happen automatically under FIDE rules. Threefold repetition and
 * the fifty-move rule are claims (see claimableDraw); fivefold and 75 moves are forced.
 */
export function automaticEnding(chess: Chess): Ending {
  if (chess.isCheckmate())
    return { result: chess.turn() === "w" ? "0-1" : "1-0", reason: "checkmate" };
  if (chess.isStalemate()) return { result: "1/2-1/2", reason: "stalemate" };
  if (chess.isInsufficientMaterial()) return { result: "1/2-1/2", reason: "insufficient material" };
  if (repetitionCount(chess) >= 5) return { result: "1/2-1/2", reason: "fivefold repetition" };
  if (halfmoveClock(chess) >= 150) return { result: "1/2-1/2", reason: "seventy-five-move rule" };
  return null;
}

export function claimableDraw(chess: Chess): "threefold repetition" | "fifty-move rule" | null {
  if (repetitionCount(chess) >= 3) return "threefold repetition";
  if (halfmoveClock(chess) >= 100) return "fifty-move rule";
  return null;
}

/** Flag fall: a draw if the opponent cannot plausibly mate (bare king or lone minor). */
export function timeoutEnding(chess: Chess, loser: Color): { result: Result; reason: string } {
  const winner: Color = loser === "w" ? "b" : "w";
  const pieces = chess
    .board()
    .flat()
    .filter((p) => p && p.color === winner && p.type !== "k");
  const cannotMate =
    pieces.length === 0 || (pieces.length === 1 && (pieces[0]!.type === "b" || pieces[0]!.type === "n"));
  if (cannotMate) return { result: "1/2-1/2", reason: "timeout vs insufficient material" };
  return { result: winner === "w" ? "1-0" : "0-1", reason: "timeout" };
}

export function toPgn(moves: string[], headers: Record<string, string> = {}, result = "*") {
  const chess = replay(moves);
  const all: Record<string, string> = {
    Event: "Gambit Hall game",
    Site: "Gambit Hall",
    Date: new Date().toISOString().slice(0, 10).replace(/-/g, "."),
    Round: "-",
    White: "White",
    Black: "Black",
    ...headers,
    Result: result,
  };
  for (const [k, v] of Object.entries(all)) chess.setHeader(k, v);
  return chess.pgn({ maxWidth: 80, newline: "\n" });
}

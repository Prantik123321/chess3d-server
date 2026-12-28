import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { automaticEnding, claimableDraw, replay, timeoutEnding, toPgn, tryMove } from "../../src/lib/chess/rules.ts";
import { categoryFor, eloDelta, expectedScore } from "../../src/lib/chess/elo.ts";
import { classify, identifyOpening, moveAccuracy, winPercent } from "../../src/lib/chess/analysis.ts";
import { formatClock } from "../../src/lib/chess/timecontrols.ts";

// Published perft node counts (chessprogramming.org "Perft Results").
const PERFT: [string, string, number, number][] = [
  ["start", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", 3, 8902],
  ["kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 3, 97862],
  ["position 3", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 4, 43238],
  ["position 4", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 3, 9467],
  ["position 5", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", 3, 62379],
];
for (const [name, fen, depth, nodes] of PERFT)
  test(`perft ${name}`, () => assert.equal(new Chess(fen).perft(depth), nodes));

test("castling moves both pieces; castling through check is illegal", () => {
  const chess = new Chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  assert.ok(tryMove(chess, "e1g1"));
  assert.equal(chess.get("f1")?.type, "r");
  const attacked = new Chess("4kr2/8/8/8/8/8/8/4K2R w K - 0 1");
  assert.equal(tryMove(attacked, "e1g1"), null);
});

test("en passant removes the passed pawn and only works immediately", () => {
  const chess = replay(["e2e4", "a7a6", "e4e5", "d7d5", "e5d6"]);
  assert.equal(chess.get("d5"), undefined);
  const late = replay(["e2e4", "a7a6", "e4e5", "d7d5", "h2h3", "h7h6"]);
  assert.equal(tryMove(late, "e5d6"), null);
});

test("promotion requires a piece choice and supports underpromotion", () => {
  const fen = "8/P6k/8/8/8/8/7K/8 w - - 0 1";
  assert.equal(tryMove(new Chess(fen), "a7a8"), null);
  const chess = new Chess(fen);
  tryMove(chess, "a7a8n");
  assert.equal(chess.get("a8")?.type, "n");
});

test("illegal and malformed moves are rejected", () => {
  for (const uci of ["e2e5", "e7e5", "zzzz", "e2e4q", "", "e1g1"]) assert.equal(tryMove(new Chess(), uci), null);
  assert.throws(() => replay(["e2e4", "e2e4"]));
});

test("checkmate and stalemate", () => {
  assert.deepEqual(automaticEnding(replay(["f2f3", "e7e5", "g2g4", "d8h4"])), { result: "0-1", reason: "checkmate" });
  assert.equal(automaticEnding(new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"))?.reason, "stalemate");
});

const shuffle = ["g1f3", "g8f6", "f3g1", "f6g8"];
test("threefold is claimable, fivefold is automatic", () => {
  const three = replay([...shuffle, ...shuffle]);
  assert.equal(claimableDraw(three), "threefold repetition");
  assert.equal(automaticEnding(three), null);
  assert.equal(automaticEnding(replay([...shuffle, ...shuffle, ...shuffle, ...shuffle]))?.reason, "fivefold repetition");
});

test("fifty moves is claimable, seventy-five is automatic", () => {
  const fifty = new Chess("7k/8/8/8/8/8/R7/K7 w - - 100 80");
  assert.equal(claimableDraw(fifty), "fifty-move rule");
  assert.equal(automaticEnding(fifty), null);
  assert.equal(automaticEnding(new Chess("7k/8/8/8/8/8/R7/K7 w - - 150 105"))?.reason, "seventy-five-move rule");
});

test("insufficient material", () => {
  assert.equal(automaticEnding(new Chess("7k/8/8/8/8/8/8/KB6 w - - 0 1"))?.reason, "insufficient material");
});

test("flag fall wins unless the opponent cannot mate", () => {
  assert.equal(timeoutEnding(new Chess(), "w").result, "0-1");
  assert.equal(timeoutEnding(new Chess("7k/8/8/8/8/8/Q7/K7 b - - 0 1"), "w").result, "1/2-1/2");
});

test("PGN round-trips", () => {
  const pgn = toPgn(["e2e4", "e7e5", "g1f3"], { White: "A" }, "*");
  const chess = new Chess();
  chess.loadPgn(pgn);
  assert.deepEqual(chess.history(), ["e4", "e5", "Nf3"]);
});

test("Elo and categories", () => {
  assert.equal(expectedScore(1200, 1200), 0.5);
  assert.equal(eloDelta(1200, 1200, 1, 0), 20);
  assert.equal(eloDelta(1200, 1200, 0, 0), -20);
  assert.equal(eloDelta(1200, 1200, 0.5, 0), 0);
  assert.deepEqual([categoryFor(60, 0), categoryFor(180, 2), categoryFor(600, 0), categoryFor(3600, 30)], ["bullet", "blitz", "rapid", "classical"]);
});

test("review maths, openings and clock format", () => {
  assert.equal(winPercent({ cp: 0 }), 50);
  assert.equal(winPercent({ mate: -2 }), 0);
  assert.equal(classify(25, false), "blunder");
  assert.ok(moveAccuracy(0) > 99.9 && moveAccuracy(50) < 15);
  assert.equal(identifyOpening(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"]), "Ruy López");
  assert.equal(formatClock(61_000), "1:01");
  assert.equal(formatClock(9_500), "0:09.5");
});

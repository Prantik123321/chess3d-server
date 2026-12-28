/** Pure helpers for game review. Evaluations come from Stockfish. */
export type Score = { cp?: number; mate?: number };
export type Label = "best" | "excellent" | "good" | "inaccuracy" | "mistake" | "blunder";

/** Win probability (0-100) for White from a White-perspective score. */
export function winPercent(score: Score): number {
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  const cp = Math.max(-1500, Math.min(1500, score.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function classify(lossPercent: number, playedBest: boolean): Label {
  if (playedBest) return "best";
  if (lossPercent >= 20) return "blunder";
  if (lossPercent >= 10) return "mistake";
  if (lossPercent >= 5) return "inaccuracy";
  if (lossPercent >= 2) return "good";
  return "excellent";
}

/** Heuristic estimate (Lichess-style curve), not a verified performance rating. */
export function moveAccuracy(lossPercent: number): number {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, lossPercent)) - 3.1669));
}

export function formatScore(score: Score): string {
  if (score.mate !== undefined) return `${score.mate > 0 ? "+" : "-"}M${Math.abs(score.mate)}`;
  const p = (score.cp ?? 0) / 100;
  return `${p > 0 ? "+" : ""}${p.toFixed(2)}`;
}

const OPENINGS: [string, string][] = [
  ["e4", "King's Pawn Opening"],
  ["e4 e5", "Open Game"],
  ["e4 e5 Nf3 Nc6 Bb5", "Ruy López"],
  ["e4 e5 Nf3 Nc6 Bc4", "Italian Game"],
  ["e4 e5 Nf3 Nc6 Bc4 Bc5", "Italian Game: Giuoco Piano"],
  ["e4 e5 Nf3 Nc6 Bc4 Nf6", "Two Knights Defence"],
  ["e4 e5 Nf3 Nc6 d4", "Scotch Game"],
  ["e4 e5 Nf3 Nf6", "Petrov Defence"],
  ["e4 e5 Nf3 d6", "Philidor Defence"],
  ["e4 e5 f4", "King's Gambit"],
  ["e4 e5 Nc3", "Vienna Game"],
  ["e4 c5", "Sicilian Defence"],
  ["e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6", "Sicilian: Najdorf"],
  ["e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6", "Sicilian: Dragon"],
  ["e4 e6", "French Defence"],
  ["e4 c6", "Caro-Kann Defence"],
  ["e4 d5", "Scandinavian Defence"],
  ["e4 Nf6", "Alekhine Defence"],
  ["e4 d6", "Pirc Defence"],
  ["d4", "Queen's Pawn Opening"],
  ["d4 d5 c4", "Queen's Gambit"],
  ["d4 d5 c4 dxc4", "Queen's Gambit Accepted"],
  ["d4 d5 c4 e6", "Queen's Gambit Declined"],
  ["d4 d5 c4 c6", "Slav Defence"],
  ["d4 d5 Bf4", "London System"],
  ["d4 Nf6 Bf4", "London System"],
  ["d4 Nf6 c4 g6", "King's Indian Defence"],
  ["d4 Nf6 c4 g6 Nc3 d5", "Grünfeld Defence"],
  ["d4 Nf6 c4 e6 Nc3 Bb4", "Nimzo-Indian Defence"],
  ["d4 Nf6 c4 e6 Nf3 b6", "Queen's Indian Defence"],
  ["d4 f5", "Dutch Defence"],
  ["c4", "English Opening"],
  ["Nf3", "Réti Opening"],
  ["f4", "Bird's Opening"],
  ["b3", "Larsen's Opening"],
];

export function identifyOpening(san: string[]): string {
  const line = san.join(" ").replace(/[+#]/g, "") + " ";
  let best = "";
  let length = 0;
  for (const [moves, name] of OPENINGS) {
    if (line.startsWith(moves + " ") && moves.length > length) {
      best = name;
      length = moves.length;
    }
  }
  return best || "Unclassified opening";
}

export const INITIAL_RATING = 1200;
export type Category = "bullet" | "blitz" | "rapid" | "classical";
export const CATEGORIES: Category[] = ["bullet", "blitz", "rapid", "classical"];

/** Classified by expected duration: base + 40 increments. */
export function categoryFor(baseSeconds: number, incrementSeconds: number): Category {
  const estimate = baseSeconds + 40 * incrementSeconds;
  if (estimate < 180) return "bullet";
  if (estimate < 480) return "blitz";
  if (estimate < 1500) return "rapid";
  return "classical";
}

export function expectedScore(rating: number, opponent: number) {
  return 1 / (1 + 10 ** ((opponent - rating) / 400));
}

/** score: 1 win, 0.5 draw, 0 loss. K is higher while a player is provisional. */
export function eloDelta(rating: number, opponent: number, score: 0 | 0.5 | 1, gamesPlayed: number) {
  const k = gamesPlayed < 30 ? 40 : rating >= 2400 ? 10 : 20;
  return Math.round(k * (score - expectedScore(rating, opponent)));
}

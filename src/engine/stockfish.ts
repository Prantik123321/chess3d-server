/** Stockfish (GPLv3) in a Web Worker so search never blocks rendering. */
import type { Score } from "@/lib/chess/analysis";

export type Level = { name: string; skill: number; depth?: number; movetime?: number; blunder: number; about: string };

export const LEVELS: Level[] = [
  { name: "Beginner", skill: 0, depth: 1, blunder: 0.35, about: "Often plays random moves" },
  { name: "Casual", skill: 2, depth: 3, blunder: 0.12, about: "Sees simple threats" },
  { name: "Intermediate", skill: 6, depth: 6, blunder: 0, about: "Solid club-level play" },
  { name: "Advanced", skill: 11, depth: 10, blunder: 0, about: "Punishes mistakes" },
  { name: "Expert", skill: 16, movetime: 900, blunder: 0, about: "Very strong" },
  { name: "Maximum Strength", skill: 20, movetime: 2500, blunder: 0, about: "Full engine strength (lite network)" },
];

export type SearchResult = { best: string; score: Score; pv: string[]; depth: number };
type Options = { skill?: number; depth?: number; movetime?: number };

export class Engine {
  private worker: Worker;
  private listener: (line: string) => void = () => {};
  private queue: Promise<unknown>;
  private disposed = false;

  constructor() {
    this.worker = new Worker("/engine/stockfish-19-lite-single.js");
    this.worker.onmessage = (e) => this.listener(String(e.data));
    this.queue = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("The chess engine failed to load")), 25_000);
      this.worker.onerror = () => reject(new Error("The chess engine failed to load"));
      this.listener = (line) => {
        if (line === "uciok") {
          clearTimeout(timeout);
          resolve();
        }
      };
      this.worker.postMessage("uci");
    });
    this.queue.catch(() => {});
  }

  ready() {
    return this.queue.then(() => {});
  }

  search(fen: string, options: Options): Promise<SearchResult> {
    const run = () =>
      new Promise<SearchResult>((resolve) => {
        const blackToMove = fen.split(" ")[1] === "b";
        let score: Score = { cp: 0 };
        let pv: string[] = [];
        let depth = 0;
        this.listener = (line) => {
          const info = line.match(/^info .*?depth (\d+).*? score (cp|mate) (-?\d+)(?!.*bound).*? pv (.+)$/);
          if (info) {
            depth = Number(info[1]);
            // UCI scores are from the mover's side; report them from White's.
            const value = Number(info[3]) * (blackToMove ? -1 : 1);
            score = info[2] === "cp" ? { cp: value } : { mate: value };
            pv = info[4].split(" ");
          }
          if (line.startsWith("bestmove")) resolve({ best: line.split(" ")[1], score, pv, depth });
        };
        this.worker.postMessage(`setoption name Skill Level value ${options.skill ?? 20}`);
        this.worker.postMessage(`position fen ${fen}`);
        this.worker.postMessage(options.movetime ? `go movetime ${Math.round(options.movetime)}` : `go depth ${options.depth ?? 12}`);
      });
    const result = this.queue.then(() => {
      if (this.disposed) throw new Error("Engine closed");
      return run();
    });
    this.queue = result.catch(() => {});
    return result;
  }

  dispose() {
    this.disposed = true;
    this.worker.terminate();
  }
}

export type TimeControl = { base: number; increment: number; label: string; group: string };

export const TIME_CONTROLS: TimeControl[] = [
  { base: 60, increment: 0, label: "1+0", group: "Bullet" },
  { base: 120, increment: 1, label: "2+1", group: "Bullet" },
  { base: 180, increment: 0, label: "3+0", group: "Blitz" },
  { base: 180, increment: 2, label: "3+2", group: "Blitz" },
  { base: 300, increment: 0, label: "5+0", group: "Blitz" },
  { base: 600, increment: 0, label: "10+0", group: "Rapid" },
  { base: 900, increment: 10, label: "15+10", group: "Rapid" },
  { base: 1800, increment: 0, label: "30+0", group: "Classical" },
  { base: 3600, increment: 30, label: "60+30", group: "Classical" },
];

export const tcLabel = (base: number, inc: number) => `${+(base / 60).toFixed(1)}+${inc}`;

export function formatClock(ms: number) {
  const t = Math.max(0, ms);
  if (t < 20_000) return `0:${(t / 1000).toFixed(1).padStart(4, "0")}`;
  const s = Math.ceil(t / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

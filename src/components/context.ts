"use client";
import { createContext, useContext } from "react";
import type { Settings } from "@/engine/settings";

export type Me = { id: number; username: string; email: string; avatar: string; background: string; bio: string; country: string; admin: boolean };
export type Rating = { category: string; rating: number; games: number; wins: number; losses: number; draws: number };
export type Summary = { notifications: number; lastNotification: number; messages: number; lastMessage: number; readReceipts: number; activeGameId: string | null };

export type AppState = {
  user: Me | null;
  ratings: Rating[];
  summary: Summary | null;
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
  refresh: () => Promise<void>;
  go: (path: string) => void;
  toast: (message: string) => void;
  confirm: (message: string) => Promise<boolean>;
};

export const AppContext = createContext<AppState | null>(null);
export const useApp = () => useContext(AppContext)!;

export class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly data: Record<string, unknown>) {
    super(message);
  }
}

/** GET when body is omitted, JSON POST otherwise. */
export async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      `/api/${path}`,
      body === undefined
        ? { cache: "no-store" }
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    );
  } catch {
    throw new RequestError("You appear to be offline", 0, {});
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new RequestError(data.error ?? "Request failed", response.status, data);
  return data as T;
}

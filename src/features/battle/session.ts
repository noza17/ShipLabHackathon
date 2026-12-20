"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { MatchMode, PlayerSlot } from "@/types/game";

/**
 * プレイヤートークンなどを sessionStorage に保存する。
 * sessionStorage はタブごとに分かれるため、同じブラウザの別タブで 2 人分を試せる。
 */

export interface PlayerSession {
  playerToken: string;
  playerSlot: PlayerSlot;
}

export const LAST_PASSCODE_KEY = "shiplab:lastPasscode";
export const LAST_NAME_KEY = "shiplab:lastPlayerName";
/** 前回選んだマッチング方式（"random" | "passcode"） */
export const LAST_MODE_KEY = "shiplab:lastMatchMode";

const tokenKey = (roomId: string) => `shiplab:token:${roomId}`;

const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readItem(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // ストレージが使えない環境（プライベートモードの一部など）では保存しない
  }
  emitChange();
}

/** sessionStorage の値を購読する。サーバーとハイドレーション中は undefined を返す。 */
export function useStoredValue(key: string): string | null | undefined {
  return useSyncExternalStore(
    subscribe,
    () => readItem(key),
    () => undefined,
  );
}

function parseSession(raw: string | null): PlayerSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PlayerSession>;
    if (
      typeof parsed.playerToken === "string" &&
      (parsed.playerSlot === "p1" || parsed.playerSlot === "p2")
    ) {
      return { playerToken: parsed.playerToken, playerSlot: parsed.playerSlot };
    }
  } catch {
    // 壊れた値は無視する
  }
  return null;
}

/** このルームでの自分のトークン。undefined は読み込み前、null は観戦（トークンなし）。 */
export function usePlayerSession(roomId: string): PlayerSession | null | undefined {
  const raw = useStoredValue(tokenKey(roomId));
  return useMemo(() => (raw === undefined ? undefined : parseSession(raw)), [raw]);
}

export function savePlayerSession(roomId: string, session: PlayerSession) {
  writeItem(tokenKey(roomId), JSON.stringify(session));
}

export function clearPlayerSession(roomId: string) {
  writeItem(tokenKey(roomId), null);
}

/** 次回のロビーに前回の入力を出すため保存する。ランダムマッチではあいことばは残したままにする */
export function saveLastEntry(entry: { mode: MatchMode; passcode?: string; playerName: string }) {
  writeItem(LAST_MODE_KEY, entry.mode);
  if (entry.passcode !== undefined) writeItem(LAST_PASSCODE_KEY, entry.passcode);
  writeItem(LAST_NAME_KEY, entry.playerName);
}

const revealKey = (roomId: string, slot: PlayerSlot) => `shiplab:revealed:${roomId}:${slot}`;

/** 自分のキャラの登場演出をこのタブで見たか。undefined は読み込み前 */
export function useRevealSeen(roomId: string, slot: PlayerSlot | null): boolean | undefined {
  const raw = useStoredValue(slot ? revealKey(roomId, slot) : "shiplab:revealed:none");
  if (raw === undefined) return undefined;
  return slot === null || raw === "1";
}

export function markRevealSeen(roomId: string, slot: PlayerSlot) {
  writeItem(revealKey(roomId, slot), "1");
}

const introKey = (roomId: string, slot: PlayerSlot) => `shiplab:intro:${roomId}:${slot}`;

/** マッチ直後の「遊び方」案内をこのタブで見たか。undefined は読み込み前 */
export function useIntroSeen(roomId: string, slot: PlayerSlot | null): boolean | undefined {
  const raw = useStoredValue(slot ? introKey(roomId, slot) : "shiplab:intro:none");
  if (raw === undefined) return undefined;
  return slot === null || raw === "1";
}

export function markIntroSeen(roomId: string, slot: PlayerSlot) {
  writeItem(introKey(roomId, slot), "1");
}

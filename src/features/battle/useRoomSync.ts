"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomState } from "@/types/game";
import { getRoom, isApiError } from "./api";

const POLL_INTERVAL_MS = 1200;
const HIDDEN_POLL_INTERVAL_MS = 5000;
const OFFLINE_THRESHOLD = 3;

/**
 * ルーム状態のポーリング。
 * - 前のリクエストが終わってから次を送る（setTimeout の連鎖）
 * - version が手元より大きいときだけ state を更新する
 * - FINISHED になったら止まる。画面が非表示（Activity）になるとクリーンアップで止まる
 * - paused の間は最初の 1 回だけ取得して止まり、paused が外れたらすぐ再開する
 *   （キャラ決定の演出が終わるまでマッチング状況を進めないため）
 */
export function useRoomSync(roomId: string, { paused = false }: { paused?: boolean } = {}) {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [offline, setOffline] = useState(false);
  const versionRef = useRef(0);

  const applyRoom = useCallback((next: RoomState) => {
    if (next.version > versionRef.current) {
      versionRef.current = next.version;
      setRoom(next);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      applyRoom(await getRoom(roomId));
    } catch (err) {
      if (isApiError(err) && err.code === "ROOM_NOT_FOUND") setNotFound(true);
    }
  }, [roomId, applyRoom]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const controller = new AbortController();

    const tick = async () => {
      try {
        const next = await getRoom(roomId, controller.signal);
        if (cancelled) return;
        failures = 0;
        setOffline(false);
        applyRoom(next);
        if (next.status === "FINISHED" || paused) return;
      } catch (err) {
        if (cancelled) return;
        if (isApiError(err) && err.code === "ROOM_NOT_FOUND") {
          setNotFound(true);
          return;
        }
        failures += 1;
        if (failures >= OFFLINE_THRESHOLD) setOffline(true);
      }
      const hidden = document.visibilityState === "hidden";
      timer = setTimeout(tick, hidden ? HIDDEN_POLL_INTERVAL_MS : POLL_INTERVAL_MS);
    };

    void tick();

    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [roomId, applyRoom, paused]);

  return { room, applyRoom, refresh, notFound, offline };
}

"use client";

import { useEffect } from "react";
import type { TurnLog } from "@/types/game";
import { isBigHit } from "./display";
import type { TurnPhase } from "./hooks";
import { setBgmTempo, sfx, startBgm, stopBgm } from "./sound";

/** 秒読みを大きく出す残り秒数 */
export const FINAL_COUNTDOWN_SEC = 5;

/**
 * バトル中の BGM と効果音。
 * - BGM: バトル中ずっと流し、残り 5 秒からはテンポを上げる
 * - 攻撃演出の段階ごとに効果音（技名 → 審査 → ヒット／大ダメージ／違反）
 * - 残り 5 秒からの秒読み音
 */
export function useBattleSounds({
  battling,
  current,
  phase,
  countdown,
  defenderMaxHp,
}: {
  battling: boolean;
  current: TurnLog | null;
  phase: TurnPhase | null;
  countdown: number | null;
  /** 演出中のターンで攻撃を受ける側の最大 HP（大ダメージ判定用） */
  defenderMaxHp: number | null;
}) {
  useEffect(() => {
    if (!battling) return;
    startBgm("battle");
    return () => stopBgm("battle");
  }, [battling]);

  const finalCount = countdown !== null && countdown > 0 && countdown <= FINAL_COUNTDOWN_SEC ? countdown : null;

  useEffect(() => {
    setBgmTempo(finalCount !== null ? 190 : 150);
  }, [finalCount]);

  useEffect(() => {
    if (finalCount !== null) sfx.tick(finalCount === 1);
  }, [finalCount]);

  const turnNumber = current?.turnNumber ?? null;
  useEffect(() => {
    if (!current || phase === null) return;
    if (current.timedOut) {
      if (phase === 0) sfx.timeUp();
      if (phase === 2 && current.damage > 0) sfx.bigHit();
      return;
    }
    if (phase === 0) sfx.whoosh();
    else if (phase === 1) sfx.judge();
    else if (phase === 2) {
      if (current.ethicsStatus === "OUT") sfx.buzzer();
      else if (isBigHit(current, defenderMaxHp)) sfx.bigHit();
      else sfx.hit(current.damage);
    }
    // current の中身はターン番号で決まるので、ターンと段階が変わったときだけ鳴らす
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnNumber, phase]);
}

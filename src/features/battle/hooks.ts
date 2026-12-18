"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { serverNowMs } from "./api";

/** ターン演出の段階。0: 技名 → 1: 審査 → 2: ヒット（ダメージ） → 3: 実況 */
export type TurnPhase = 0 | 1 | 2 | 3;

const PHASE_DURATIONS = [700, 1000, 1100, 1800];
const REDUCED_PHASE_DURATIONS = [250, 300, 400, 900];

/**
 * 1 ターン分の演出タイムライン。turnNumber が変わると段階 0 からやり直す。
 * 段階 2 に入ったら onHit（HP を減らす）、最後まで進んだら onDone（次のターンへ）を呼ぶ。
 */
export function useTurnPhase(
  turnNumber: number | null,
  reducedMotion: boolean,
  onHit: () => void,
  onDone: () => void,
): TurnPhase | null {
  const [state, setState] = useState<{ turn: number; phase: TurnPhase } | null>(null);
  const handleHit = useEffectEvent(onHit);
  const handleDone = useEffectEvent(onDone);

  useEffect(() => {
    if (turnNumber === null) return;
    const durations = reducedMotion ? REDUCED_PHASE_DURATIONS : PHASE_DURATIONS;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let elapsed = 0;
    durations.forEach((ms, i) => {
      elapsed += ms;
      timers.push(
        setTimeout(() => {
          if (i < durations.length - 1) setState({ turn: turnNumber, phase: (i + 1) as TurnPhase });
          else handleDone();
        }, elapsed),
      );
    });
    return () => timers.forEach(clearTimeout);
  }, [turnNumber, reducedMotion]);

  const phase: TurnPhase | null =
    turnNumber === null ? null : state?.turn === turnNumber ? state.phase : 0;

  useEffect(() => {
    if (phase !== null && phase >= 2) handleHit();
  }, [phase]);

  return phase;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(listener: () => void) {
  const mql = window.matchMedia(REDUCED_MOTION_QUERY);
  mql.addEventListener("change", listener);
  return () => mql.removeEventListener("change", listener);
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );
}

/** 数値を target まで滑らかに変化させる（HP やダメージのカウント表示用）。 */
export function useAnimatedNumber(target: number, durationMs = 700): number {
  const [value, setValue] = useState(target);
  const valueRef = useRef(target);

  useEffect(() => {
    const from = valueRef.current;
    if (from === target) return;
    if (durationMs <= 0) {
      valueRef.current = target;
      const id = requestAnimationFrame(() => setValue(target));
      return () => cancelAnimationFrame(id);
    }

    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - t) ** 3;
      const next = Math.round(from + (target - from) * eased);
      valueRef.current = next;
      setValue(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs]);

  return value;
}

/**
 * ターンの残り時間（秒、切り上げ）。締切がなければ null。
 * 締切はサーバー時刻なので、応答から推定したサーバー時計で数える。
 * ターン開始時刻（演出の猶予込み）より前は、制限時間いっぱいの値を返す。
 */
export function useTurnCountdown(deadlineAt: string | null, limitSec: number): number | null {
  const [now, setNow] = useState(() => serverNowMs());

  useEffect(() => {
    if (!deadlineAt) return;
    const id = setInterval(() => setNow(serverNowMs()), 250);
    return () => clearInterval(id);
  }, [deadlineAt]);

  if (!deadlineAt) return null;
  const deadlineMs = Date.parse(deadlineAt);
  if (!Number.isFinite(deadlineMs)) return null;
  const remaining = Math.ceil((deadlineMs - now) / 1000);
  return Math.max(0, Math.min(limitSec, remaining));
}

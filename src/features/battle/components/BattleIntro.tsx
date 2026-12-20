"use client";

import { useEffect, useRef } from "react";
import type { BattlePlayer } from "@/types/game";

export const INTRO_MS = 5000;

/**
 * マッチ成立直後に 3 秒だけ出す「このバトルでやること」の案内。
 * タップでも閉じられる。後ろのバトル画面は先に描画されている。
 */
export function BattleIntro({ me, opponent, onDone }: { me: BattlePlayer; opponent: BattlePlayer | null; onDone: () => void }) {
  // ポーリングで親が再描画されても 3 秒がリセットされないよう、コールバックは ref 経由で呼ぶ
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  });
  useEffect(() => {
    const id = setTimeout(() => doneRef.current(), INTRO_MS);
    return () => clearTimeout(id);
  }, []);

  return (
    <div
      role="dialog"
      aria-label="バトルの説明"
      onClick={onDone}
      className="fixed inset-0 z-40 flex animate-fade-in cursor-pointer flex-col items-center justify-center gap-gutter-md bg-secondary/90 px-gutter-md text-center"
    >
      <p className="animate-stamp -rotate-3 rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md font-headline text-display-lg-mobile shadow-comic md:text-display-lg">
        マッチング成立！
      </p>
      <p className="animate-slide-up font-headline text-headline-md text-white md:text-headline-lg">
        {me.name} <span className="text-primary-container">VS</span> {opponent?.name ?? "相手"}
      </p>
      <div className="animate-slide-up rounded-md border-2 border-outline-variant bg-white px-gutter-md py-gutter-md shadow-comic">
        <p className="font-headline text-title-md md:text-headline-md">
          お互いに、相手の特徴をイジって
          <br />
          <span className="bg-primary-container px-gutter-xs">ダメージを与えよう！</span>
        </p>
        <p className="mt-gutter-xs font-body text-label-lg text-on-surface-variant">ツッコミどころを突くほど、ダメージ大！</p>
      </div>
      <div aria-hidden className="h-2 w-40 overflow-hidden rounded-full border border-outline-variant bg-white/30">
        <div className="h-full origin-left bg-primary-container" style={{ animation: `intro-bar ${INTRO_MS}ms linear both` }} />
      </div>
      <style>{`@keyframes intro-bar{from{transform:scaleX(1)}to{transform:scaleX(0)}}`}</style>
    </div>
  );
}

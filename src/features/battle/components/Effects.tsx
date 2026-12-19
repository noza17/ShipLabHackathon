"use client";

import { formatNumber } from "../display";
import { setMuted, useMuted } from "../sound";
import { Icon } from "./Icon";

/**
 * 大ダメージ（3000 以上）が出た瞬間に画面全体を覆う演出。
 * 回転する集中線の上に、画面幅いっぱいのダメージ数値を叩きつける。約 1.1 秒で消える。
 */
export function BigDamageBurst({ damage, label }: { damage: number; label?: string }) {
  const tier = damage >= 8000 ? "神" : damage >= 5000 ? "超" : "大";
  const caption = label ?? `${tier}ダメージ！！`;
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-40 flex animate-big-hit items-center justify-center overflow-hidden bg-secondary"
    >
      <span className="bg-burst-strong absolute top-1/2 left-1/2 size-[260vmax] -translate-x-1/2 -translate-y-1/2 animate-spin-fast rounded-full opacity-70" />
      <span className="absolute inset-0 animate-flash bg-white" />
      {/* 中央を少し暗くして数値を読みやすくする */}
      <span className="absolute inset-0 bg-[radial-gradient(circle,rgba(17,17,17,0.85)_0%,rgba(17,17,17,0.35)_45%,transparent_70%)]" />

      <div className="relative flex animate-screen-shake flex-col items-center gap-gutter-sm">
        <span className="animate-stamp rounded-sm border-4 border-outline-variant bg-primary-container px-gutter-md font-display text-headline-lg text-on-primary-container shadow-comic-lg md:text-display-lg">
          {caption}
        </span>
        <span className="text-comic animate-big-number font-display leading-none whitespace-nowrap text-primary tabular-nums text-[min(26vw,30vh)]">
          {formatNumber(damage)}
        </span>
      </div>
    </div>
  );
}

/** 残り 5 秒からの巨大な秒読み。操作を邪魔しないようクリックは素通しする */
export function FinalCountdown({ seconds, mine }: { seconds: number; mine: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-20 flex flex-col items-center justify-center">
      <span className="absolute inset-0 animate-pulse bg-[radial-gradient(circle,transparent_45%,rgba(17,17,17,0.45)_100%)]" />
      <span
        key={seconds}
        className={`text-comic animate-count-zoom font-display leading-none tabular-nums text-[min(55vw,50vh)] ${
          seconds <= 2 ? "text-white" : "text-primary"
        }`}
      >
        {seconds}
      </span>
      {mine && (
        <span className="animate-pulse rounded-sm border-2 border-outline-variant bg-secondary px-gutter-md py-gutter-xs font-headline text-headline-md text-primary shadow-comic">
          急いで！
        </span>
      )}
    </div>
  );
}

/** BGM・効果音のオン／オフ */
export function SoundToggle({ className = "" }: { className?: string }) {
  const muted = useMuted();
  return (
    <button
      type="button"
      onClick={() => setMuted(!muted)}
      aria-pressed={!muted}
      aria-label={muted ? "音をオンにする" : "音をオフにする"}
      title={muted ? "音: オフ" : "音: オン"}
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border-2 border-outline-variant bg-white text-on-surface shadow-comic-sm transition-transform duration-[100ms] ease-press active:translate-x-0.5 active:translate-y-0.5 active:shadow-none ${className}`}
    >
      <Icon name={muted ? "volumeOff" : "volumeUp"} />
    </button>
  );
}

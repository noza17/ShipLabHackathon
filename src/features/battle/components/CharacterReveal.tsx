"use client";

import { useEffect, useEffectEvent, useState } from "react";
import type { BattlePlayer, CharacterTier } from "@/types/game";
import { formatNumber } from "../display";
import { TIER_RANK, sfx } from "../sound";

type Stage = "charge" | "flash" | "show";

interface TierStyle {
  /** 溜め（カプセルが揺れる）時間 ms */
  charge: number;
  en: string;
  /** 演出の煽り文句 */
  hype: string;
  capsule: string;
  /** 背景。後ろの画面が透けないよう、どのレア度も不透明にする */
  backdrop: string;
}

const TIER_STYLE: Record<CharacterTier, TierStyle> = {
  コモン: {
    charge: 900,
    en: "COMMON",
    hype: "キャラ決定！",
    capsule: "bg-white text-on-surface",
    backdrop: "bg-secondary",
  },
  レア: {
    charge: 1300,
    en: "RARE",
    hype: "おっ、レアだ！",
    capsule: "bg-secondary text-primary",
    backdrop: "bg-secondary",
  },
  エピック: {
    charge: 1900,
    en: "EPIC",
    hype: "エピック降臨！！",
    capsule: "bg-primary-container text-on-primary-container",
    backdrop: "bg-secondary",
  },
  レジェンダリー: {
    charge: 2700,
    en: "LEGENDARY",
    hype: "伝説が目覚めた！！！",
    capsule: "bg-rainbow text-white",
    backdrop: "bg-secondary",
  },
};

const SHOW_MS = 3200;

/**
 * 自分のキャラが決まったときのガチャ風登場演出。
 * 溜め（カプセルが揺れる）→ フラッシュ → キャラ登場。レア度が高いほど溜めが長く、背景・音が派手になる。
 * タップで閉じる。一定時間で自動的に閉じる。
 */
export function CharacterReveal({
  player,
  reducedMotion,
  onDone,
}: {
  player: BattlePlayer;
  reducedMotion: boolean;
  onDone: () => void;
}) {
  const { character } = player;
  const style = TIER_STYLE[character.tier];
  const rank = TIER_RANK[character.tier];
  const [stage, setStage] = useState<Stage>("charge");
  const done = useEffectEvent(onDone);

  useEffect(() => {
    const charge = reducedMotion ? 300 : style.charge;
    sfx.drumroll(charge / 1000);
    const timers = [
      setTimeout(() => {
        setStage("flash");
        sfx.reveal(character.tier);
      }, charge),
      setTimeout(() => setStage("show"), charge + 250),
      setTimeout(() => done(), charge + 250 + SHOW_MS),
    ];
    return () => timers.forEach(clearTimeout);
  }, [reducedMotion, style.charge, character.tier]);

  const showing = stage === "show";

  return (
    <section
      aria-label={`キャラクター決定: ${character.name}（${character.tier}）`}
      aria-live="assertive"
      onClick={showing ? onDone : undefined}
      className={`fixed inset-0 z-50 flex animate-fade-in items-center justify-center overflow-hidden p-gutter-md ${style.backdrop} ${
        showing ? "cursor-pointer" : ""
      }`}
    >
      {/* 背景の回転する光（エピック以上は溜め中から、レア以上は登場後） */}
      {(rank >= 2 || (rank >= 1 && showing)) && (
        <span
          aria-hidden
          className={`pointer-events-none absolute top-1/2 left-1/2 size-[260vmax] -translate-x-1/2 -translate-y-1/2 rounded-full ${
            rank === 3 && showing ? "bg-rainbow opacity-60" : rank >= 2 ? "bg-burst-strong opacity-40" : "bg-burst opacity-100"
          } ${rank >= 2 && !showing ? "animate-spin-fast" : "animate-spin-slow"}`}
        />
      )}

      {/* フラッシュ */}
      {stage === "flash" && <span aria-hidden className="pointer-events-none absolute inset-0 z-10 animate-flash bg-white" />}

      {/* 溜め：揺れるカプセル */}
      {stage === "charge" && (
        <div className="relative flex flex-col items-center gap-gutter-md">
          <span
            className={`flex size-32 animate-rattle items-center justify-center rounded-full border-4 border-outline-variant font-display text-[64px] shadow-comic-lg md:size-40 ${style.capsule}`}
          >
            ?
          </span>
          <p className="animate-pulse rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md py-gutter-xs font-headline text-headline-md text-on-primary-container shadow-comic">
            キャラ召喚中…
          </p>
        </div>
      )}

      {/* 登場 */}
      {stage !== "charge" && (
        <div className="relative flex w-full max-w-xs animate-pop-in flex-col items-center gap-gutter-sm md:max-w-sm">
          {/* キラキラ（レア以上） */}
          {rank >= 1 &&
            Array.from({ length: 4 + rank * 4 }, (_, i) => (
              <span
                key={i}
                aria-hidden
                className="pointer-events-none absolute animate-rise font-display text-headline-lg text-primary"
                style={{
                  left: `${(i * 37) % 100}%`,
                  top: `${55 + ((i * 23) % 40)}%`,
                  animationDelay: `${(i * 170) % 1600}ms`,
                }}
              >
                ★
              </span>
            ))}

          <p
            className={`animate-stamp rounded-sm border-2 border-outline-variant px-gutter-md py-0.5 font-display shadow-comic ${
              rank === 3
                ? "bg-rainbow text-display-lg-mobile text-white md:text-display-lg"
                : rank === 2
                  ? "bg-primary-container text-headline-lg text-on-primary-container md:text-display-lg-mobile"
                  : rank === 1
                    ? "bg-secondary text-headline-lg text-primary"
                    : "bg-white text-headline-md text-on-surface"
            }`}
          >
            <span className={rank === 3 ? "text-comic" : ""}>
              {"★".repeat(rank + 1)} {style.en}
            </span>
          </p>

          <div
            className={`relative w-full overflow-hidden rounded-md border-4 border-outline-variant shadow-comic-lg ${
              rank === 3 ? "bg-rainbow p-1" : rank === 2 ? "bg-primary-container p-1" : "bg-white"
            }`}
          >
            <div className="relative aspect-3/4 w-full overflow-hidden rounded-sm bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={character.imageUrl}
                alt={character.name}
                width={384}
                height={683}
                className="absolute inset-0 h-full w-full object-cover object-[center_15%]"
              />
              {rank >= 1 && <span aria-hidden className="bg-shine pointer-events-none absolute inset-0 animate-shimmer" />}
            </div>
          </div>

          <div className="flex w-full animate-slide-up flex-col items-center gap-0.5 rounded-md border-2 border-outline-variant bg-white p-gutter-sm text-center shadow-comic">
            <span className="font-headline text-label-lg text-on-surface-variant">{style.hype}</span>
            <span className="font-headline text-headline-md break-keep wrap-anywhere">{character.name}</span>
            <span className="font-label text-label-sm text-on-surface-variant">
              {character.tier} · HP {formatNumber(player.maxHp)}
            </span>
          </div>

          {showing && <span className="font-label text-label-sm text-white">タップでバトルへ</span>}
        </div>
      )}
    </section>
  );
}

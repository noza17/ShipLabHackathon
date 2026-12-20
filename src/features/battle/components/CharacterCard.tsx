"use client";

import { Fragment } from "react";
import type { BattlePlayer, TurnLog } from "@/types/game";
import { MAX_TIER_STARS, TIER_META } from "../display";
import { HpBar } from "./HpBar";

interface CharacterCardProps {
  player: BattlePlayer;
  hp: number;
  /** 「あなた」「あいて」などのバッジ */
  tag: string;
  active?: boolean;
  defeated?: boolean;
  winner?: boolean;
  /**
   * fill: 親の高さいっぱいに広がり、画像の高さが伸び縮みする（バトル画面の 1 画面レイアウト用）
   * aspect: 画像を 3:4 で表示する（通常の縦スクロールする画面用）
   */
  layout?: "fill" | "aspect";
  /** このカードが受けた攻撃（ヒットの瞬間にカードを揺らす） */
  impact?: TurnLog | null;
}

export function CharacterCard({
  player,
  hp,
  tag,
  active = false,
  defeated = false,
  winner = false,
  layout = "aspect",
  impact = null,
}: CharacterCardProps) {
  const { character } = player;
  const tier = TIER_META[character.tier];
  const highlighted = active || winner;
  const fill = layout === "fill";
  const shake = impact !== null && impact.ethicsStatus !== "OUT" && impact.damage > 0;

  return (
    <article
      className={`flex min-h-0 min-w-0 flex-col gap-gutter-xs rounded-md border-2 border-outline-variant p-gutter-sm shadow-comic transition-colors duration-turn-shift ease-turn-shift md:gap-gutter-sm md:p-gutter-md ${
        highlighted ? "bg-white" : "bg-surface-container"
      } ${fill ? "h-full" : ""} ${shake ? "animate-shake" : ""}`}
    >
      <header className="flex shrink-0 items-center justify-between gap-gutter-xs">
        <span
          role="status"
          className={`inline-flex shrink-0 items-center rounded-full border-2 border-outline-variant px-gutter-sm py-0.5 ${
            highlighted ? "animate-bob bg-primary-container text-on-primary-container" : "bg-surface-container-low text-on-surface"
          }`}
        >
          <span className="font-body text-label-sm">{winner ? "WIN!" : tag}</span>
        </span>
        <span className="min-w-0 truncate font-display text-headline-md text-on-surface">{player.name}</span>
      </header>

      <div
        className={`relative w-full overflow-hidden rounded-sm border-2 border-outline-variant bg-white ${
          fill ? "min-h-0 flex-1" : "aspect-3/4"
        }`}
      >
        {/* 配信元は NEXT_PUBLIC_IMAGE_BASE_URL で変わるため素の img を使う（画像は最適化済み WebP） */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={character.imageUrl}
          alt={character.name}
          width={384}
          height={683}
          className={`absolute inset-0 h-full w-full object-cover object-[center_15%] transition duration-700 ${
            defeated ? "grayscale" : ""
          }`}
        />

        {defeated && (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="animate-stamp rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md font-display text-display-lg-mobile text-on-primary-container shadow-comic md:text-display-lg">
              KO
            </span>
          </span>
        )}

      </div>

      <div className="flex shrink-0 flex-col gap-0.5 md:gap-gutter-xs">
        <div className="flex items-center">
          <span
            role="status"
            aria-label={`${character.tier}（星${tier.stars}）`}
            className={`inline-flex shrink-0 items-center gap-gutter-xs rounded-sm border border-outline-variant px-gutter-xs ${tier.badge}`}
          >
            <span aria-hidden className="font-body text-label-sm">
              {character.tier}
            </span>
            <span aria-hidden className="font-body text-label-sm leading-none tracking-tighter">
              {"★".repeat(tier.stars)}
              <span className="opacity-30">{"★".repeat(MAX_TIER_STARS - tier.stars)}</span>
            </span>
          </span>
        </div>
        {/* キャラ名は省略せず全部見せる（最長 20 文字）。なるべく「・」の位置で折り返し、収まらない語だけ途中で折る */}
        <h2
          className={`font-headline break-keep text-on-surface wrap-anywhere ${
            fill ? "text-label-lg leading-tight md:text-title-md lg:text-headline-md" : "text-title-md md:text-headline-md"
          }`}
        >
          {character.name.split("・").map((part, i) => (
            <Fragment key={i}>
              {i > 0 && "・"}
              {i > 0 && <wbr />}
              {part}
            </Fragment>
          ))}
        </h2>
        <p
          className="truncate font-label text-label-sm text-on-surface-variant [@media(max-height:680px)]:hidden"
          title={`モチーフ: ${character.motif}`}
        >
          {character.motif}
        </p>
        <div className="pt-0.5">
          <HpBar hp={hp} maxHp={player.maxHp} showMax="wide" />
        </div>
      </div>
    </article>
  );
}

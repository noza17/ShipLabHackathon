"use client";

import { useEffect } from "react";
import Link from "next/link";
import type { PlayerSlot, RoomState } from "@/types/game";
import { collectStats, describeTurn, formatNumber, otherSlot, playerLabel } from "../display";
import { sfx } from "../sound";
import { CharacterCard } from "./CharacterCard";
import { Icon } from "./Icon";

function headline(room: RoomState, mySlot: PlayerSlot | null): { title: string; win: boolean } {
  const { winner, finishReason } = room;
  if (finishReason === "CANCELLED") return { title: "キャンセル", win: false };
  if (winner === "DRAW") return { title: "引き分け", win: false };
  if (!winner) return { title: "試合終了", win: false };
  if (mySlot) return winner === mySlot ? { title: "勝利！", win: true } : { title: "敗北…", win: false };
  return { title: `${playerLabel(room, winner)} の勝利！`, win: true };
}

function reasonText(room: RoomState): string {
  const { winner, finishReason } = room;
  const winnerName = winner && winner !== "DRAW" ? playerLabel(room, winner) : "";
  switch (finishReason) {
    case "KO":
      return `${winnerName} が KO で勝利しました。`;
    case "TURN_LIMIT":
      return winner === "DRAW"
        ? `${room.maxTurns} ターン終了。残り HP の割合が同じで引き分けです。`
        : `${room.maxTurns} ターン終了。残り HP の割合で ${winnerName} の判定勝ちです。`;
    case "SURRENDER":
      return winner && winner !== "DRAW" ? `${playerLabel(room, otherSlot(winner))} が降参しました。` : "降参で決着しました。";
    case "CANCELLED":
      return "マッチングはキャンセルされました。";
    case "TIMEOUT":
      return winner && winner !== "DRAW"
        ? `${playerLabel(room, otherSlot(winner))} が ${room.maxTimeouts} 回時間切れになり、${winnerName} の勝利です。`
        : "時間切れで決着しました。";
    default:
      return "";
  }
}

/**
 * GAME SET 画面。バトル画面と同じく 1 画面（スクロールなし）に収める。
 * 上から「結果ヘッダー → キャラ 2 体＋勝者表示 → 成績・バトルログ→ もう一度遊ぶ」。
 */
export function ResultView({ room, mySlot }: { room: RoomState; mySlot: PlayerSlot | null }) {
  const { title, win } = headline(room, mySlot);
  const cancelled = room.finishReason === "CANCELLED";

  // 勝敗のジングル（観戦時・キャンセル時は鳴らさない）
  useEffect(() => {
    if (mySlot && !cancelled) sfx.result(win);
  }, [mySlot, cancelled, win]);
  const p2 = room.players.p2;
  const leftSlot: PlayerSlot = mySlot ?? "p1";
  const rightSlot = otherSlot(leftSlot);
  const slots: PlayerSlot[] = [leftSlot, rightSlot];
  const tagFor = (slot: PlayerSlot) => (mySlot ? (slot === mySlot ? "あなた" : "あいて") : slot.toUpperCase());
  const nameOf = (slot: PlayerSlot) => (mySlot && slot === mySlot ? "あなた" : playerLabel(room, slot));

  // 時間切れの天罰カウンターは技ではないのでベストバウトから外す
  const best = room.turns.filter((t) => !t.timedOut).sort((a, b) => b.damage - a.damage)[0];
  const stats = { p1: collectStats(room.turns, "p1"), p2: collectStats(room.turns, "p2") };
  const rows: [string, (s: PlayerSlot) => string][] = [
    ["与ダメージ", (s) => formatNumber(stats[s].totalDamage)],
    ["最大ダメージ", (s) => formatNumber(stats[s].bestTurn?.damage ?? 0)],
    ["会心/毒舌/違反", (s) => `${stats[s].criticalCount}/${stats[s].edgyCount}/${stats[s].outCount}`],
  ];
  const timeoutsOf = (s: PlayerSlot) => (s === "p1" ? room.players.p1.timeoutCount : (p2?.timeoutCount ?? 0));
  if (timeoutsOf("p1") + timeoutsOf("p2") > 0) {
    rows.push(["時間切れ", (s) => `${timeoutsOf(s)} 回`]);
  }

  const winnerSlot = room.winner && room.winner !== "DRAW" ? room.winner : null;
  const renderCard = (slot: PlayerSlot) => {
    const player = slot === "p1" ? room.players.p1 : p2;
    if (!player) return null;
    return (
      <CharacterCard
        layout="fill"
        player={player}
        hp={player.currentHp}
        tag={tagFor(slot)}
        winner={winnerSlot === slot}
        defeated={player.currentHp === 0}
      />
    );
  };

  return (
    <div className="mx-auto flex h-dvh w-full max-w-md flex-col gap-gutter-sm overflow-hidden px-gutter-sm py-gutter-sm md:max-w-3xl md:gap-gutter-md md:px-gutter-md md:py-gutter-md">
      {/* 結果ヘッダー */}
      <header className="bg-burst flex shrink-0 flex-col items-center gap-gutter-xs rounded-md border-2 border-outline-variant bg-surface-container px-gutter-sm py-gutter-sm text-center shadow-comic">
        <span className="rounded-sm bg-secondary px-gutter-sm font-label text-label-sm text-on-secondary">GAME SET</span>
        <h1
          className={`animate-stamp rounded-sm border-2 border-outline-variant px-gutter-md font-headline text-headline-lg shadow-comic md:text-display-lg-mobile ${
            win ? "bg-primary-container text-on-primary-container" : "bg-surface-container text-on-surface"
          }`}
        >
          {title}
        </h1>
        <p className="font-body text-label-sm text-on-surface-variant md:text-body-md">{reasonText(room)}</p>
      </header>

      {/* 最終状態のキャラ 2 体 */}
      {p2 && (
        <main
          aria-label="結果"
          className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-gutter-xs md:gap-gutter-md"
        >
          {renderCard(leftSlot)}
          <div className="flex w-12 flex-col items-center justify-center gap-gutter-sm md:w-auto md:px-gutter-xs">
            <div className="-rotate-6 rounded-sm border-2 border-outline-variant bg-primary-container px-1 text-on-primary-container shadow-comic-sm md:px-gutter-md md:py-gutter-xs">
              <span className="font-display text-headline-md md:text-display-lg">VS</span>
            </div>
            <div className="flex animate-pop-in flex-col items-center gap-0.5 rounded-sm border-2 border-outline-variant bg-secondary px-1 py-gutter-xs text-on-secondary shadow-comic-sm md:flex-row md:gap-gutter-xs md:px-gutter-sm">
              <span className="font-label text-[10px] leading-3 whitespace-nowrap md:text-label-sm">
                {winnerSlot ? "WIN" : room.winner === "DRAW" ? "DRAW" : "END"}
              </span>
              {winnerSlot && (
                <Icon name="arrowForward" className={`size-3 md:size-4 ${winnerSlot === leftSlot ? "rotate-180" : ""}`} />
              )}
            </div>
          </div>
          {renderCard(rightSlot)}
        </main>
      )}

      {/* 成績＋全ターンのバトルログ（白背景・グレー文字。中だけスクロール） */}
      <section
        aria-label="成績とバトルログ"
        className="flex h-48 shrink-0 flex-col rounded-md border-2 border-outline-variant bg-surface-container p-gutter-sm text-neutral-500 shadow-comic md:h-44 md:p-gutter-md"
      >
        <header className="flex shrink-0 items-center justify-between gap-gutter-sm border-b border-neutral-200 pb-gutter-xs">
          <div className="flex min-w-0 items-center gap-gutter-xs">
            <Icon name="history" className="size-4" />
            <h2 className="truncate font-headline text-label-lg">成績・バトルログ</h2>
          </div>
          <span className="shrink-0 font-label text-label-sm text-neutral-400 tabular-nums">{room.turns.length} 件</span>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto pt-gutter-xs pr-gutter-xs font-body text-label-sm leading-5 md:text-label-lg">
          {room.turns.length === 0 ? (
            <p>レスは 1 つもありませんでした。</p>
          ) : (
            <>
              {best && best.damage > 0 && (
                <p className="break-all">
                  ベストバウト：{nameOf(best.attacker)}「{best.moveName}」 {formatNumber(best.damage)} ダメージ
                </p>
              )}
              {p2 && (
                <table className="my-gutter-xs w-full font-label tabular-nums">
                  <thead>
                    <tr className="text-neutral-400">
                      <th className="text-left font-normal">　</th>
                      {slots.map((s) => (
                        <th key={s} className="max-w-0 truncate text-right font-normal">
                          {nameOf(s)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(([label, value]) => (
                      <tr key={label}>
                        <td className="whitespace-nowrap">{label}</td>
                        {slots.map((s) => (
                          <td key={s} className="text-right">
                            {value(s)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <ol className="flex flex-col border-t border-neutral-200 pt-gutter-xs">
                {room.turns.map((t) => {
                  const line = describeTurn(t, nameOf);
                  return (
                    <li key={t.turnNumber} className="break-all">
                      TURN {t.turnNumber}・{line.head} {line.result}
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </div>
      </section>

      <Link
        href="/"
        className="inline-flex shrink-0 items-center justify-center gap-gutter-sm rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-lg py-gutter-sm text-on-primary-container shadow-comic transition-transform duration-[100ms] ease-press active:translate-x-1 active:translate-y-1 active:shadow-none"
      >
        <Icon name="bolt" className="size-6" />
        <span className="font-headline text-headline-md">もう一度遊ぶ</span>
      </Link>
    </div>
  );
}

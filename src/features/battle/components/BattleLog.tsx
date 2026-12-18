"use client";

import type { PlayerSlot, RoomState, TurnLog } from "@/types/game";
import { ETHICS_META, formatNumber, playerLabel } from "../display";
import { Icon } from "./Icon";

interface BattleLogProps {
  room: RoomState;
  mySlot: PlayerSlot | null;
  /** 演出が終わった直近のターン */
  lastTurn: TurnLog | null;
  className?: string;
}

/** バトル画面下のログ。直近 1 ターン分だけを白背景・グレー文字で表示する。 */
export function BattleLog({ room, mySlot, lastTurn, className = "" }: BattleLogProps) {
  const nameOf = (slot: PlayerSlot) => (mySlot && slot === mySlot ? "あなた" : playerLabel(room, slot));
  const out = lastTurn?.ethicsStatus === "OUT";

  return (
    <section
      aria-label="バトルログ"
      className={`flex shrink-0 flex-col gap-gutter-xs rounded-md border-2 border-outline-variant bg-surface-container px-gutter-sm py-gutter-xs shadow-comic md:px-gutter-md md:py-gutter-sm ${className}`}
    >
      <header className="flex items-center justify-between gap-gutter-sm border-b border-neutral-200 pb-0.5">
        <div className="flex items-center gap-gutter-xs text-neutral-500">
          <Icon name="history" className="size-4" />
          <h2 className="font-headline text-label-lg">バトルログ</h2>
        </div>
        <span className="font-label text-label-sm text-neutral-400 tabular-nums">{room.turns.length} 件</span>
      </header>

      {lastTurn ? (
        <div className="flex flex-col gap-0.5 font-body text-label-sm text-neutral-500 md:text-label-lg">
          <p className="truncate">
            TURN {lastTurn.turnNumber}・{nameOf(lastTurn.attacker)}「{out ? "■■■■■■" : lastTurn.moveName}」
          </p>
          <p className="truncate">
            {ETHICS_META[lastTurn.ethicsStatus].label}・{out ? "ダメージなし" : `${formatNumber(lastTurn.damage)} ダメージ`}
            {"　"}
            {lastTurn.commentary}
          </p>
        </div>
      ) : (
        <p className="truncate font-body text-label-sm text-neutral-500 md:text-label-lg">
          まだ技は出ていません。{room.currentTurn ? `先攻 ${nameOf(room.currentTurn)} の技を待っています。` : ""}
        </p>
      )}
    </section>
  );
}

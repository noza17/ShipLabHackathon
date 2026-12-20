"use client";

import { SKIP_BONUS_MULTIPLIER } from "@/lib/scoring";
import type { PlayerSlot, RoomState, TurnLog } from "@/types/game";
import {
  ETHICS_META,
  bonusBreakdown,
  formatMultiplier,
  formatNumber,
  getPlayer,
  isBigHit,
  isCritical,
  isTimeoutPenalty,
  isTimeoutSkip,
  playerLabel,
} from "../display";
import type { TurnPhase } from "../hooks";
import { BigDamageBurst } from "./Effects";

interface AttackOverlayProps {
  room: RoomState;
  mySlot: PlayerSlot | null;
  /** 演出中のターン */
  current: TurnLog | null;
  phase: TurnPhase | null;
  /** 送信中（審査待ち）の自分の技名 */
  pendingMove: string | null;
  onSkip: () => void;
}

/** 0〜1 のスコアを HP バーと同じ見た目のメーターで表示する */
function ScoreMeter({ label, value }: { label: string; value: number }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="flex items-center gap-gutter-sm">
      <span className="w-14 shrink-0 font-headline text-label-lg text-on-surface">{label}</span>
      <div className="h-3.5 min-w-0 flex-1 overflow-hidden rounded-full border-2 border-outline-variant bg-surface-container-low">
        <div className="h-full bg-primary-container transition-[width] duration-700 ease-out" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-8 shrink-0 text-right font-label text-label-lg text-on-surface tabular-nums">{pct}</span>
    </div>
  );
}

/**
 * 攻撃の瞬間に画面の上へ重ねて出す演出。
 * 技名 → 審査（面白さ・過激さ）→ 判定とダメージ → 実況 の順に出し、タップでスキップできる。
 * 自分の送信中（AI 審査待ち）は技名と「協議中…」だけを出す。
 */
export function AttackOverlay({ room, mySlot, current, phase, pendingMove, onSkip }: AttackOverlayProps) {
  if (!current && !pendingMove) return null;

  const nameOf = (slot: PlayerSlot) => (mySlot && slot === mySlot ? "あなた" : playerLabel(room, slot));
  const visible: TurnPhase = current ? (phase ?? 0) : 0;
  if (current?.timedOut) {
    return <TimeoutOverlay room={room} turn={current} visible={visible} nameOf={nameOf} onSkip={onSkip} />;
  }
  const out = current?.ethicsStatus === "OUT";
  const critical = current ? isCritical(current) : false;
  const defender = current ? getPlayer(room, current.defender) : null;
  // 自分が攻撃する側のときは、画面全体を暗くしたりフラッシュで覆ったりしない（結果カードだけ出す）
  const attacking = current ? mySlot !== null && current.attacker === mySlot : true;
  const moveText = current ? (out && visible >= 2 ? "■■■■■■" : current.moveName) : pendingMove;

  return (
    <section
      aria-label="ジャッジ結果"
      aria-live="assertive"
      onClick={current ? onSkip : undefined}
      className={`fixed inset-0 z-30 flex animate-fade-in items-center justify-center p-gutter-md ${
        attacking ? "pointer-events-none" : `bg-secondary/55 ${current ? "cursor-pointer" : ""}`
      }`}
    >
      {/* ヒットの瞬間の白フラッシュ */}
      {current && !attacking && visible === 2 && !out && (
        <span className="pointer-events-none absolute inset-0 animate-flash bg-white" aria-hidden />
      )}

      {/* 受ける側の最大 HP の 4 割以上の大ダメージは画面全体を覆う */}
      {current && !attacking && visible === 2 && isBigHit(current, defender?.maxHp) && (
        <BigDamageBurst damage={current.damage} />
      )}

      <div
        onClick={attacking && current ? onSkip : undefined}
        className={`relative flex w-full max-w-sm flex-col items-center gap-gutter-sm rounded-md border-2 border-outline-variant bg-surface-container p-gutter-md text-center shadow-comic-lg md:max-w-md md:p-gutter-lg ${
          attacking && current ? "pointer-events-auto cursor-pointer" : ""
        }`}
      >
        <span className="rounded-sm bg-secondary px-gutter-sm font-label text-label-sm text-on-secondary">
          {current ? `TURN ${current.turnNumber} · ${nameOf(current.attacker)} の攻撃！` : "あなたの攻撃！"}
        </span>

        {/* 技名（吹き出し） */}
        <p
          key={moveText ?? ""}
          className="animate-stamp mb-gutter-xs max-w-full rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md py-gutter-xs font-headline text-headline-md text-on-primary-container shadow-comic wrap-break-word md:text-headline-lg"
        >
          「{moveText}」
        </p>

        {visible === 0 && (
          <p className="animate-pulse font-label text-label-lg text-on-surface-variant">AI 審査員が協議中…</p>
        )}

        {current && visible >= 1 && (
          <div className="flex w-full animate-slide-up flex-col gap-gutter-xs">
            <ScoreMeter label="面白さ" value={current.ogiriScore} />
            <ScoreMeter label="過激さ" value={current.toxicityScore} />
          </div>
        )}

        {current && visible >= 2 && (
          <div className="flex flex-col items-center gap-gutter-xs">
            <span
              className={`animate-stamp rounded-sm border-2 border-outline-variant px-gutter-sm font-headline text-label-lg shadow-comic-sm ${ETHICS_META[current.ethicsStatus].badge}`}
            >
              {ETHICS_META[current.ethicsStatus].label}
              {!out && current.ethicsMultiplier !== 1 && ` ${formatMultiplier(current.ethicsMultiplier)}`}
            </span>
            {!out && bonusBreakdown(current.turnMultiplier, current.skipBonusMultiplier).length > 0 && (
              <span className="flex animate-pop-in flex-wrap justify-center gap-gutter-xs">
                {bonusBreakdown(current.turnMultiplier, current.skipBonusMultiplier).map((part) => (
                  <span
                    key={part}
                    className="rounded-sm border-2 border-outline-variant bg-secondary px-gutter-xs font-headline text-label-sm text-primary"
                  >
                    {part}
                  </span>
                ))}
              </span>
            )}
            <span
              className={`text-comic animate-pop-in font-display text-display-lg-mobile leading-none whitespace-nowrap md:text-display-lg ${
                critical ? "text-primary" : "text-surface"
              }`}
            >
              {out ? "NO DAMAGE" : `-${formatNumber(current.damage)}`}
            </span>
            {critical && (
              <span className="animate-pop-in rounded-sm border-2 border-outline-variant bg-secondary px-gutter-sm font-headline text-label-lg text-on-secondary">
                会心の一撃！
              </span>
            )}
            {defender && (
              <span className="font-label text-label-sm text-on-surface-variant">
                {defender.character.name} の HP → {formatNumber(current.defenderHpAfter)}
              </span>
            )}
          </div>
        )}

        {current && visible >= 3 && (
          <p className="animate-fade-in font-body text-body-md text-pretty text-on-surface-variant">{current.commentary}</p>
        )}

        {current && <span className="font-label text-label-sm text-neutral-500">タップでスキップ</span>}
      </div>
    </section>
  );
}

/**
 * 時間切れのターンの演出。
 * 1 回目: 時間切れした側のターンが飛ばされ、相手の次の攻撃が無防備カウンター（×2.5）になる。
 * 2 回目: 相手の天罰カウンターで HP が 0 になり即敗北。
 */
function TimeoutOverlay({
  room,
  turn,
  visible,
  nameOf,
  onSkip,
}: {
  room: RoomState;
  turn: TurnLog;
  visible: TurnPhase;
  nameOf: (slot: PlayerSlot) => string;
  onSkip: () => void;
}) {
  const penalty = isTimeoutPenalty(turn);
  // 時間切れした側。スキップは attacker、天罰は defender
  const loser = penalty ? turn.defender : turn.attacker;
  const opponent = penalty ? turn.attacker : turn.defender;
  // このターン時点で何回目の時間切れか（room は先に進んでいることがあるのでログから数える）
  const timeoutCount = penalty
    ? room.maxTimeouts
    : room.turns.filter((t) => isTimeoutSkip(t) && t.attacker === loser && t.turnNumber <= turn.turnNumber).length;
  // 次の相手の攻撃にかかる無防備倍率。もう攻撃済みならそのログ、まだなら room の値
  const nextAttack = room.turns.find((t) => t.turnNumber > turn.turnNumber);
  const counterMultiplier =
    nextAttack?.skipBonusMultiplier ?? (room.skipBonusActive ? room.skipBonusMultiplier : SKIP_BONUS_MULTIPLIER);

  return (
    <section
      aria-label="時間切れ"
      aria-live="assertive"
      onClick={onSkip}
      className="fixed inset-0 z-30 flex animate-fade-in cursor-pointer items-center justify-center bg-secondary/55 p-gutter-md"
    >
      {penalty && visible === 2 && (
        <span className="pointer-events-none absolute inset-0 animate-flash bg-white" aria-hidden />
      )}
      {penalty && visible === 2 && <BigDamageBurst damage={turn.damage} label="天罰カウンター！！" />}

      <div className="relative flex w-full max-w-sm flex-col items-center gap-gutter-sm rounded-md border-2 border-outline-variant bg-surface-container p-gutter-md text-center shadow-comic-lg md:max-w-md md:p-gutter-lg">
        <span className="rounded-sm bg-secondary px-gutter-sm font-label text-label-sm text-on-secondary">
          TURN {turn.turnNumber} · 時間切れ {timeoutCount} / {room.maxTimeouts} 回目
        </span>

        <p className="animate-stamp mb-gutter-xs -rotate-3 rounded-sm border-2 border-outline-variant bg-error-container px-gutter-md py-gutter-xs font-display text-headline-lg text-on-error-container shadow-comic md:text-display-lg-mobile">
          TIME UP!
        </p>

        <p className="font-headline text-title-md text-on-surface">
          {nameOf(loser)} は言い返せなかった…
        </p>

        {visible >= 1 &&
          (penalty ? (
            <span className="animate-stamp rounded-sm border-2 border-outline-variant bg-secondary px-gutter-sm font-headline text-label-lg text-primary shadow-comic-sm">
              {nameOf(opponent)} の天罰カウンター！
            </span>
          ) : (
            <span className="animate-slide-up font-label text-label-lg text-on-surface-variant">
              ターンは {nameOf(opponent)} へ
            </span>
          ))}

        {visible >= 2 &&
          (penalty ? (
            <div className="flex flex-col items-center gap-gutter-xs">
              <span className="text-comic animate-pop-in font-display text-display-lg-mobile leading-none whitespace-nowrap text-primary md:text-display-lg">
                -{formatNumber(turn.damage)}
              </span>
              <span className="font-label text-label-sm text-on-surface-variant">
                {nameOf(loser)} は {room.maxTimeouts} 回目の時間切れで敗北
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-gutter-xs">
              <span className="animate-stamp rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md py-gutter-xs font-headline text-headline-md text-on-primary-container shadow-comic">
                無防備チャンス！ 次の攻撃 {formatMultiplier(counterMultiplier)}
              </span>
              <span className="font-label text-label-sm text-on-surface-variant">
                {nameOf(loser)} はあと {room.maxTimeouts - timeoutCount} 回時間切れになると負け
              </span>
            </div>
          ))}

        {visible >= 3 && (
          <p className="animate-fade-in font-body text-body-md text-pretty text-on-surface-variant">{turn.commentary}</p>
        )}

        <span className="font-label text-label-sm text-neutral-500">タップでスキップ</span>
      </div>
    </section>
  );
}

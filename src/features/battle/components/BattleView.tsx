"use client";

import { useLayoutEffect, useState } from "react";
import type { PlayerSlot, RoomState, TurnLog } from "@/types/game";
import { bonusBreakdown, formatMultiplier, getPlayer, otherSlot, playerLabel } from "../display";
import { useTurnCountdown, type TurnPhase } from "../hooks";
import { FINAL_COUNTDOWN_SEC, useBattleSounds } from "../useBattleSounds";
import { CharacterCard } from "./CharacterCard";
import { Icon } from "./Icon";
import { AttackOverlay } from "./AttackOverlay";
import { FinalCountdown, SoundToggle } from "./Effects";
import { BattleLog } from "./BattleLog";
import { MoveInput } from "./MoveInput";

interface BattleViewProps {
  room: RoomState;
  mySlot: PlayerSlot | null;
  displayHp: Record<PlayerSlot, number>;
  /** 演出中のターンと段階 */
  current: TurnLog | null;
  phase: TurnPhase | null;
  /** 演出が終わった直近のターン */
  lastTurn: TurnLog | null;
  sending: boolean;
  /** 送信中（審査待ち）の自分の技名 */
  pendingMove: string | null;
  leaving: boolean;
  moveError: string | null;
  offline: boolean;
  onAttack: (moveName: string) => Promise<boolean>;
  onSurrender: () => void;
  onSkip: () => void;
}

/**
 * バトル画面。スマホ・PC とも 1 画面（スクロールなし）に収める。
 * 上から「情報バー → キャラ 2 体＋VS（残りの高さをすべて使う）→ 技名チャット → バトルログ（直近 1 ターン）」。
 * 攻撃したら技名・審査・ダメージを AttackOverlay で画面の上に重ねて出す。
 */
export function BattleView({
  room,
  mySlot,
  displayHp,
  current,
  phase,
  lastTurn,
  sending,
  pendingMove,
  leaving,
  moveError,
  offline,
  onAttack,
  onSurrender,
  onSkip,
}: BattleViewProps) {
  const [confirming, setConfirming] = useState(false);
  useLayoutEffect(() => {
    return () => setConfirming(false);
  }, []);

  // 残り時間。演出中は数えない（サーバー側も演出の猶予ぶん開始を遅らせている）
  const countdown = useTurnCountdown(
    room.status === "BATTLE" && current === null ? room.turnDeadlineAt : null,
    room.turnTimeLimitSec,
  );

  useBattleSounds({
    battling: room.status === "BATTLE",
    current,
    phase,
    countdown,
    defenderMaxHp: current ? (getPlayer(room, current.defender)?.maxHp ?? null) : null,
  });

  const p2 = room.players.p2;
  if (!p2) return null;

  // 自分を左、相手を右に置く。観戦時は p1 / p2 の順
  const leftSlot: PlayerSlot = mySlot ?? "p1";
  const rightSlot = otherSlot(leftSlot);
  const players = { p1: room.players.p1, p2 };
  const tagFor = (slot: PlayerSlot) => (mySlot ? (slot === mySlot ? "あなた" : "あいて") : slot.toUpperCase());

  const animating = current !== null;
  const finished = room.status !== "BATTLE";
  const isMyTurn = !finished && mySlot !== null && room.currentTurn === mySlot;
  const me = mySlot ? players[mySlot] : null;
  const turnName = room.currentTurn ? playerLabel(room, room.currentTurn) : "";

  // 次の攻撃にかかる倍率（ラウンドボーナス × 無防備カウンター）。演出中は room が先に進んでいるので出さない
  const skipBonus = !finished && !animating && room.skipBonusActive;
  const nextMultiplier = room.currentTurnMultiplier * (room.skipBonusActive ? room.skipBonusMultiplier : 1);
  const showMultiplier = !finished && !animating && nextMultiplier > 1;
  // あと 1 回の時間切れで負けになる
  const lastChance = me !== null && me.timeoutCount >= room.maxTimeouts - 1;
  const urgent = countdown !== null && countdown <= 10;
  // 残り 5 秒からは画面中央に大きく秒読みを出す
  const finalCount =
    !finished && !animating && countdown !== null && countdown > 0 && countdown <= FINAL_COUNTDOWN_SEC ? countdown : null;

  let banner: string;
  if (current) {
    banner = current.timedOut
      ? "時間切れ！"
      : current.attacker === mySlot
        ? "あなたの攻撃！"
        : `${playerLabel(room, current.attacker)} の攻撃！`;
  } else if (finished) banner = "決着！";
  else if (skipBonus)
    banner = isMyTurn
      ? `無防備チャンス！ダメージ${formatMultiplier(room.skipBonusMultiplier)}`
      : `${turnName} の無防備チャンス（${formatMultiplier(room.skipBonusMultiplier)}）`;
  else if (room.turns.length === 0) banner = `マッチング成立！先攻は ${isMyTurn ? "あなた" : turnName}`;
  else if (isMyTurn) banner = lastChance ? "あなたのターン！次の時間切れで負け" : "あなたのターン！";
  else banner = `${turnName} のターン`;

  // VS の下の表示。演出中はその攻撃の向き、それ以外は次に攻撃する側を示す
  const attackerSlot: PlayerSlot | null = current?.attacker ?? (finished ? null : room.currentTurn);
  const vsTop = finished && !animating ? "決着" : room.turns.length === 0 ? "先攻" : "攻撃";
  const impactFor = (slot: PlayerSlot) =>
    current && phase !== null && phase >= 2 && current.defender === slot ? current : null;

  return (
    <div className="relative mx-auto flex h-dvh w-full max-w-md flex-col gap-gutter-sm overflow-hidden px-gutter-sm py-gutter-sm md:max-w-3xl md:gap-gutter-md md:px-gutter-md md:py-gutter-md">
      {/* Top Broadcast HUD — スマホ: 2 段 / PC: 1 段 */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-gutter-sm rounded-md border-2 border-outline-variant bg-surface-container p-gutter-sm shadow-comic md:px-gutter-md">
        <div className="order-1 flex items-center gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant uppercase">TURN</span>
          <span
            key={room.turnNumber}
            className="animate-pop-in rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-sm font-display text-headline-lg text-on-primary-container tabular-nums shadow-comic-sm md:text-display-lg-mobile"
          >
            {room.turnNumber}
          </span>
          <span className="font-label text-label-sm text-on-surface-variant tabular-nums">/ {room.maxTurns}</span>
        </div>

        <div className="order-3 flex w-full items-center justify-center gap-gutter-xs rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-sm py-0.5 text-on-primary-container md:order-2 md:mr-auto md:ml-gutter-sm md:w-auto md:justify-start md:shadow-comic-sm">
          <div key={banner} className="flex min-w-0 animate-slide-up items-center gap-gutter-xs">
            <span className="inline-block size-2 shrink-0 rounded-full bg-secondary" aria-hidden />
            <span className="truncate font-headline text-label-lg">{banner}</span>
          </div>
          {countdown !== null && (
            <span
              role="timer"
              aria-label={`残り ${countdown} 秒`}
              title={`1 ターン ${room.turnTimeLimitSec} 秒。時間切れ ${room.maxTimeouts} 回で負け`}
              className={`ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-sm px-gutter-xs font-display text-label-lg tabular-nums md:ml-gutter-xs ${
                urgent
                  ? "animate-pulse bg-white text-secondary ring-2 ring-secondary"
                  : "bg-secondary text-on-secondary"
              }`}
            >
              <Icon name="hourglass" className="size-3.5" />
              {countdown}
              <span className="font-label text-[10px]">秒</span>
            </span>
          )}
          {offline && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-sm bg-secondary px-gutter-xs font-label text-label-sm text-on-secondary">
              <Icon name="wifiOff" className="size-3.5" />
              再接続中
            </span>
          )}
        </div>

        <div className="order-2 flex min-w-0 items-center gap-gutter-xs md:order-3">
          <SoundToggle />
          {/* あいことば対戦はあいことば、ランダムマッチは「ランダム」と出す */}
          <span
            title={room.passcode === null ? "ランダムマッチ" : "あいことば"}
            className="inline-flex h-9 min-w-0 items-center gap-gutter-xs rounded-sm border-2 border-outline-variant bg-white px-gutter-sm text-on-surface shadow-comic-sm"
          >
            <Icon name={room.passcode === null ? "bolt" : "key"} />
            <span className="max-w-24 truncate font-body text-label-lg md:max-w-40">{room.passcode ?? "ランダム"}</span>
          </span>
          {mySlot && !finished && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="inline-flex h-9 shrink-0 items-center justify-center rounded-sm border-2 border-error bg-error-container px-gutter-sm text-on-error-container shadow-comic-sm transition-transform duration-[100ms] ease-press hover:opacity-90 active:translate-x-0.5 active:translate-y-0.5"
            >
              <span className="font-body text-label-lg">降参</span>
            </button>
          )}
        </div>

        {confirming && !finished && (
          <div className="order-4 flex w-full animate-slide-up items-center justify-between gap-gutter-sm rounded-sm border-2 border-outline-variant bg-error-container p-gutter-sm text-on-error-container">
            <p className="font-body text-label-lg">本当に降参しますか？</p>
            <div className="flex gap-gutter-xs">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-sm border-2 border-on-error-container px-gutter-sm py-gutter-xs font-body text-label-sm"
              >
                やめる
              </button>
              <button
                type="button"
                disabled={leaving}
                onClick={onSurrender}
                className="rounded-sm border-2 border-on-error-container bg-primary-container px-gutter-sm py-gutter-xs font-body text-label-sm text-on-primary-container disabled:opacity-60"
              >
                降参する
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Dual Fighter Face-Off（残りの高さをすべて使う） */}
      <main
        aria-label="バトル"
        className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-gutter-xs md:gap-gutter-md"
      >
        <CharacterCard
          layout="fill"
          player={players[leftSlot]}
          hp={displayHp[leftSlot]}
          tag={tagFor(leftSlot)}
          active={!finished && !animating && room.currentTurn === leftSlot}
          defeated={displayHp[leftSlot] === 0}
          impact={impactFor(leftSlot)}
        />

        {/* Center VS Emblem */}
        <div className="flex w-12 flex-col items-center justify-center gap-gutter-sm md:w-auto md:px-gutter-xs">
          <div className="-rotate-6 rounded-sm border-2 border-outline-variant bg-primary-container px-1 text-on-primary-container shadow-comic-sm md:px-gutter-md md:py-gutter-xs">
            <span className="font-display text-headline-md md:text-display-lg">VS</span>
          </div>
          <div
            key={`${vsTop}-${attackerSlot}`}
            className="flex animate-pop-in flex-col items-center gap-0.5 rounded-sm border-2 border-outline-variant bg-secondary px-1 py-gutter-xs text-on-secondary shadow-comic-sm md:flex-row md:gap-gutter-xs md:px-gutter-sm"
          >
            <span className="font-label text-[10px] leading-3 md:text-label-sm">{vsTop}</span>
            {attackerSlot ? (
              <span className="flex flex-col items-center gap-0.5 font-label text-[10px] leading-3 whitespace-nowrap md:flex-row md:text-label-sm">
                {tagFor(attackerSlot)}
                <Icon name="arrowForward" className={`size-3 md:size-4 ${attackerSlot === rightSlot ? "rotate-180" : ""}`} />
              </span>
            ) : (
              <span className="font-label text-[10px] leading-3 md:text-label-sm">！</span>
            )}
          </div>
          {showMultiplier && (
            <div
              key={`${room.turnNumber}-${nextMultiplier}`}
              title={bonusBreakdown(room.currentTurnMultiplier, room.skipBonusActive ? room.skipBonusMultiplier : 1).join("・")}
              className={`flex animate-pop-in flex-col items-center rounded-sm border-2 border-outline-variant px-1 py-gutter-xs shadow-comic-sm md:px-gutter-sm ${
                skipBonus ? "rotate-3 bg-secondary text-primary" : "bg-primary-container text-on-primary-container"
              }`}
            >
              <span className="font-label text-[10px] leading-3 whitespace-nowrap md:text-label-sm">
                {skipBonus ? "無防備" : "ダメージ"}
              </span>
              <span className="font-display text-label-lg leading-5 tabular-nums md:text-title-md">
                {formatMultiplier(nextMultiplier)}
              </span>
            </div>
          )}
        </div>

        <CharacterCard
          layout="fill"
          player={players[rightSlot]}
          hp={displayHp[rightSlot]}
          tag={tagFor(rightSlot)}
          active={!finished && !animating && room.currentTurn === rightSlot}
          defeated={displayHp[rightSlot] === 0}
          impact={impactFor(rightSlot)}
        />
      </main>

      {/* 技名チャット */}
      {me ? (
        <MoveInput
          isMyTurn={isMyTurn && !animating}
          sending={sending}
          usedMoves={me.usedMoves}
          error={moveError}
          waitingFor={finished ? null : turnName}
          opponent={mySlot ? (players[otherSlot(mySlot)]?.character ?? null) : null}
          turnNumber={room.turnNumber}
          onSubmit={onAttack}
        />
      ) : (
        <p className="shrink-0 rounded-md border-2 border-outline-variant bg-white p-gutter-sm text-center font-body text-label-lg shadow-comic">
          観戦モードです（このタブにはプレイヤー情報がありません）
        </p>
      )}

      {/* バトルログ（直近 1 ターン） */}
      <BattleLog room={room} mySlot={mySlot} lastTurn={lastTurn} />

      {finalCount !== null && <FinalCountdown seconds={finalCount} mine={isMyTurn} />}

      {/* 攻撃演出（技名・審査・ダメージを画面の上に重ねる） */}
      <AttackOverlay
        room={room}
        mySlot={mySlot}
        current={current}
        phase={phase}
        pendingMove={sending && !current ? pendingMove : null}
        onSkip={onSkip}
      />
    </div>
  );
}

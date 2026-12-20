"use client";

import { useCallback, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { attack, isApiError, leaveRoom } from "../api";
import { computeDisplayHp, lastTurnNumber } from "../display";
import { usePrefersReducedMotion, useTurnPhase } from "../hooks";
import { clearPlayerSession, markIntroSeen, markRevealSeen, useIntroSeen, usePlayerSession, useRevealSeen } from "../session";
import { useRoomSync } from "../useRoomSync";
import { BattleIntro } from "./BattleIntro";
import { BattleView } from "./BattleView";
import { CharacterReveal } from "./CharacterReveal";
import { ResultView } from "./ResultView";
import { WaitingView } from "./WaitingView";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function RoomScreen({ roomId }: { roomId: string }) {
  const router = useRouter();
  const session = usePlayerSession(roomId);
  const mySlot = session?.playerSlot ?? null;
  // キャラ決定の演出をまだ見ていない間は、ルーム状態を 1 回だけ取得して止める。
  // 演出が終わってからポーリング（マッチング待ち・バトル開始の反映）を再開する
  const revealSeen = useRevealSeen(roomId, mySlot);
  const { room, applyRoom, refresh, notFound, offline } = useRoomSync(roomId, { paused: revealSeen === false });
  const introSeen = useIntroSeen(roomId, mySlot);
  const reducedMotion = usePrefersReducedMotion();

  const [sending, setSending] = useState(false);
  const [pendingMove, setPendingMove] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // 演出済みのターン番号。最初に受け取ったルームの過去ターンは再生しない（リロード時など）
  const [playedUpTo, setPlayedUpTo] = useState<number | null>(null);
  const [hitTurn, setHitTurn] = useState<number | null>(null);
  if (room && playedUpTo === null) {
    setPlayedUpTo(lastTurnNumber(room));
  }

  const token = session?.playerToken ?? null;

  const handleAttack = useCallback(
    async (moveName: string): Promise<boolean> => {
      if (!token) return false;
      setSending(true);
      setPendingMove(moveName);
      setMoveError(null);
      try {
        const res = await attack(roomId, token, moveName);
        applyRoom(res.room);
        return true;
      } catch (err) {
        if (!isApiError(err)) {
          setMoveError("レスを送れませんでした。もう一度試してください。");
          return false;
        }
        switch (err.code) {
          case "INVALID_MOVE":
          case "DUPLICATE_MOVE":
            setMoveError(err.message);
            break;
          case "NOT_YOUR_TURN":
          case "ROOM_NOT_IN_BATTLE":
            setMoveError(err.message);
            await refresh();
            break;
          case "TURN_IN_PROGRESS":
            setMoveError(err.message);
            await sleep(800);
            await refresh();
            break;
          case "UNAUTHORIZED":
            clearPlayerSession(roomId);
            break;
          case "ROOM_NOT_FOUND":
            await refresh();
            break;
          default:
            setMoveError(
              err.status >= 500
                ? "審査員が席を外しています。もう一度送ってください（ターンは消費されていません）。"
                : err.message,
            );
        }
        return false;
      } finally {
        setSending(false);
      }
    },
    [roomId, token, applyRoom, refresh],
  );

  const handleLeave = useCallback(async () => {
    if (!token) return;
    setLeaving(true);
    setActionError(null);
    try {
      const res = await leaveRoom(roomId, token);
      applyRoom(res.room);
      if (res.room.finishReason === "CANCELLED") router.push("/");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "処理に失敗しました。");
    } finally {
      setLeaving(false);
    }
  }, [roomId, token, applyRoom, router]);

  // 演出待ちのターン（先頭が再生中）。早期 return より前に計算して、フックの呼び出し順を固定する
  const pending = room && playedUpTo !== null ? room.turns.filter((t) => t.turnNumber > playedUpTo) : [];
  const current = pending[0] ?? null;
  const finishCurrent = () => {
    if (current) setPlayedUpTo(current.turnNumber);
  };
  const phase = useTurnPhase(
    current?.turnNumber ?? null,
    reducedMotion,
    () => {
      if (current) setHitTurn(current.turnNumber);
    },
    finishCurrent,
  );

  if (notFound) {
    return (
      <Notice title="ルームが見つかりません">
        期限が切れたか、存在しないルームです。待機ルームは 15 分、対戦ルームは 2 時間で消えます。
      </Notice>
    );
  }

  if (!room || session === undefined || playedUpTo === null) {
    return (
      <main className="flex flex-1 items-center justify-center" role="status">
        <p className="animate-pulse rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md py-gutter-sm font-headline text-headline-md shadow-comic">読み込み中…</p>
      </main>
    );
  }

  const lastPlayed = room.turns.filter((t) => t.turnNumber <= playedUpTo).at(-1) ?? null;
  const displayHp = computeDisplayHp(room, pending, hitTurn);

  let view;
  if (room.status === "WAITING") {
    view = <WaitingView room={room} isPlayer={mySlot === "p1"} leaving={leaving} onCancel={handleLeave} />;
  } else if (room.status === "FINISHED" && !current) {
    view = <ResultView room={room} mySlot={mySlot} />;
  } else {
    view = (
      <BattleView
        room={room}
        mySlot={mySlot}
        displayHp={displayHp}
        current={current}
        phase={phase}
        lastTurn={lastPlayed}
        sending={sending}
        pendingMove={pendingMove}
        leaving={leaving}
        moveError={moveError}
        offline={offline}
        onAttack={handleAttack}
        onSurrender={handleLeave}
        onSkip={finishCurrent}
      />
    );
  }

  // 自分のキャラが決まったときの登場演出（このタブで 1 回だけ）
  const myPlayer = mySlot ? (mySlot === "p1" ? room.players.p1 : room.players.p2) : null;
  const showReveal = mySlot !== null && myPlayer !== null && revealSeen === false && room.status !== "FINISHED";

  return (
    <>
      {/* キャラ決定の演出中は後ろの画面（待機・バトル）を出さない */}
      {!showReveal && view}

      {/* マッチ直後（まだ 1 ターン目）に 3 秒だけ「相手をイジってダメージを与えよう」を案内する */}
      {!showReveal && introSeen === false && mySlot !== null && myPlayer !== null && room.status === "BATTLE" && room.turns.length === 0 && (
        <BattleIntro
          me={myPlayer}
          opponent={mySlot === "p1" ? room.players.p2 : room.players.p1}
          onDone={() => markIntroSeen(roomId, mySlot)}
        />
      )}

      {showReveal && (
        <CharacterReveal
          player={myPlayer}
          reducedMotion={reducedMotion}
          onDone={() => markRevealSeen(roomId, mySlot)}
        />
      )}

      {actionError && (
        <p role="alert" className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-md border-2 border-outline-variant bg-error-container px-gutter-md py-gutter-sm font-body text-label-lg text-on-error-container shadow-comic">
          {actionError}
        </p>
      )}

    </>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center gap-gutter-md px-gutter-md text-center">
      <h1 className="rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md font-headline text-headline-lg shadow-comic">{title}</h1>
      <p className="font-body text-body-md text-on-surface-variant">{children}</p>
      <Link href="/" className="rounded-sm border-2 border-outline-variant bg-surface-container px-gutter-lg py-gutter-sm font-headline text-title-md shadow-comic">
        トップへもどる
      </Link>
    </main>
  );
}

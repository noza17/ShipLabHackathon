"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Character } from "@/types/game";
import { MAX_MOVE_NAME_LENGTH, isDuplicateMove, normalizeMoveInput } from "../moveKey";
import { useSpeechInput } from "../useSpeechInput";
import { Icon } from "./Icon";

interface MoveInputProps {
  isMyTurn: boolean;
  sending: boolean;
  usedMoves: string[];
  error: string | null;
  /** 相手のターン中に「○○の攻撃待ち…」と出す名前。試合終了時は null */
  waitingFor: string | null;
  /** ヒントに使う相手キャラ */
  opponent: Character | null;
  /** ヒントをターンごとに切り替えるためのターン番号 */
  turnNumber: number;
  /** 送信に成功したら true を返す（入力欄を空にする） */
  onSubmit: (moveName: string) => Promise<boolean>;
}

/** チャットボックス風の技名入力欄。マイクボタンで音声入力もできる */
/**
 * ターンごとに切り替えるヒント。相手キャラのモチーフ・名前をネタにするよう促す。
 * 相手がいないとき（観戦など）は一般的なコツだけを出す。
 */
function hintFor(opponent: Character | null, turnNumber: number): string {
  const general = [
    "見た目をよく見て、ひと言で刺そう",
    "煽りすぎるとコンプラ違反でノーダメージ",
    "同じレスは使えない。切り口を変えよう",
  ];
  const tips = opponent
    ? [
        `相手は「${opponent.motif}」モチーフ。そこを突け！`,
        `「${opponent.name}」って名前、ツッコミどころない？`,
        `${opponent.motif}あるあるでイジると刺さる！`,
        ...general,
      ]
    : general;
  return tips[(Math.max(1, turnNumber) - 1) % tips.length];
}

export function MoveInput({ isMyTurn, sending, usedMoves, error, waitingFor, opponent, turnNumber, onSubmit }: MoveInputProps) {
  const inputId = useId();
  const [draft, setDraft] = useState("");

  const normalized = normalizeMoveInput(draft);
  const length = normalized.length;
  const tooLong = length > MAX_MOVE_NAME_LENGTH;
  const duplicate = isDuplicateMove(normalized, usedMoves);
  const enabled = isMyTurn && !sending;
  const canSend = enabled && length > 0 && !tooLong && !duplicate;

  // 音声入力。聞き取った文字列は、押した時点の入力内容の後ろにつなげる
  const speech = useSpeechInput();
  const baseRef = useRef("");
  const { listening, stop: stopListening } = speech;
  function toggleListening() {
    if (listening) {
      stopListening();
      return;
    }
    baseRef.current = draft;
    speech.start((text) => setDraft(baseRef.current + text));
  }
  // 自分の番が終わったら（送信・相手の番・試合終了）聞き取りを止める
  useEffect(() => {
    if (!enabled && listening) stopListening();
  }, [enabled, listening, stopListening]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSend) return;
    if (listening) stopListening();
    const ok = await onSubmit(normalized);
    if (ok) setDraft("");
  }

  // 日本語入力の変換確定の Enter で送信しない
  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) {
      e.preventDefault();
    }
  }

  const message = duplicate
    ? "このレスはもう使いました。別の切り口でイジろう！"
    : tooLong
      ? `レスは ${MAX_MOVE_NAME_LENGTH} 文字以内にしてください。`
      : (error ?? speech.error);

  const placeholder = sending
    ? "審査中…"
    : listening
      ? "聞き取り中…相手をイジってください！"
    : isMyTurn
      ? "相手の特徴をイジれ！（あなたの番）"
      : waitingFor
        ? `言い返す準備を！（${waitingFor}のレス待ち…）`
        : "試合終了";

  return (
    <form
      onSubmit={handleSubmit}
      className="flex shrink-0 flex-col gap-gutter-xs rounded-md border-2 border-outline-variant bg-white p-gutter-sm shadow-comic"
    >
      <div className="flex items-stretch gap-gutter-sm">
        <label htmlFor={inputId} className="sr-only">
          レスを入力
        </label>
        <div className="relative flex min-w-0 flex-1 items-center">
          <span className={`pointer-events-none absolute left-3 ${enabled ? "text-on-surface" : "text-outline"}`}>
            <Icon name="chat" />
          </span>
          <input
            id={inputId}
            type="text"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              speech.clearError();
            }}
            onKeyDown={handleKeyDown}
            disabled={!enabled}
            placeholder={placeholder}
            maxLength={MAX_MOVE_NAME_LENGTH + 20}
            autoComplete="off"
            enterKeyHint="send"
            className="h-11 w-full rounded-sm border-2 border-outline-variant bg-surface-container pr-gutter-sm pl-10 font-body text-body-md text-on-surface outline-none placeholder:text-outline focus:bg-surface-container-low focus:shadow-comic-sm disabled:cursor-not-allowed disabled:opacity-80"
          />
        </div>
        {speech.supported && (
          <button
            type="button"
            onClick={toggleListening}
            disabled={!enabled}
            aria-pressed={listening}
            aria-label={listening ? "音声入力を止める" : "音声で入力する"}
            title={listening ? "音声入力を止める" : "音声で入力する"}
            className={`inline-flex size-11 shrink-0 items-center justify-center rounded-sm border-2 border-outline-variant shadow-comic-sm transition-transform duration-[100ms] ease-press active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-60 ${
              listening ? "animate-pulse bg-secondary text-on-secondary" : "bg-surface-container text-on-surface"
            }`}
          >
            <Icon name={listening ? "stop" : "mic"} />
          </button>
        )}
        <button
          type="submit"
          disabled={!canSend}
          className="inline-flex h-11 shrink-0 items-center justify-center gap-gutter-xs rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md text-on-primary-container shadow-comic-sm transition-transform duration-[100ms] ease-press active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-60 md:px-gutter-lg"
        >
          <Icon name="bolt" />
          <span className="font-body text-label-lg">{sending ? "審査中" : "攻撃！"}</span>
        </button>
      </div>

      <div className="flex items-start justify-between gap-gutter-sm">
        {message ? (
          <p role="alert" className="min-w-0 rounded-sm bg-secondary px-gutter-xs font-label text-label-sm text-on-secondary">
            {message}
          </p>
        ) : (
          <p key={turnNumber} className="min-w-0 animate-fade-in truncate font-label text-label-sm text-on-surface-variant">
            ヒント: {hintFor(opponent, turnNumber)}
          </p>
        )}
        <span
          className={`shrink-0 font-label text-label-sm tabular-nums ${tooLong ? "rounded-sm bg-secondary px-gutter-xs text-on-secondary" : "text-on-surface-variant"}`}
        >
          {usedMoves.length > 0 && <span className="text-on-surface-variant">使用済み {usedMoves.length}・</span>}
          {length}/{MAX_MOVE_NAME_LENGTH}
        </span>
      </div>
    </form>
  );
}

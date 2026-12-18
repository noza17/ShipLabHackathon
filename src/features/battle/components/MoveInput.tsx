"use client";

import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { MAX_MOVE_NAME_LENGTH, isDuplicateMove, normalizeMoveInput } from "../moveKey";
import { Icon } from "./Icon";

interface MoveInputProps {
  isMyTurn: boolean;
  sending: boolean;
  usedMoves: string[];
  error: string | null;
  /** 相手のターン中に「○○の攻撃待ち…」と出す名前。試合終了時は null */
  waitingFor: string | null;
  /** 送信に成功したら true を返す（入力欄を空にする） */
  onSubmit: (moveName: string) => Promise<boolean>;
}

/** チャットボックス風の技名入力欄 */
export function MoveInput({ isMyTurn, sending, usedMoves, error, waitingFor, onSubmit }: MoveInputProps) {
  const inputId = useId();
  const [draft, setDraft] = useState("");

  const normalized = normalizeMoveInput(draft);
  const length = normalized.length;
  const tooLong = length > MAX_MOVE_NAME_LENGTH;
  const duplicate = isDuplicateMove(normalized, usedMoves);
  const enabled = isMyTurn && !sending;
  const canSend = enabled && length > 0 && !tooLong && !duplicate;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSend) return;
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
    ? "この技名はもう使いました。別の技名を考えよう！"
    : tooLong
      ? `技名は ${MAX_MOVE_NAME_LENGTH} 文字以内にしてください。`
      : error;

  const placeholder = sending
    ? "審査中…"
    : isMyTurn
      ? "技名を叫べ！（あなたの番）"
      : waitingFor
        ? `技名を叫べ！（${waitingFor}の攻撃待ち…）`
        : "試合終了";

  return (
    <form
      onSubmit={handleSubmit}
      className="flex shrink-0 flex-col gap-gutter-xs rounded-md border-2 border-outline-variant bg-surface-container-high p-gutter-sm shadow-comic"
    >
      <div className="flex items-stretch gap-gutter-sm">
        <label htmlFor={inputId} className="sr-only">
          技名を入力
        </label>
        <div className="relative flex min-w-0 flex-1 items-center">
          <span className={`pointer-events-none absolute left-3 ${enabled ? "text-on-surface" : "text-outline"}`}>
            <Icon name="chat" />
          </span>
          <input
            id={inputId}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!enabled}
            placeholder={placeholder}
            maxLength={MAX_MOVE_NAME_LENGTH + 20}
            autoComplete="off"
            enterKeyHint="send"
            className="h-11 w-full rounded-sm border-2 border-outline-variant bg-surface-container pr-gutter-sm pl-10 font-body text-body-md text-on-surface outline-none placeholder:text-outline focus:bg-surface-container-low focus:shadow-comic-sm disabled:cursor-not-allowed disabled:opacity-80"
          />
        </div>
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
          <p className="min-w-0 truncate font-label text-label-sm text-on-surface-variant">
            ヒント: モチーフをイジると爆笑加点！
            {usedMoves.length > 0 && <span className="ml-gutter-sm">使用済み {usedMoves.length} 技</span>}
          </p>
        )}
        <span
          className={`shrink-0 font-label text-label-sm tabular-nums ${tooLong ? "rounded-sm bg-secondary px-gutter-xs text-on-secondary" : "text-on-surface-variant"}`}
        >
          {length}/{MAX_MOVE_NAME_LENGTH}
        </span>
      </div>
    </form>
  );
}

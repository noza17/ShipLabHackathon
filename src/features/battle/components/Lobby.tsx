"use client";

import { useId, useLayoutEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { joinRoom } from "../api";
import {
  LAST_NAME_KEY,
  LAST_PASSCODE_KEY,
  saveLastEntry,
  savePlayerSession,
  useStoredValue,
} from "../session";
import { Icon } from "./Icon";

const MAX_PASSCODE = 32;
const MAX_NAME = 20;

const RULES = [
  { title: "あいことばでマッチング", body: "同じあいことばを入れた 2 人が対戦。キャラは 2,026 体からランダム！" },
  { title: "技名で殴り合う", body: "AI 審査員が「面白さ」と「過激さ」をガチ採点。ウケるほど大ダメージ！" },
  { title: "毒舌は諸刃の剣", body: "ギリギリの毒舌はボーナス。一線を越えるとコンプラ違反でノーダメージ。" },
];

const inputClass =
  "w-full rounded-sm border-2 border-outline-variant bg-surface-container py-gutter-sm pr-gutter-md pl-10 font-body text-body-md text-on-surface outline-none placeholder:text-outline focus:bg-surface-container-low focus:shadow-comic-sm";

export function Lobby() {
  const router = useRouter();
  const passcodeId = useId();
  const nameId = useId();

  const lastPasscode = useStoredValue(LAST_PASSCODE_KEY);
  const lastName = useStoredValue(LAST_NAME_KEY);
  const [passcode, setPasscode] = useState<string | null>(null);
  const [playerName, setPlayerName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 画面を離れて（Activity で非表示になって）戻ったときに送信中のままにならないようにする
  useLayoutEffect(() => {
    return () => setSubmitting(false);
  }, []);

  const passcodeValue = passcode ?? lastPasscode ?? "";
  const nameValue = playerName ?? lastName ?? "";
  const trimmedPasscode = passcodeValue.normalize("NFKC").trim();
  const passcodeTooLong = trimmedPasscode.length > MAX_PASSCODE;
  const nameTooLong = nameValue.trim().length > MAX_NAME;
  const canSubmit = trimmedPasscode.length > 0 && !passcodeTooLong && !nameTooLong && !submitting;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const name = nameValue.trim();
      const res = await joinRoom(passcodeValue.trim(), name);
      savePlayerSession(res.roomId, { playerToken: res.playerToken, playerSlot: res.playerSlot });
      saveLastEntry(passcodeValue.trim(), name);
      router.push(`/room/${res.roomId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "マッチングに失敗しました。");
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-gutter-md px-gutter-md py-gutter-lg">
      {/* タイトル */}
      <header className="flex flex-col items-center gap-gutter-sm rounded-md border-2 border-outline-variant bg-surface-container p-gutter-lg text-center shadow-comic">
        <span className="rounded-sm bg-secondary px-gutter-sm py-gutter-xs font-label text-label-sm text-on-secondary">
          ON AIR · 1 VS 1
        </span>
        <h1 className="flex flex-col items-center gap-gutter-xs">
          <span className="-rotate-2 rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md font-headline text-display-lg text-on-primary-container shadow-comic">
            大喜利
          </span>
          <span className="rotate-1 font-headline text-display-lg text-on-surface">バトル</span>
        </h1>
        <p className="font-body text-body-md text-on-surface-variant">技名ひとつで、HP を削り合え。</p>
      </header>

      {/* エントリーフォーム */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-gutter-md rounded-md border-2 border-outline-variant bg-surface-container-high p-gutter-md shadow-comic"
      >
        <div className="flex items-center gap-gutter-xs border-b-2 border-outline-variant pb-gutter-sm">
          <Icon name="campaign" />
          <h2 className="font-headline text-title-md">エントリー</h2>
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label htmlFor={passcodeId} className="flex items-center justify-between font-body text-label-lg">
            <span>
              あいことば <span className="rounded-sm bg-secondary px-1 font-label text-label-sm text-on-secondary">必須</span>
            </span>
            <span className={`font-label text-label-sm tabular-nums ${passcodeTooLong ? "rounded-sm bg-secondary px-1 text-on-secondary" : "text-on-surface-variant"}`}>
              {trimmedPasscode.length} / {MAX_PASSCODE}
            </span>
          </label>
          <div className="relative flex items-center">
            <span className="absolute left-3 text-on-surface">
              <Icon name="key" />
            </span>
            <input
              id={passcodeId}
              value={passcodeValue}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="例: しっぷらぼ"
              autoComplete="off"
              className={inputClass}
            />
          </div>
          <p className="font-label text-label-sm text-on-surface-variant">相手と同じあいことばを入れてください</p>
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <label htmlFor={nameId} className="font-body text-label-lg">
            プレイヤー名 <span className="font-label text-label-sm text-on-surface-variant">（任意・{MAX_NAME} 文字まで）</span>
          </label>
          <div className="relative flex items-center">
            <span className="absolute left-3 text-on-surface">
              <Icon name="edit" />
            </span>
            <input
              id={nameId}
              value={nameValue}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="未入力なら「プレイヤー1 / 2」"
              autoComplete="nickname"
              className={inputClass}
            />
          </div>
          {nameTooLong && (
            <p className="font-label text-label-sm text-on-surface">プレイヤー名は {MAX_NAME} 文字以内にしてください。</p>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-sm border-2 border-outline-variant bg-error-container px-gutter-sm py-gutter-sm font-body text-label-lg text-on-error-container">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex items-center justify-center gap-gutter-sm rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-lg py-gutter-md text-on-primary-container shadow-comic transition-transform duration-[100ms] ease-press active:translate-x-1 active:translate-y-1 active:shadow-none disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Icon name="bolt" className="size-6" />
          <span className="font-headline text-headline-md">{submitting ? "マッチング中…" : "対戦する"}</span>
        </button>
      </form>

      {/* あそびかた */}
      <section aria-label="あそびかた" className="flex flex-col gap-gutter-sm">
        {RULES.map((rule, i) => (
          <div
            key={rule.title}
            className="flex gap-gutter-sm rounded-md border-2 border-outline-variant bg-surface-container p-gutter-sm shadow-comic-sm"
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-sm border-2 border-outline-variant bg-primary-container font-display text-headline-lg text-on-primary-container">
              {i + 1}
            </span>
            <div>
              <p className="font-headline text-title-md">{rule.title}</p>
              <p className="font-body text-label-sm text-on-surface-variant">{rule.body}</p>
            </div>
          </div>
        ))}
      </section>
    </main>
  );
}

"use client";

import { useEffect, useId, useLayoutEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { MatchMode } from "@/types/game";
import { getRandomQueueStatus, joinRandom, joinRoom } from "../api";
import {
  LAST_MODE_KEY,
  LAST_NAME_KEY,
  LAST_PASSCODE_KEY,
  saveLastEntry,
  savePlayerSession,
  useStoredValue,
} from "../session";
import { startBgm, stopBgm } from "../sound";
import { SoundToggle } from "./Effects";
import { Icon } from "./Icon";
import { LobbyBackdrop } from "./LobbyBackdrop";

const MAX_PASSCODE = 32;
const MAX_NAME = 20;
/** ランダムマッチの待機人数を取り直す間隔 */
const QUEUE_POLL_MS = 5000;

const MODES: { value: MatchMode; label: string }[] = [
  { value: "random", label: "ランダム" },
  { value: "passcode", label: "あいことば" },
];

/** 最後の 1 つ（注意点）はタイトルの右、それ以外（遊び方）はタイトルの左に置く */
const RULES = [
  { title: "相手の特徴をイジれ", body: "相手キャラの名前・見た目・モチーフをネタに、ひと言レスで攻撃。交互に言い合おう！" },
  { title: "刺さるレスほど大ダメージ", body: "AI 審査員が「面白さ」と「過激さ」を採点。うまいこと言うほど HP を削れる！" },
  { title: "煽りすぎ注意", body: "ギリギリの毒舌はボーナス。一線を越えるとコンプラ違反でノーダメージ。" },
];

const inputClass =
  "w-full rounded-sm border-2 border-outline-variant bg-surface-container py-gutter-sm pr-gutter-md pl-10 font-body text-body-md text-on-surface outline-none placeholder:text-outline focus:bg-surface-container-low focus:shadow-comic-sm";

export function Lobby() {
  const router = useRouter();
  const passcodeId = useId();
  const nameId = useId();

  const lastPasscode = useStoredValue(LAST_PASSCODE_KEY);
  const lastName = useStoredValue(LAST_NAME_KEY);
  const lastMode = useStoredValue(LAST_MODE_KEY);
  const [modeChoice, setModeChoice] = useState<MatchMode | null>(null);
  const [passcode, setPasscode] = useState<string | null>(null);
  const [playerName, setPlayerName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 画面を離れて（Activity で非表示になって）戻ったときに送信中のままにならないようにする
  useLayoutEffect(() => {
    return () => setSubmitting(false);
  }, []);

  // ホームの BGM。ブラウザの制限で、最初のタップ／キー入力から鳴り始める
  useEffect(() => {
    startBgm("lobby");
    return () => stopBgm("lobby");
  }, []);

  // 前回の方式を引き継ぐ。初めてならランダムマッチ
  const mode: MatchMode = modeChoice ?? (lastMode === "passcode" ? "passcode" : "random");
  const random = mode === "random";

  // ランダムマッチを選んでいる間だけ、待っている人数を定期的に取得する
  const [waitingCount, setWaitingCount] = useState<number | null>(null);
  useEffect(() => {
    if (!random) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const status = await getRandomQueueStatus(controller.signal);
        setWaitingCount(status.waitingCount);
      } catch {
        if (controller.signal.aborted) return;
        setWaitingCount(null);
      }
      timer = setTimeout(tick, QUEUE_POLL_MS);
    };
    void tick();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [random]);

  const passcodeValue = passcode ?? lastPasscode ?? "";
  const nameValue = playerName ?? lastName ?? "";
  const trimmedPasscode = passcodeValue.normalize("NFKC").trim();
  const passcodeTooLong = trimmedPasscode.length > MAX_PASSCODE;
  const nameTooLong = nameValue.trim().length > MAX_NAME;
  const canSubmit =
    !submitting && !nameTooLong && (random || (trimmedPasscode.length > 0 && !passcodeTooLong));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const name = nameValue.trim();
      const res = random ? await joinRandom(name) : await joinRoom(passcodeValue.trim(), name);
      savePlayerSession(res.roomId, { playerToken: res.playerToken, playerSlot: res.playerSlot });
      saveLastEntry(random ? { mode, playerName: name } : { mode, passcode: passcodeValue.trim(), playerName: name });
      router.push(`/room/${res.roomId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "マッチングに失敗しました。");
      setSubmitting(false);
    }
  }

  return (
    <>
      {/* 背景にランダムなキャラを並べる */}
      <LobbyBackdrop />
      {/* スマホ: タイトル → エントリー → ルール（縦 1 列）。375×667 でもスクロールなしの 1 画面に収める
          PC（lg 以上）: 3 列グリッド。中央にタイトルとエントリー、タイトルの左右にルールを置く */}
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-1 flex-col justify-center gap-gutter-sm px-gutter-md py-gutter-sm max-lg:gap-1.5 max-lg:py-0.5 lg:grid lg:min-h-0 lg:gap-y-gutter-md lg:py-gutter-lg lg:max-w-6xl lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)_minmax(0,1fr)] lg:content-center lg:items-stretch lg:gap-x-gutter-lg">
      {/* タイトル */}
      <header className="relative flex flex-col items-center justify-center gap-gutter-xs rounded-md border-2 border-outline-variant bg-surface-container p-gutter-md text-center shadow-comic lg:col-start-2 lg:row-start-1 lg:gap-gutter-sm lg:p-gutter-lg">
        <SoundToggle className="absolute top-gutter-sm right-gutter-sm" />
        <span className="hidden rounded-sm bg-secondary lg:inline-block px-gutter-sm py-gutter-xs font-label text-label-sm text-on-secondary">
          ON AIR · 1 VS 1
        </span>
        <h1 className="mb-gutter-xs flex flex-col items-center gap-gutter-xs">
          <span className="-rotate-2 rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md font-headline text-display-lg-mobile text-on-primary-container shadow-comic">
            レスバで決めろ！
          </span>
          <span className="mt-2 rotate-1 font-headline text-display-lg text-on-surface">イジり王！</span>
          {/* キャラ数のスタンプ。タイトルの一部として読み上げる */}
          <span className="mt-gutter-xs inline-flex -rotate-2 items-baseline gap-1 rounded-sm whitespace-nowrap border-2 border-outline-variant bg-secondary px-gutter-sm py-0.5 text-on-secondary shadow-comic-sm">
            <span className="font-headline text-label-sm md:text-label-lg">キャラ</span>
            <span className="font-display text-headline-md leading-none text-primary tabular-nums md:text-4xl">2,026</span>
            <span className="font-headline text-label-sm md:text-label-lg">体からランダム参戦！</span>
          </span>
        </h1>
        <p className="font-body text-label-sm break-keep text-on-surface-variant lg:text-body-md">
          相手の特徴をイジって、
          <wbr />
          レスバで&nbsp;HP&nbsp;を削り合え。
        </p>
      </header>

      {/* エントリーフォーム */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-gutter-sm rounded-md border-2 border-outline-variant bg-white p-gutter-sm shadow-comic lg:col-start-2 lg:row-start-2 lg:gap-gutter-md lg:p-gutter-md"
      >
        <div className="hidden items-center gap-gutter-xs border-b-2 border-outline-variant pb-gutter-sm lg:flex">
          <Icon name="campaign" />
          <h2 className="font-headline text-title-md">エントリー</h2>
        </div>

        {/* マッチング方式。選んだ方式に応じて、あいことば入力欄か待機状況を出す */}
        <div className="flex flex-col gap-gutter-xs">
          <div role="radiogroup" aria-label="マッチング方式" className="grid grid-cols-2 gap-gutter-xs">
            {MODES.map((m) => {
              const selected = mode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setModeChoice(m.value);
                    setError(null);
                  }}
                  className={`inline-flex h-9 items-center justify-center gap-gutter-xs rounded-sm border-2 border-outline-variant font-headline text-label-lg transition-transform duration-100 ease-press active:translate-x-0.5 active:translate-y-0.5 ${
                    selected ? "bg-secondary text-on-secondary shadow-none" : "bg-white text-on-surface shadow-comic-sm"
                  }`}
                >
                  <Icon name={m.value === "random" ? "bolt" : "key"} className="size-4" />
                  {m.label}
                </button>
              );
            })}
          </div>

          {random ? (
            <p
              role="status"
              className="flex min-h-[42px] items-center gap-gutter-sm rounded-sm border-2 border-dashed border-outline-variant bg-surface-container-low px-gutter-sm py-gutter-xs font-body text-label-sm text-on-surface"
            >
              <span
                className={`inline-block size-2.5 shrink-0 rounded-full border-2 border-outline-variant ${
                  waitingCount ? "animate-pulse bg-primary-container" : "bg-white"
                }`}
                aria-hidden
              />
              <span>
                {waitingCount === null
                  ? "誰かとランダムで対戦します。待機中の人がいればすぐマッチ！"
                  : waitingCount > 0
                    ? <><span className="font-headline">いま {waitingCount} 人</span>が相手を待っています。すぐ対戦できます！</>
                    : "いま待っている人はいません。あなたが待機して相手を待ちます。"}
              </span>
            </p>
          ) : (
            <>
              <label htmlFor={passcodeId} className="sr-only">
                あいことば（相手と同じ言葉）
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-3 text-on-surface">
                  <Icon name="key" />
                </span>
                <input
                  id={passcodeId}
                  value={passcodeValue}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="あいことば（例: しっぷらぼ）"
                  autoComplete="off"
                  className={inputClass.replace("pr-gutter-md", "pr-16")}
                />
                <span
                  className={`absolute right-3 font-label text-label-sm tabular-nums ${
                    passcodeTooLong ? "rounded-sm bg-secondary px-1 text-on-secondary" : "text-on-surface-variant"
                  }`}
                >
                  {trimmedPasscode.length}/{MAX_PASSCODE}
                </span>
              </div>
            </>
          )}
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
          className="inline-flex items-center justify-center gap-gutter-sm rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-lg py-gutter-md text-on-primary-container shadow-comic transition-transform duration-[100ms] ease-press active:translate-x-1 active:translate-y-1 active:shadow-none disabled:cursor-not-allowed disabled:opacity-60 max-lg:py-gutter-sm"
        >
          <Icon name="bolt" className="size-6" />
          <span className="font-headline text-headline-md">{submitting ? "マッチング中…" : random ? "ランダムで対戦" : "あいことばで対戦"}</span>
        </button>
      </form>

      {/* ルール。スマホはエントリーの下（一番下）にまっすぐ並べる。PC はタイトルの左右に置く */}
      <RuleColumn
        heading="あそびかた"
        rules={RULES.slice(0, -1)}
        start={1}
        className="lg:col-start-1 lg:row-start-1 lg:-rotate-1"
      />
      <RuleColumn
        heading="注意ポイント"
        rules={RULES.slice(-1)}
        start={RULES.length}
        className="lg:col-start-3 lg:row-start-1 lg:rotate-1"
      />

      {/* 図鑑への入口。一番下に置く */}
      <Link
        href="/zukan"
        className="inline-flex items-center justify-center gap-gutter-xs self-center rounded-sm border-2 border-outline-variant bg-white px-gutter-md py-gutter-xs font-headline text-label-lg shadow-comic-sm max-lg:py-0 transition-transform duration-[100ms] ease-press active:translate-x-0.5 active:translate-y-0.5 active:shadow-none lg:col-span-3 lg:justify-self-center lg:text-title-md"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className="size-5 shrink-0 text-on-surface"
        >
          {/* 開いたノート（黒の線画） */}
          <path d="M12 6.5C10.3 5.2 8 4.5 4 4.5v13c4 0 6.3.7 8 2" />
          <path d="M12 6.5c1.7-1.3 4-2 8-2v13c-4 0-6.3.7-8 2" />
          <path d="M12 6.5v13" />
        </svg>
        キャラ図鑑を見る（2,026 体）
      </Link>
      </main>
    </>
  );
}

/**
 * ルールカードの列。
 * スマホ: 全幅のカードをまっすぐ等間隔に並べる
 * PC: タイトルの高さの中で上下中央にそろえる
 */
function RuleColumn({
  heading,
  rules,
  start,
  className,
}: {
  heading: string;
  rules: { title: string; body: string }[];
  start: number;
  className: string;
}) {
  return (
    <section aria-label={heading} className={`flex flex-col gap-gutter-sm lg:justify-center ${className}`}>
      <h2 className="hidden self-start rounded-sm bg-secondary px-gutter-sm py-gutter-xs font-label text-label-sm text-on-secondary lg:block">
        {heading}
      </h2>
      {rules.map((rule, i) => (
        <div
          key={rule.title}
          className="flex items-center gap-gutter-sm rounded-md border-2 border-outline-variant bg-surface-container px-gutter-sm py-gutter-xs shadow-comic-sm lg:items-start lg:p-gutter-sm"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-sm border-2 border-outline-variant bg-primary-container font-display text-headline-md text-on-primary-container lg:size-10 lg:text-headline-lg">
            {start + i}
          </span>
          <div>
            <p className="font-headline text-label-lg lg:text-title-md">{rule.title}</p>
            <p className="font-body text-label-sm text-on-surface-variant">{rule.body}</p>
          </div>
        </div>
      ))}
    </section>
  );
}

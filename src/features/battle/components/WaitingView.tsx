"use client";

import type { RoomState } from "@/types/game";
import { CharacterCard } from "./CharacterCard";
import { SoundToggle } from "./Effects";
import { Icon } from "./Icon";

interface WaitingViewProps {
  room: RoomState;
  isPlayer: boolean;
  leaving: boolean;
  onCancel: () => void;
}

export function WaitingView({ room, isPlayer, leaving, onCancel }: WaitingViewProps) {
  const me = room.players.p1;
  const random = room.passcode === null;

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-gutter-md px-gutter-md py-gutter-md md:max-w-2xl lg:py-gutter-lg">
      <header className="flex flex-col gap-gutter-sm rounded-md border-2 border-outline-variant bg-surface-container p-gutter-sm shadow-comic">
        <div className="flex items-center justify-between gap-gutter-sm">
          <span className="font-label text-label-sm text-on-surface-variant uppercase">STANDBY</span>
          <span className="flex min-w-0 items-center gap-gutter-xs">
            <SoundToggle />
            <span className="inline-flex h-10 min-w-0 items-center gap-gutter-xs rounded-sm border-2 border-outline-variant bg-white px-gutter-sm shadow-comic-sm">
              <Icon name={random ? "bolt" : "key"} />
              <span className="truncate font-body text-label-lg">{room.passcode ?? "ランダムマッチ"}</span>
            </span>
          </span>
        </div>
        <div className="flex items-center gap-gutter-xs rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-sm py-gutter-xs text-on-primary-container" role="status">
          <span className="inline-block size-2 animate-pulse rounded-full bg-secondary" aria-hidden />
          <span className="font-headline text-label-lg">{random ? "対戦相手をさがしています…" : "対戦相手を待っています…"}</span>
        </div>
      </header>

      <section className="grid grid-cols-2 items-stretch gap-gutter-sm">
        <CharacterCard player={me} hp={me.currentHp} tag={isPlayer ? "あなた" : "P1"} />
        <article className="flex flex-col items-center justify-center gap-gutter-sm rounded-md border-2 border-dashed border-outline-variant bg-surface-container-low p-gutter-sm text-center">
          <span className="flex size-14 items-center justify-center rounded-full border-2 border-outline-variant bg-surface-container font-display text-headline-lg shadow-comic-sm">
            ?
          </span>
          <p className="font-headline text-title-md">あいて募集中</p>
          <div className="flex gap-gutter-xs" aria-hidden>
            {[0, 200, 400].map((delay) => (
              <span
                key={delay}
                className="size-2.5 animate-bounce rounded-full border-2 border-outline-variant bg-primary-container"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </div>
        </article>
      </section>

      <section className="flex flex-col gap-gutter-xs rounded-md border-2 border-outline-variant bg-white p-gutter-md shadow-comic">
        {random ? (
          <>
            <p className="font-body text-body-md">ランダムマッチで相手をさがしています。見つかると自動でバトルが始まります。</p>
            <p className="font-label text-label-sm text-on-surface-variant">
              この画面を開いたままお待ちください（閉じると待機から外れます）。待機ルームは 15 分で消えます。
            </p>
          </>
        ) : (
          <>
            <p className="font-body text-body-md">
              相手に同じあいことば「<span className="font-headline">{room.passcode}</span>」を入力してもらってください。
            </p>
            <p className="font-label text-label-sm text-on-surface-variant">待機ルームは 15 分で消えます。</p>
          </>
        )}
      </section>

      {isPlayer && (
        <button
          type="button"
          onClick={onCancel}
          disabled={leaving}
          className="self-center rounded-sm border-2 border-outline-variant bg-surface-container px-gutter-lg py-gutter-sm font-body text-label-lg shadow-comic-sm transition-transform duration-[100ms] ease-press active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-60"
        >
          {leaving ? "キャンセル中…" : "キャンセルしてもどる"}
        </button>
      )}
    </main>
  );
}

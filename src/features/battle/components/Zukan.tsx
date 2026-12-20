"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Character, CharacterTier } from "@/types/game";
import { MAX_TIER_STARS, TIER_META, formatNumber } from "../display";

const TIERS: CharacterTier[] = ["コモン", "レア", "エピック", "レジェンダリー"];
const PAGE_SIZE = 60;

/** 一覧用の軽いサムネイル（scripts/make-thumbs.mjs で作る）。配信元を変えるときは NEXT_PUBLIC_THUMB_BASE_URL */
const THUMB_BASE = (process.env.NEXT_PUBLIC_THUMB_BASE_URL || "/character-thumbs").replace(/\/+$/, "");
const thumbUrl = (c: Character) => `${THUMB_BASE}/${c.image}`;

type TierFilter = CharacterTier | "all";

export function Zukan({ characters }: { characters: Character[] }) {
  const [tier, setTier] = useState<TierFilter>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<Character | null>(null);
  const deferredQuery = useDeferredValue(query);

  const counts = useMemo(() => {
    const map = new Map<CharacterTier, number>();
    for (const c of characters) map.set(c.tier, (map.get(c.tier) ?? 0) + 1);
    return map;
  }, [characters]);

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return characters.filter((c) => {
      if (tier !== "all" && c.tier !== tier) return false;
      return !q || `${c.name} ${c.motif}`.toLowerCase().includes(q);
    });
  }, [characters, tier, deferredQuery]);

  const shown = filtered.slice(0, limit);
  const chip = (active: boolean) =>
    `rounded-full border-2 border-outline-variant px-gutter-sm py-0.5 font-headline text-label-lg shadow-comic-sm transition-colors ${
      active ? "bg-secondary text-on-secondary" : "bg-white text-on-surface hover:bg-primary-container"
    }`;

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-gutter-md px-gutter-md py-gutter-md lg:py-gutter-lg">
      <header className="flex flex-col gap-gutter-sm rounded-md border-2 border-outline-variant bg-white p-gutter-md shadow-comic">
        <div className="flex items-center justify-between gap-gutter-sm">
          <h1 className="font-display text-display-lg-mobile leading-none md:text-display-lg">
            キャラ<span className="bg-primary-container px-gutter-xs">図鑑</span>
          </h1>
          <Link
            href="/"
            className="shrink-0 rounded-sm border-2 border-outline-variant bg-surface-container px-gutter-md py-gutter-xs font-headline text-label-lg shadow-comic-sm"
          >
            ← ロビーへ
          </Link>
        </div>
        <p className="font-body text-label-lg text-on-surface-variant">
          バトルに登場する {formatNumber(characters.length)} 体すべてのキャラ。名前やモチーフで探して、イジりのネタを仕込もう！
        </p>

        <label className="relative block">
          <span className="sr-only">キャラを検索</span>
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE_SIZE);
            }}
            placeholder="名前・モチーフで検索（例: 炊飯器）"
            className="w-full rounded-sm border-2 border-outline-variant bg-white px-gutter-md py-gutter-sm font-body text-body-md outline-none focus:bg-surface-container-high"
          />
        </label>

        <div role="radiogroup" aria-label="レア度" className="flex flex-wrap gap-gutter-xs">
          {(["all", ...TIERS] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={tier === t}
              onClick={() => {
                setTier(t);
                setLimit(PAGE_SIZE);
              }}
              className={chip(tier === t)}
            >
              {t === "all" ? `すべて ${formatNumber(characters.length)}` : `${t} ${formatNumber(counts.get(t) ?? 0)}`}
            </button>
          ))}
        </div>
      </header>

      <p role="status" className="font-label text-label-sm text-on-surface-variant">
        {formatNumber(filtered.length)} 体が見つかりました
      </p>

      {filtered.length === 0 ? (
        <p className="rounded-md border-2 border-outline-variant bg-white p-gutter-lg text-center font-headline text-title-md shadow-comic-sm">
          そのキャラはいません。別のことばで探してみよう
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-gutter-sm sm:grid-cols-3 md:grid-cols-4 md:gap-gutter-md lg:grid-cols-5">
          {shown.map((c) => (
            <CharacterTile key={c.id} character={c} onOpen={() => setSelected(c)} />
          ))}
        </ul>
      )}

      {shown.length < filtered.length && (
        <button
          type="button"
          onClick={() => setLimit((n) => n + PAGE_SIZE)}
          className="mx-auto rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-lg py-gutter-sm font-headline text-title-md shadow-comic active:translate-y-0.5"
        >
          もっと見る（残り {formatNumber(filtered.length - shown.length)} 体）
        </button>
      )}

      {selected && <CharacterModal character={selected} onClose={() => setSelected(null)} />}
    </main>
  );
}

function TierBadge({ character: c, large = false }: { character: Character; large?: boolean }) {
  const meta = TIER_META[c.tier];
  const size = large ? "text-label-lg" : "text-label-sm";
  return (
    <span
      aria-label={`${c.tier}（星${meta.stars}）`}
      className={`inline-flex w-fit items-center gap-gutter-xs rounded-sm border border-outline-variant px-gutter-xs ${meta.badge}`}
    >
      <span aria-hidden className={`font-body ${size}`}>
        {c.tier}
      </span>
      <span aria-hidden className={`font-body leading-none tracking-tighter ${size}`}>
        {"★".repeat(meta.stars)}
        <span className="opacity-30">{"★".repeat(MAX_TIER_STARS - meta.stars)}</span>
      </span>
    </span>
  );
}

/** カードだけを大きく出すモーダル。Esc・背景タップ・× で閉じる（native dialog なのでフォーカスも閉じ込められる） */
function CharacterModal({ character: c, onClose }: { character: Character; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={`${c.name}の詳細`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
      className="m-auto max-h-dvh w-full max-w-sm overflow-visible bg-transparent p-gutter-md backdrop:bg-secondary/70 md:max-w-md"
    >
      <article className="relative flex animate-pop-in flex-col gap-gutter-sm rounded-md border-2 border-outline-variant bg-white p-gutter-sm shadow-comic-lg md:p-gutter-md">
        <button
          type="button"
          onClick={() => ref.current?.close()}
          aria-label="閉じる"
          className="absolute -top-3 -right-3 z-10 grid size-9 place-items-center rounded-full border-2 border-outline-variant bg-primary-container shadow-comic-sm"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden className="size-4">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
        <div className="relative aspect-3/4 max-h-[60dvh] w-full overflow-hidden rounded-sm border-2 border-outline-variant bg-surface-container-low">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={c.imageUrl}
            alt={c.name}
            width={384}
            height={683}
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover object-[center_15%]"
          />
          <span className="absolute top-1 left-1 rounded-sm bg-secondary px-1 font-label text-label-sm text-on-secondary">
            No.{String(c.id).padStart(4, "0")}
          </span>
        </div>
        <TierBadge character={c} large />
        <h2 className="font-headline text-headline-md leading-tight break-keep wrap-anywhere text-on-surface">{c.name}</h2>
        <dl className="flex items-center justify-between gap-gutter-sm font-label text-label-lg text-on-surface-variant">
          <div className="flex min-w-0 items-center gap-gutter-xs">
            <dt>モチーフ</dt>
            <dd className="min-w-0 truncate font-headline text-on-surface">{c.motif}</dd>
          </div>
          <div className="flex shrink-0 items-center gap-gutter-xs">
            <dt>HP</dt>
            <dd className="font-headline text-title-md text-on-surface tabular-nums">{formatNumber(c.hp)}</dd>
          </div>
        </dl>
      </article>
    </dialog>
  );
}

function CharacterTile({ character: c, onOpen }: { character: Character; onOpen: () => void }) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${c.name}の詳細を見る`}
        className="flex h-full w-full min-w-0 cursor-pointer flex-col gap-gutter-xs rounded-md border-2 border-outline-variant bg-white p-gutter-xs text-left shadow-comic-sm transition-transform duration-[100ms] ease-press hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none">
      <div className="relative aspect-3/4 overflow-hidden rounded-sm border-2 border-outline-variant bg-surface-container-low">
        {/* 配信元は NEXT_PUBLIC_IMAGE_BASE_URL で変わるため素の img を使う（画像は最適化済み WebP） */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={thumbUrl(c)}
          // サムネイルが無い環境では元画像にフォールバックする
          onError={(e) => {
            if (e.currentTarget.src !== new URL(c.imageUrl, location.href).href) e.currentTarget.src = c.imageUrl;
          }}
          alt={c.name}
          width={200}
          height={356}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover object-[center_15%]"
        />
        <span className="absolute top-1 left-1 rounded-sm bg-secondary px-1 font-label text-label-sm text-on-secondary">
          No.{String(c.id).padStart(4, "0")}
        </span>
      </div>
      <TierBadge character={c} />
      <h2 className="font-headline text-label-lg leading-tight break-keep wrap-anywhere text-on-surface md:text-title-md">{c.name}</h2>
      <p className="flex items-center justify-between gap-gutter-xs font-label text-label-sm text-on-surface-variant">
        <span className="min-w-0 truncate">{c.motif}</span>
        <span className="shrink-0 tabular-nums">HP {formatNumber(c.hp)}</span>
      </p>
      </button>
    </li>
  );
}

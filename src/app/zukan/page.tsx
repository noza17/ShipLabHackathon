import type { Metadata } from "next";
import { Zukan } from "@/features/battle/components/Zukan";
import { queryCharacters } from "@/lib/characters";
import type { Character } from "@/types/game";

export const metadata: Metadata = {
  title: "キャラ図鑑 | イジりレスバトル",
  description: "バトルに登場する 2,026 体すべてのキャラを見られる図鑑。",
};

/** 全キャラを集める（queryCharacters は 1 回 100 件まで）。静的ページなのでビルド時に 1 度だけ実行される */
function loadAll(): Character[] {
  const all: Character[] = [];
  for (let page = 1; ; page += 1) {
    const { items, total } = queryCharacters({ page, limit: 100 });
    all.push(...items);
    if (all.length >= total || items.length === 0) break;
  }
  return all;
}

export default function ZukanPage() {
  return <Zukan characters={loadAll()} />;
}

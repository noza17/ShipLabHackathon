import { randomInt } from "node:crypto";
import rawCharacters from "@/data/characters.json";
import type { Character, CharacterRecord, CharacterTier } from "@/types/game";

const VALID_TIERS: ReadonlySet<string> = new Set([
  "コモン",
  "レア",
  "エピック",
  "レジェンダリー",
]);

const records = rawCharacters as CharacterRecord[];
const recordById = new Map<number, CharacterRecord>(records.map((c) => [c.id, c]));

export function resolveImageUrl(image: string): string {
  const base = (process.env.NEXT_PUBLIC_IMAGE_BASE_URL || "/character-images")
    .trim()
    .replace(/\/+$/, "");
  return `${base}/${image}`;
}

function hydrate(record: CharacterRecord): Character {
  return {
    ...record,
    imageUrl: resolveImageUrl(record.image),
  };
}

export function getCharacterCount(): number {
  return records.length;
}

export function getCharacterById(id: number): Character | null {
  const rec = recordById.get(id);
  return rec ? hydrate(rec) : null;
}

export function pickRandomCharacter(excludeIds: number[] = []): Character {
  const exclude = new Set(excludeIds);
  if (exclude.size >= records.length) {
    throw new Error("No available characters left to pick.");
  }

  for (let attempts = 0; attempts < 32; attempts += 1) {
    const candidate = records[randomInt(0, records.length)];
    if (!exclude.has(candidate.id)) {
      return hydrate(candidate);
    }
  }

  const remaining = records.filter((c) => !exclude.has(c.id));
  return hydrate(remaining[randomInt(0, remaining.length)]);
}

export interface CharacterQueryOptions {
  tier?: string | null;
  motif?: string | null;
  q?: string | null;
  page?: number;
  limit?: number;
}

export function isValidTier(value: string): value is CharacterTier {
  return VALID_TIERS.has(value);
}

export function queryCharacters(options: CharacterQueryOptions): {
  total: number;
  page: number;
  limit: number;
  items: Character[];
} {
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 20)));
  const tier = options.tier?.trim() || null;
  const motif = options.motif?.trim() || null;
  const q = options.q?.trim().toLowerCase() || null;

  const filtered = records.filter((c) => {
    if (tier && c.tier !== tier) return false;
    if (motif && c.motif !== motif) return false;
    if (q) {
      const hay = `${c.name} ${c.motif} ${c.tier}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit).map(hydrate);

  return {
    total: filtered.length,
    page,
    limit,
    items,
  };
}

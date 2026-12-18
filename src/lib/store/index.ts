import type { StorageProviderType } from "@/types/game";
import { MemoryRoomStore } from "./memory";
import { UpstashRedisRoomStore, resolveRedisCredentials } from "./redis";
import type { RoomStore } from "./types";

const memoryStore = new MemoryRoomStore();
const redisStore = new UpstashRedisRoomStore();

let warnedVercelMemory = false;

export function getActiveStorageProviderType(): StorageProviderType {
  const configured = (process.env.STORAGE_PROVIDER || "").trim().toLowerCase();
  if (configured === "redis") return "redis";
  if (configured === "memory") return "memory";

  if (resolveRedisCredentials()) {
    return "redis";
  }
  return "memory";
}

export function getStorageWarnings(): string[] {
  const warnings: string[] = [];
  const provider = getActiveStorageProviderType();
  const isVercel = process.env.VERCEL === "1";

  if (isVercel && provider === "memory") {
    warnings.push(
      "Vercel 環境で memory ストアが選択されています。複数インスタンス間でマッチングやルーム状態が共有されないため、UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN（または KV_REST_API_URL / KV_REST_API_TOKEN）を設定してください。",
    );
  }
  if (provider === "redis" && !resolveRedisCredentials()) {
    warnings.push(
      "STORAGE_PROVIDER=redis ですが Redis 接続環境変数が未設定です。",
    );
  }

  return warnings;
}

export function getRoomStore(): RoomStore {
  const provider = getActiveStorageProviderType();
  if (provider === "memory" && process.env.VERCEL === "1" && !warnedVercelMemory) {
    warnedVercelMemory = true;
    console.warn(
      "[Store] WARNING: Using in-memory RoomStore on Vercel. Rooms will not be shared across serverless instances. Configure UPSTASH_REDIS_REST_URL/TOKEN or KV_REST_API_URL/TOKEN.",
    );
  }
  return provider === "redis" ? redisStore : memoryStore;
}

export { resolveRedisCredentials };
export type { RoomStore };

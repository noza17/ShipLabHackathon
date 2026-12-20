import { ApiError } from "@/lib/errors";
import type { StorageProviderType } from "@/types/game";
import { MemoryRoomStore } from "./memory";
import { UpstashRedisRoomStore, resolveRedisCredentials } from "./redis";
import type { RoomStore } from "./types";

const memoryStore = new MemoryRoomStore();
const redisStore = new UpstashRedisRoomStore();

let warnedVercelMemory = false;

function isVercelProduction(): boolean {
  return process.env.VERCEL === "1" && process.env.VERCEL_ENV === "production";
}

export function getActiveStorageProviderType(): StorageProviderType {
  const configured = (process.env.STORAGE_PROVIDER || "").trim().toLowerCase();
  if (configured === "redis") return "redis";
  if (configured === "memory") return "memory";

  if (resolveRedisCredentials()) {
    return "redis";
  }

  // Vercel 本番環境で明示指定なく Redis 未設定の場合はサイレントな memory フォールバックを禁止し redis 扱いで fail-fast させる
  if (isVercelProduction()) {
    return "redis";
  }

  return "memory";
}

export function getStorageWarnings(): string[] {
  const warnings: string[] = [];
  const configured = (process.env.STORAGE_PROVIDER || "").trim().toLowerCase();
  const provider = getActiveStorageProviderType();
  const creds = resolveRedisCredentials();
  const isVercel = process.env.VERCEL === "1";
  const hasTcpRedisOnly = Boolean(process.env.REDIS_URL?.trim()) && !creds;

  if (isVercel && configured === "memory" && creds) {
    warnings.push(
      "Vercel 環境で STORAGE_PROVIDER=memory が明示されているため、設定済みの Redis 接続情報が無視されています。環境変数 STORAGE_PROVIDER を削除するか redis に変更してください。",
    );
  } else if (isVercel && provider === "memory") {
    warnings.push(
      "Vercel 環境で memory ストアが選択されています。複数インスタンス間でマッチングやルーム状態が共有されないため、UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN（または KV_REST_API_URL / KV_REST_API_TOKEN）を設定してください。",
    );
  }

  if (provider === "redis" && !creds) {
    warnings.push(
      hasTcpRedisOnly
        ? "REDIS_URL（TCP接続用）のみが設定されています。Vercel サーバーレスでは Upstash REST 用の UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN（または KV_REST_API_URL / KV_REST_API_TOKEN）を設定してください。"
        : "Redis ストアが選択されていますが、UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN（または KV_REST_API_URL / KV_REST_API_TOKEN）が未設定です。",
    );
  }

  return warnings;
}

export function getRoomStore(): RoomStore {
  const provider = getActiveStorageProviderType();
  if (provider === "redis" && !resolveRedisCredentials()) {
    throw new ApiError(
      503,
      "REDIS_NOT_CONFIGURED",
      "Vercel 本番環境では複数インスタンス間でルーム状態を共有するため Redis REST 設定（UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN または KV_REST_API_URL / KV_REST_API_TOKEN）が必要です。",
    );
  }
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

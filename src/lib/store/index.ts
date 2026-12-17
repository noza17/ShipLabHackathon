import type { StorageProviderType } from "@/types/game";
import { MemoryRoomStore } from "./memory";
import { UpstashRedisRoomStore } from "./redis";
import type { RoomStore } from "./types";

const memoryStore = new MemoryRoomStore();
const redisStore = new UpstashRedisRoomStore();

export function getActiveStorageProviderType(): StorageProviderType {
  const configured = (process.env.STORAGE_PROVIDER || "").trim().toLowerCase();
  if (configured === "redis") return "redis";
  if (configured === "memory") return "memory";

  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    return "redis";
  }
  return "memory";
}

export function getRoomStore(): RoomStore {
  return getActiveStorageProviderType() === "redis" ? redisStore : memoryStore;
}

export type { RoomStore };

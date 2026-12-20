import { randomBytes } from "node:crypto";
import { ApiError } from "@/lib/errors";
import type { StoredRoom } from "@/types/game";
import type { RoomStore } from "./types";

const WAITING_TTL_SEC = 15 * 60; // 15 minutes
const ROOM_TTL_SEC = 2 * 60 * 60; // 2 hours
const DEFAULT_REDIS_TIMEOUT_MS = 5000;

export interface RedisCredentials {
  url: string;
  token: string;
  source: "UPSTASH_REDIS_REST" | "KV_REST_API";
}

/**
 * Upstash Redis REST / Vercel KV の認証情報を解決する。
 * Vercel Marketplace 経由で Upstash Redis を連携した場合、
 * UPSTASH_REDIS_REST_* または KV_REST_API_* のどちらで付与されても自動認識する。
 */
export function resolveRedisCredentials(): RedisCredentials | null {
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, "");
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) {
    return { url: upstashUrl, token: upstashToken, source: "UPSTASH_REDIS_REST" };
  }

  const kvUrl = process.env.KV_REST_API_URL?.trim().replace(/\/+$/, "");
  const kvToken = process.env.KV_REST_API_TOKEN?.trim();
  if (kvUrl && kvToken) {
    return { url: kvUrl, token: kvToken, source: "KV_REST_API" };
  }

  return null;
}

function getRedisTimeoutMs(): number {
  const parsed = Number.parseInt(process.env.REDIS_TIMEOUT_MS || "", 10);
  if (Number.isFinite(parsed) && parsed >= 500) return parsed;
  return DEFAULT_REDIS_TIMEOUT_MS;
}

const COMPARE_AND_DELETE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const UPSERT_RANDOM_QUEUE_LUA = `
redis.call("ZADD", KEYS[1], ARGV[1], ARGV[2])
redis.call("EXPIRE", KEYS[1], ARGV[3])
return 1
`;

const LIST_ACTIVE_RANDOM_QUEUE_LUA = `
redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", "(" .. ARGV[1])
return redis.call("ZRANGEBYSCORE", KEYS[1], ARGV[1], "+inf", "LIMIT", 0, ARGV[2])
`;

export class UpstashRedisRoomStore implements RoomStore {
  readonly providerType = "redis" as const;

  private getConfig(): RedisCredentials {
    const creds = resolveRedisCredentials();
    if (!creds) {
      throw new ApiError(
        503,
        "REDIS_NOT_CONFIGURED",
        "UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN（または KV_REST_API_URL / KV_REST_API_TOKEN）が未設定です。",
      );
    }
    return creds;
  }

  private async command<T = unknown>(args: Array<string | number>): Promise<T> {
    const { url, token } = this.getConfig();
    const controller = new AbortController();
    const timeoutMs = getRedisTimeoutMs();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(args),
        cache: "no-store",
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new ApiError(502, "STORE_ERROR", `Redis RESTエラー (HTTP ${res.status})`);
      }

      const payload = (await res.json()) as { result?: T; error?: string };
      if (payload.error) {
        throw new ApiError(502, "STORE_ERROR", `Redisコマンドエラー: ${payload.error}`);
      }
      return payload.result as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ApiError(504, "STORE_TIMEOUT", "Redis への接続がタイムアウトしました。");
      }
      throw new ApiError(502, "STORE_ERROR", "Redis への通信に失敗しました。");
    } finally {
      clearTimeout(timer);
    }
  }

  /** Upstash REST /pipeline を用いて複数コマンドを単一 HTTP 往復で実行（CROSSSLOT 回避） */
  private async pipeline<T = unknown>(commands: Array<Array<string | number>>): Promise<T[]> {
    if (commands.length === 0) return [];
    const { url, token } = this.getConfig();
    const controller = new AbortController();
    const timeoutMs = getRedisTimeoutMs();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${url}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(commands),
        cache: "no-store",
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new ApiError(502, "STORE_ERROR", `Redis RESTパイプラインエラー (HTTP ${res.status})`);
      }

      const payloads = (await res.json()) as Array<{ result?: T; error?: string }>;
      if (!Array.isArray(payloads)) {
        throw new ApiError(502, "STORE_ERROR", "Redis パイプライン応答形式が不正です。");
      }
      return payloads.map((payload) => {
        if (payload?.error) {
          throw new ApiError(502, "STORE_ERROR", `Redisコマンドエラー: ${payload.error}`);
        }
        return payload.result as T;
      });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ApiError(504, "STORE_TIMEOUT", "Redis への接続がタイムアウトしました。");
      }
      throw new ApiError(502, "STORE_ERROR", "Redis への通信に失敗しました。");
    } finally {
      clearTimeout(timer);
    }
  }

  private roomKey(roomId: string): string {
    return `shiplab:room:${roomId}`;
  }

  private waitingKey(normalizedPasscode: string): string {
    return `shiplab:wait:${normalizedPasscode}`;
  }

  private randomQueueKey(): string {
    return "shiplab:random:queue";
  }

  private lockKey(key: string): string {
    return `shiplab:lock:${key}`;
  }

  async getRoom(roomId: string): Promise<StoredRoom | null> {
    const raw = await this.command<string | null>(["GET", this.roomKey(roomId)]);
    if (!raw) return null;
    return JSON.parse(raw) as StoredRoom;
  }

  async getRooms(roomIds: string[]): Promise<Array<StoredRoom | null>> {
    if (roomIds.length === 0) return [];
    if (roomIds.length === 1) {
      return [await this.getRoom(roomIds[0])];
    }
    const rawList = await this.pipeline<string | null>(
      roomIds.map((id) => ["GET", this.roomKey(id)]),
    );
    return rawList.map((raw) => (raw ? (JSON.parse(raw) as StoredRoom) : null));
  }

  async saveRoom(room: StoredRoom): Promise<void> {
    const ttl = room.status === "WAITING" ? WAITING_TTL_SEC : ROOM_TTL_SEC;
    await this.command(["SET", this.roomKey(room.roomId), JSON.stringify(room), "EX", ttl]);
  }

  async getWaitingRoomId(normalizedPasscode: string): Promise<string | null> {
    const result = await this.command<string | null>(["GET", this.waitingKey(normalizedPasscode)]);
    return result || null;
  }

  async setWaitingRoomId(normalizedPasscode: string, roomId: string): Promise<void> {
    await this.command([
      "SET",
      this.waitingKey(normalizedPasscode),
      roomId,
      "EX",
      WAITING_TTL_SEC,
    ]);
  }

  async clearWaitingRoomId(normalizedPasscode: string, expectedRoomId: string): Promise<void> {
    await this.command([
      "EVAL",
      COMPARE_AND_DELETE_LUA,
      1,
      this.waitingKey(normalizedPasscode),
      expectedRoomId,
    ]);
  }

  async upsertRandomWaitingRoom(roomId: string, nowMs: number): Promise<void> {
    await this.command([
      "EVAL",
      UPSERT_RANDOM_QUEUE_LUA,
      1,
      this.randomQueueKey(),
      String(nowMs),
      roomId,
      String(WAITING_TTL_SEC),
    ]);
  }

  async removeRandomWaitingRoom(roomId: string): Promise<void> {
    await this.command(["ZREM", this.randomQueueKey(), roomId]);
  }

  async removeRandomWaitingRooms(roomIds: string[]): Promise<void> {
    if (roomIds.length === 0) return;
    await this.command(["ZREM", this.randomQueueKey(), ...roomIds]);
  }

  async listActiveRandomWaitingRoomIds(minHeartbeatMs: number, limit = 50): Promise<string[]> {
    const result = await this.command<string[] | null>([
      "EVAL",
      LIST_ACTIVE_RANDOM_QUEUE_LUA,
      1,
      this.randomQueueKey(),
      String(minHeartbeatMs),
      String(limit),
    ]);
    return Array.isArray(result) ? result : [];
  }

  async acquireLock(key: string, ttlMs: number): Promise<string | null> {
    const token = randomBytes(12).toString("hex");
    const result = await this.command<string | null>([
      "SET",
      this.lockKey(key),
      token,
      "PX",
      ttlMs,
      "NX",
    ]);
    return result === "OK" ? token : null;
  }

  async releaseLock(key: string, token: string): Promise<void> {
    await this.command(["EVAL", COMPARE_AND_DELETE_LUA, 1, this.lockKey(key), token]);
  }
}

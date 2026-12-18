import { randomBytes } from "node:crypto";
import { ApiError } from "@/lib/errors";
import type { StoredRoom } from "@/types/game";
import type { RoomStore } from "./types";

const WAITING_TTL_SEC = 15 * 60; // 15 minutes
const ROOM_TTL_SEC = 2 * 60 * 60; // 2 hours

const COMPARE_AND_DELETE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export class UpstashRedisRoomStore implements RoomStore {
  readonly providerType = "redis" as const;

  private getConfig(): { url: string; token: string } {
    const url = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, "");
    const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (!url || !token) {
      throw new ApiError(
        503,
        "REDIS_NOT_CONFIGURED",
        "UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN が未設定です。",
      );
    }
    return { url, token };
  }

  private async command<T = unknown>(args: Array<string | number>): Promise<T> {
    const { url, token } = this.getConfig();
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      cache: "no-store",
    });

    if (!res.ok) {
      throw new ApiError(502, "STORE_ERROR", `Redis RESTエラー (HTTP ${res.status})`);
    }

    const payload = (await res.json()) as { result?: T; error?: string };
    if (payload.error) {
      throw new ApiError(502, "STORE_ERROR", `Redisコマンドエラー: ${payload.error}`);
    }
    return payload.result as T;
  }

  private roomKey(roomId: string): string {
    return `shiplab:room:${roomId}`;
  }

  private waitingKey(normalizedPasscode: string): string {
    return `shiplab:wait:${normalizedPasscode}`;
  }

  private lockKey(key: string): string {
    return `shiplab:lock:${key}`;
  }

  async getRoom(roomId: string): Promise<StoredRoom | null> {
    const raw = await this.command<string | null>(["GET", this.roomKey(roomId)]);
    if (!raw) return null;
    return JSON.parse(raw) as StoredRoom;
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

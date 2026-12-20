import { randomBytes } from "node:crypto";
import type { StoredRoom } from "@/types/game";
import type { RoomStore } from "./types";

const WAITING_TTL_MS = 15 * 60 * 1000; // 15 minutes
const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

interface ExpiringEntry<T> {
  value: T;
  expiresAt: number;
}

interface MemoryStoreState {
  rooms: Map<string, ExpiringEntry<StoredRoom>>;
  waitingByPasscode: Map<string, ExpiringEntry<string>>;
  randomWaiting: Map<string, number>;
  locks: Map<string, ExpiringEntry<string>>;
}

declare global {
  var __SHIPLAB_MEMORY_STORE__: MemoryStoreState | undefined;
}

function getState(): MemoryStoreState {
  if (!globalThis.__SHIPLAB_MEMORY_STORE__) {
    globalThis.__SHIPLAB_MEMORY_STORE__ = {
      rooms: new Map(),
      waitingByPasscode: new Map(),
      randomWaiting: new Map(),
      locks: new Map(),
    };
  } else if (!globalThis.__SHIPLAB_MEMORY_STORE__.randomWaiting) {
    globalThis.__SHIPLAB_MEMORY_STORE__.randomWaiting = new Map();
  }
  return globalThis.__SHIPLAB_MEMORY_STORE__;
}

function cloneRoom(room: StoredRoom): StoredRoom {
  return structuredClone(room);
}

export class MemoryRoomStore implements RoomStore {
  readonly providerType = "memory" as const;

  private sweepExpired(now: number): void {
    const state = getState();
    for (const [k, entry] of state.rooms.entries()) {
      if (entry.expiresAt <= now) state.rooms.delete(k);
    }
    for (const [k, entry] of state.waitingByPasscode.entries()) {
      if (entry.expiresAt <= now) state.waitingByPasscode.delete(k);
    }
    for (const [roomId, heartbeatMs] of state.randomWaiting.entries()) {
      if (now - heartbeatMs >= WAITING_TTL_MS || !state.rooms.has(roomId)) {
        state.randomWaiting.delete(roomId);
      }
    }
    for (const [k, entry] of state.locks.entries()) {
      if (entry.expiresAt <= now) state.locks.delete(k);
    }
  }

  async getRoom(roomId: string): Promise<StoredRoom | null> {
    const now = Date.now();
    const state = getState();
    const entry = state.rooms.get(roomId);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      state.rooms.delete(roomId);
      return null;
    }
    return cloneRoom(entry.value);
  }

  async getRooms(roomIds: string[]): Promise<Array<StoredRoom | null>> {
    if (roomIds.length === 0) return [];
    const results: Array<StoredRoom | null> = [];
    for (const roomId of roomIds) {
      results.push(await this.getRoom(roomId));
    }
    return results;
  }

  async saveRoom(room: StoredRoom): Promise<void> {
    const now = Date.now();
    this.sweepExpired(now);
    const ttl = room.status === "WAITING" ? WAITING_TTL_MS : ROOM_TTL_MS;
    getState().rooms.set(room.roomId, {
      value: cloneRoom(room),
      expiresAt: now + ttl,
    });
  }

  async getWaitingRoomId(normalizedPasscode: string): Promise<string | null> {
    const now = Date.now();
    const state = getState();
    const entry = state.waitingByPasscode.get(normalizedPasscode);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      state.waitingByPasscode.delete(normalizedPasscode);
      return null;
    }
    return entry.value;
  }

  async setWaitingRoomId(normalizedPasscode: string, roomId: string): Promise<void> {
    const now = Date.now();
    getState().waitingByPasscode.set(normalizedPasscode, {
      value: roomId,
      expiresAt: now + WAITING_TTL_MS,
    });
  }

  async clearWaitingRoomId(normalizedPasscode: string, expectedRoomId: string): Promise<void> {
    const state = getState();
    const entry = state.waitingByPasscode.get(normalizedPasscode);
    if (entry && entry.value === expectedRoomId) {
      state.waitingByPasscode.delete(normalizedPasscode);
    }
  }

  async upsertRandomWaitingRoom(roomId: string, nowMs: number): Promise<void> {
    getState().randomWaiting.set(roomId, nowMs);
  }

  async removeRandomWaitingRoom(roomId: string): Promise<void> {
    getState().randomWaiting.delete(roomId);
  }

  async removeRandomWaitingRooms(roomIds: string[]): Promise<void> {
    const map = getState().randomWaiting;
    for (const roomId of roomIds) {
      map.delete(roomId);
    }
  }

  async listActiveRandomWaitingRoomIds(minHeartbeatMs: number, limit = 50): Promise<string[]> {
    const state = getState();
    const active: Array<[string, number]> = [];
    for (const [roomId, heartbeatMs] of state.randomWaiting.entries()) {
      if (heartbeatMs < minHeartbeatMs) {
        state.randomWaiting.delete(roomId);
      } else {
        active.push([roomId, heartbeatMs]);
      }
    }
    active.sort((a, b) => a[1] - b[1]);
    return active.slice(0, limit).map(([roomId]) => roomId);
  }

  async acquireLock(key: string, ttlMs: number): Promise<string | null> {
    const now = Date.now();
    const state = getState();
    const existing = state.locks.get(key);
    if (existing && existing.expiresAt > now) {
      return null;
    }
    const token = randomBytes(12).toString("hex");
    state.locks.set(key, {
      value: token,
      expiresAt: now + ttlMs,
    });
    return token;
  }

  async releaseLock(key: string, token: string): Promise<void> {
    const state = getState();
    const existing = state.locks.get(key);
    if (existing && existing.value === token) {
      state.locks.delete(key);
    }
  }
}

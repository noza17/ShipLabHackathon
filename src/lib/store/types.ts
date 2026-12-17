import type { StorageProviderType, StoredRoom } from "@/types/game";

export interface RoomStore {
  readonly providerType: StorageProviderType;
  getRoom(roomId: string): Promise<StoredRoom | null>;
  saveRoom(room: StoredRoom): Promise<void>;
  getWaitingRoomId(normalizedPasscode: string): Promise<string | null>;
  setWaitingRoomId(normalizedPasscode: string, roomId: string): Promise<void>;
  clearWaitingRoomId(normalizedPasscode: string, expectedRoomId: string): Promise<void>;
  acquireLock(key: string, ttlMs: number): Promise<string | null>;
  releaseLock(key: string, token: string): Promise<void>;
}

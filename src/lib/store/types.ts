import type { StorageProviderType, StoredRoom } from "@/types/game";

export interface RoomStore {
  readonly providerType: StorageProviderType;
  getRoom(roomId: string): Promise<StoredRoom | null>;
  /** 複数ルームをまとめて取得（入力順に対応し、存在しないIDは null） */
  getRooms(roomIds: string[]): Promise<Array<StoredRoom | null>>;
  saveRoom(room: StoredRoom): Promise<void>;
  getWaitingRoomId(normalizedPasscode: string): Promise<string | null>;
  setWaitingRoomId(normalizedPasscode: string, roomId: string): Promise<void>;
  clearWaitingRoomId(normalizedPasscode: string, expectedRoomId: string): Promise<void>;
  /** ランダムマッチ待機キューにルームを登録（既存なら最終生存時刻を更新） */
  upsertRandomWaitingRoom(roomId: string, nowMs: number): Promise<void>;
  /** ランダムマッチ待機キューから指定ルームを削除 */
  removeRandomWaitingRoom(roomId: string): Promise<void>;
  /** ランダムマッチ待機キューから複数ルームを一括削除 */
  removeRandomWaitingRooms(roomIds: string[]): Promise<void>;
  /**
   * 最終生存時刻が minHeartbeatMs 未満の期限切れエントリを掃除し、
   * 有効なランダム待機ルーム ID 一覧（古い順）を返す
   */
  listActiveRandomWaitingRoomIds(minHeartbeatMs: number, limit?: number): Promise<string[]>;
  acquireLock(key: string, ttlMs: number): Promise<string | null>;
  releaseLock(key: string, token: string): Promise<void>;
}

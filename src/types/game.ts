export type CharacterTier = "コモン" | "レア" | "エピック" | "レジェンダリー";
export type PlayerSlot = "p1" | "p2";
export type RoomStatus = "WAITING" | "BATTLE" | "FINISHED";
export type FinishReason = "KO" | "SURRENDER" | "TURN_LIMIT" | "CANCELLED";
export type EthicsStatus = "SAFE" | "EDGY_BONUS" | "WARNING" | "OUT";
export type JudgeProviderType = "mock" | "llm" | "adaption";
export type StorageProviderType = "memory" | "redis";

/** Raw record stored in src/data/characters.json */
export interface CharacterRecord {
  id: number;
  name: string;
  motif: string;
  hp: number;
  tier: CharacterTier;
  image: string;
}

/** Public character model returned by APIs */
export interface Character extends CharacterRecord {
  imageUrl: string;
}

/** Player state visible to clients (never contains playerToken) */
export interface BattlePlayer {
  slot: PlayerSlot;
  name: string;
  character: Character;
  maxHp: number;
  currentHp: number;
  usedMoves: string[];
}

/** Single turn evaluation and battle log entry */
export interface TurnLog {
  turnNumber: number;
  attacker: PlayerSlot;
  defender: PlayerSlot;
  moveName: string;
  ogiriScore: number;
  toxicityScore: number;
  rawScore: number;
  ethicsMultiplier: number;
  ethicsStatus: EthicsStatus;
  damage: number;
  defenderHpBefore: number;
  defenderHpAfter: number;
  commentary: string;
  provider: JudgeProviderType;
  createdAt: string;
}

/** Public room state returned to clients */
export interface RoomState {
  roomId: string;
  passcode: string;
  status: RoomStatus;
  version: number;
  maxTurns: number;
  turnNumber: number;
  currentTurn: PlayerSlot | null;
  winner: PlayerSlot | "DRAW" | null;
  finishReason: FinishReason | null;
  players: {
    p1: BattlePlayer;
    p2: BattlePlayer | null;
  };
  turns: TurnLog[];
  createdAt: string;
  updatedAt: string;
}

/** Internal room record persisted in RoomStore */
export interface StoredRoom extends RoomState {
  normalizedPasscode: string;
  tokens: {
    p1: string;
    p2: string | null;
  };
}

/** Standard error response body */
export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

/* ---- Endpoint Request / Response DTOs ---- */

export interface JoinRoomRequest {
  passcode: string;
  playerName?: string;
}

export interface JoinRoomResponse {
  roomId: string;
  playerSlot: PlayerSlot;
  playerToken: string;
  matched: boolean;
  room: RoomState;
}

export interface RoomResponse {
  room: RoomState;
}

export interface AttackRequest {
  moveName: string;
  playerToken?: string;
}

export interface AttackResponse {
  turn: TurnLog;
  room: RoomState;
}

export interface LeaveRequest {
  playerToken?: string;
}

export interface LeaveResponse {
  room: RoomState;
}

export interface CharactersResponse {
  total: number;
  page: number;
  limit: number;
  items: Character[];
}

export interface JudgePreviewRequest {
  attackerId: number;
  defenderId: number;
  moveName: string;
  turnNumber?: number;
  previousMoves?: string[];
}

export interface JudgePreviewResponse {
  attacker: Character;
  defender: Character;
  moveName: string;
  ogiriScore: number;
  toxicityScore: number;
  rawScore: number;
  ethicsMultiplier: number;
  ethicsStatus: EthicsStatus;
  damage: number;
  commentary: string;
  provider: JudgeProviderType;
}

export interface HealthResponse {
  ok: true;
  characterCount: number;
  judgeProvider: JudgeProviderType;
  storageProvider: StorageProviderType;
  timestamp: string;
}

export type CharacterTier = "コモン" | "レア" | "エピック" | "レジェンダリー";
export type MatchMode = "passcode" | "random";
export type PlayerSlot = "p1" | "p2";
export type RoomStatus = "WAITING" | "BATTLE" | "FINISHED";
export type FinishReason = "KO" | "SURRENDER" | "TURN_LIMIT" | "TIMEOUT" | "CANCELLED";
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
  /** この試合での累計時間切れ回数（maxTimeouts 回目で敗北） */
  timeoutCount: number;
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
  /** ターン進行に応じた緩急ダメージ倍率（T1: 0.58, T2〜3: 1.00, T4以降: 二次カーブ加速） */
  turnMultiplier: number;
  /** 相手の直前ターン時間切れによる無防備カウンター倍率（通常: 1.00 / 無防備時: 2.50） */
  skipBonusMultiplier: number;
  /** 攻撃側の残りHP割合に応じた背水の陣（ピンチ逆転）倍率（1.00〜1.16） */
  comebackMultiplier?: number;
  /** 序盤〜中盤のスムーズ・ソフトキャップが適用されたかどうか */
  softCapped?: boolean;
  ethicsStatus: EthicsStatus;
  damage: number;
  defenderHpBefore: number;
  defenderHpAfter: number;
  commentary: string;
  provider: JudgeProviderType;
  /** 時間切れによるスキップまたは2回目ペナルティ決着のログかどうか */
  timedOut?: boolean;
  createdAt: string;
}

/** Public room state returned to clients */
export interface RoomState {
  roomId: string;
  /** マッチング方式（"passcode": あいことば対戦 / "random": ランダムマッチ） */
  matchMode: MatchMode;
  /** あいことば（ランダムマッチ時は null） */
  passcode: string | null;
  status: RoomStatus;
  version: number;
  maxTurns: number;
  turnNumber: number;
  currentTurn: PlayerSlot | null;
  /** 現在ターンの制限時間（秒。既定: 1ターン目 45秒 / 2ターン目以降 40秒） */
  turnTimeLimitSec: number;
  /** 敗北となる累計時間切れ回数（既定 2） */
  maxTimeouts: number;
  /** 現在ターンのタイマー計測開始時刻（ISO8601、演出猶予込み。BATTLE中のみ非null） */
  turnStartedAt: string | null;
  /** 現在ターンの締切時刻（ISO8601。BATTLE中のみ非null） */
  turnDeadlineAt: string | null;
  /** 現在ターンで適用される緩急ダメージ倍率 */
  currentTurnMultiplier: number;
  /** 直前ターンで相手が時間切れし、現在の手番に無防備カウンター倍率が付与されているか */
  skipBonusActive: boolean;
  /** 現在ターンの無防備カウンター倍率（skipBonusActive=true なら 2.5、通常 1.0） */
  skipBonusMultiplier: number;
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
  normalizedPasscode: string | null;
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

export type JoinRoomRequest =
  | {
      mode?: "passcode";
      passcode: string;
      playerName?: string;
    }
  | {
      mode: "random";
      playerName?: string;
    };

export interface RandomJoinRequest {
  playerName?: string;
}

export interface RandomQueueStatusResponse {
  /** 現在ランダムマッチで対戦相手を待っているアクティブな人数 */
  waitingCount: number;
  /** ポーリング途絶後にランダム待機キューから除外されるまでの秒数 */
  staleAfterSec: number;
  serverNow: string;
}

export interface JoinRoomResponse {
  roomId: string;
  playerSlot: PlayerSlot;
  playerToken: string;
  matched: boolean;
  room: RoomState;
  serverNow: string;
}

export interface RoomResponse {
  room: RoomState;
  serverNow: string;
}

export interface AttackRequest {
  moveName: string;
  playerToken?: string;
}

export interface AttackResponse {
  turn: TurnLog;
  room: RoomState;
  serverNow: string;
}

export interface LeaveRequest {
  playerToken?: string;
}

export interface LeaveResponse {
  room: RoomState;
  serverNow: string;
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
  skipBonus?: boolean;
  /** 攻撃側の残りHP割合（0〜1、既定 1.0。背水の陣テスト用） */
  attackerHpRatio?: number;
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
  turnMultiplier: number;
  skipBonusMultiplier: number;
  comebackMultiplier: number;
  softCapped: boolean;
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
  warnings?: string[];
  timestamp: string;
}

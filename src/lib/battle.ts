import { randomBytes, randomInt } from "node:crypto";
import { pickRandomCharacter } from "@/lib/characters";
import { ApiError } from "@/lib/errors";
import { evaluateMove, getActiveJudgeProviderType } from "@/lib/judge";
import {
  MAX_DAMAGE,
  SKIP_BONUS_MULTIPLIER,
  TIMEOUT_PENALTY_DAMAGE,
  calcTurnMultiplier,
  calculateDamage,
} from "@/lib/scoring";
import { getRoomStore, type RoomStore } from "@/lib/store";
import type {
  AttackResponse,
  BattlePlayer,
  JoinRoomResponse,
  LeaveResponse,
  MatchMode,
  PlayerSlot,
  RandomQueueStatusResponse,
  RoomResponse,
  RoomState,
  StoredRoom,
  TurnLog,
} from "@/types/game";

export const MAX_TURNS = 20;
export const DEFAULT_FIRST_TURN_TIME_LIMIT_SEC = 45;
export const DEFAULT_TURN_TIME_LIMIT_SEC = 40;
export const DEFAULT_TURN_ANIMATION_BUFFER_SEC = 5;
export const DEFAULT_TURN_DEADLINE_GRACE_MS = 1500;
export const DEFAULT_RANDOM_QUEUE_STALE_SEC = 25;
export const MAX_TIMEOUTS = 2;

const MAX_PASSCODE_LENGTH = 32;
const MAX_PLAYER_NAME_LENGTH = 20;
const MAX_MOVE_NAME_LENGTH = 50;
const JOIN_LOCK_TTL_MS = 5000;
const PASSCODE_JOIN_LOCK_WAIT_BUDGET_MS = 3500;
const RANDOM_JOIN_LOCK_WAIT_BUDGET_MS = 4500;
const ROOM_LOCK_TTL_MS = 20000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getTurnTimeLimitSec(turnNumber = 2): number {
  const genericParsed = Number.parseInt(process.env.TURN_TIME_LIMIT_SEC || "", 10);
  const hasGeneric = Number.isFinite(genericParsed) && genericParsed >= 1;

  if (turnNumber <= 1) {
    const firstParsed = Number.parseInt(process.env.FIRST_TURN_TIME_LIMIT_SEC || "", 10);
    if (Number.isFinite(firstParsed) && firstParsed >= 1) return firstParsed;
    if (hasGeneric) return genericParsed;
    return DEFAULT_FIRST_TURN_TIME_LIMIT_SEC;
  }

  return hasGeneric ? genericParsed : DEFAULT_TURN_TIME_LIMIT_SEC;
}

export function getTurnAnimationBufferSec(): number {
  const parsed = Number.parseInt(process.env.TURN_ANIMATION_BUFFER_SEC || "", 10);
  if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  return DEFAULT_TURN_ANIMATION_BUFFER_SEC;
}

export function getTurnDeadlineGraceMs(): number {
  const parsed = Number.parseInt(process.env.TURN_DEADLINE_GRACE_MS || "", 10);
  if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  return DEFAULT_TURN_DEADLINE_GRACE_MS;
}

export function getRandomQueueStaleSec(): number {
  const parsed = Number.parseInt(process.env.RANDOM_QUEUE_STALE_SEC || "", 10);
  if (Number.isFinite(parsed) && parsed >= 1) return parsed;
  return DEFAULT_RANDOM_QUEUE_STALE_SEC;
}

function computeTurnWindow(
  nowMs: number,
  timeLimitSec: number,
  withAnimationBuffer: boolean,
): { turnStartedAt: string; turnDeadlineAt: string } {
  const bufferMs = withAnimationBuffer ? getTurnAnimationBufferSec() * 1000 : 0;
  const startedMs = nowMs + bufferMs;
  const deadlineMs = startedMs + timeLimitSec * 1000;
  return {
    turnStartedAt: new Date(startedMs).toISOString(),
    turnDeadlineAt: new Date(deadlineMs).toISOString(),
  };
}

async function safeReleaseLock(store: RoomStore, lockKey: string, lockToken: string): Promise<void> {
  try {
    await store.releaseLock(lockKey, lockToken);
  } catch (err) {
    console.error(`[Store] Failed to release lock ${lockKey}:`, err);
  }
}

async function safeClearWaitingRoomId(
  store: RoomStore,
  normalizedPasscode: string,
  expectedRoomId: string,
): Promise<void> {
  try {
    await store.clearWaitingRoomId(normalizedPasscode, expectedRoomId);
  } catch (err) {
    console.error(`[Store] Failed to clear waiting index for ${expectedRoomId}:`, err);
  }
}

async function safeRemoveRandomWaitingRoom(store: RoomStore, roomId: string): Promise<void> {
  try {
    await store.removeRandomWaitingRoom(roomId);
  } catch (err) {
    console.error(`[Store] Failed to remove random queue entry ${roomId}:`, err);
  }
}

async function safeRemoveRandomWaitingRooms(store: RoomStore, roomIds: string[]): Promise<void> {
  if (roomIds.length === 0) return;
  try {
    await store.removeRandomWaitingRooms(roomIds);
  } catch (err) {
    console.error(`[Store] Failed to remove random queue entries (${roomIds.length}):`, err);
  }
}

function hydratePlayer(player: BattlePlayer): BattlePlayer {
  return {
    ...player,
    timeoutCount: typeof player.timeoutCount === "number" ? player.timeoutCount : 0,
  };
}

/** 既存フォーマットで Redis に保存されていたルームを読み込んだ際も安全に補完する */
function hydrateStoredRoom(raw: StoredRoom): StoredRoom {
  const matchMode: MatchMode = raw.matchMode === "random" ? "random" : "passcode";
  const passcode =
    matchMode === "random" ? null : typeof raw.passcode === "string" ? raw.passcode : "";
  const normalizedPasscode =
    matchMode === "random"
      ? null
      : typeof raw.normalizedPasscode === "string"
        ? raw.normalizedPasscode
        : null;
  const turnTimeLimitSec =
    typeof raw.turnTimeLimitSec === "number" && raw.turnTimeLimitSec >= 1
      ? raw.turnTimeLimitSec
      : getTurnTimeLimitSec(raw.turnNumber || 1);
  const maxTimeouts =
    typeof raw.maxTimeouts === "number" && raw.maxTimeouts >= 1 ? raw.maxTimeouts : MAX_TIMEOUTS;
  const skipBonusActive = Boolean(raw.skipBonusActive);
  const skipBonusMultiplier =
    skipBonusActive && typeof raw.skipBonusMultiplier === "number" && raw.skipBonusMultiplier > 1
      ? raw.skipBonusMultiplier
      : 1;

  return {
    ...raw,
    matchMode,
    passcode,
    normalizedPasscode,
    turnTimeLimitSec,
    maxTimeouts,
    turnStartedAt: raw.turnStartedAt ?? null,
    turnDeadlineAt: raw.turnDeadlineAt ?? null,
    currentTurnMultiplier:
      typeof raw.currentTurnMultiplier === "number" && raw.currentTurnMultiplier > 0
        ? raw.currentTurnMultiplier
        : calcTurnMultiplier(raw.turnNumber || 1),
    skipBonusActive,
    skipBonusMultiplier,
    players: {
      p1: hydratePlayer(raw.players.p1),
      p2: raw.players.p2 ? hydratePlayer(raw.players.p2) : null,
    },
  };
}

export function normalizeMatchMode(raw: unknown): MatchMode {
  if (raw === undefined || raw === null || raw === "") return "passcode";
  if (raw === "passcode" || raw === "random") return raw;
  throw new ApiError(
    400,
    "INVALID_MATCH_MODE",
    'マッチングモードは "passcode" または "random" を指定してください。',
  );
}

export function normalizePasscode(raw: unknown): { display: string; normalized: string } {
  if (typeof raw !== "string") {
    throw new ApiError(400, "INVALID_PASSCODE", "あいことばを文字列で入力してください。");
  }
  const display = raw.normalize("NFKC").trim();
  if (display.length < 1 || display.length > MAX_PASSCODE_LENGTH) {
    throw new ApiError(
      400,
      "INVALID_PASSCODE",
      `あいことばは1〜${MAX_PASSCODE_LENGTH}文字で入力してください。`,
    );
  }
  return {
    display,
    normalized: display.toLowerCase(),
  };
}

export function normalizeOptionalPlayerName(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, "INVALID_PLAYER_NAME", "プレイヤー名は文字列で入力してください。");
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_PLAYER_NAME_LENGTH) {
    throw new ApiError(
      400,
      "INVALID_PLAYER_NAME",
      `プレイヤー名は${MAX_PLAYER_NAME_LENGTH}文字以内で入力してください。`,
    );
  }
  return trimmed;
}

export function normalizePlayerName(raw: unknown, fallback: string): string {
  return normalizeOptionalPlayerName(raw) ?? fallback;
}

export function normalizeMoveName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ApiError(400, "INVALID_MOVE", "技名を文字列で入力してください。");
  }
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (cleaned.length < 1 || cleaned.length > MAX_MOVE_NAME_LENGTH) {
    throw new ApiError(
      400,
      "INVALID_MOVE",
      `技名は1〜${MAX_MOVE_NAME_LENGTH}文字で入力してください。`,
    );
  }
  return cleaned;
}

function canonicalMoveKey(moveName: string): string {
  return moveName.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

export function toPublicRoom(stored: StoredRoom): RoomState {
  const room = hydrateStoredRoom(stored);
  return {
    roomId: room.roomId,
    matchMode: room.matchMode,
    passcode: room.passcode,
    status: room.status,
    version: room.version,
    maxTurns: room.maxTurns,
    turnNumber: room.turnNumber,
    currentTurn: room.currentTurn,
    turnTimeLimitSec: room.turnTimeLimitSec,
    maxTimeouts: room.maxTimeouts,
    turnStartedAt: room.turnStartedAt,
    turnDeadlineAt: room.turnDeadlineAt,
    currentTurnMultiplier: room.currentTurnMultiplier,
    skipBonusActive: room.skipBonusActive,
    skipBonusMultiplier: room.skipBonusMultiplier,
    winner: room.winner,
    finishReason: room.finishReason,
    players: room.players,
    turns: room.turns,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function resolveCallerSlot(room: StoredRoom, token: string | null | undefined): PlayerSlot {
  const clean = token?.trim();
  if (!clean) {
    throw new ApiError(401, "UNAUTHORIZED", "X-Player-Token ヘッダが必要です。");
  }
  if (room.tokens.p1 === clean) return "p1";
  if (room.tokens.p2 && room.tokens.p2 === clean) return "p2";
  throw new ApiError(401, "UNAUTHORIZED", "無効なプレイヤートークンです。");
}

function makeBattlePlayer(
  slot: PlayerSlot,
  name: string,
  excludeCharIds: number[] = [],
): BattlePlayer {
  const character = pickRandomCharacter(excludeCharIds);
  return {
    slot,
    name,
    character,
    maxHp: character.hp,
    currentHp: character.hp,
    usedMoves: [],
    timeoutCount: 0,
  };
}

function finalizeByTurnLimit(room: StoredRoom): void {
  const p2 = room.players.p2;
  if (!p2) return;
  const p1Ratio = room.players.p1.currentHp / room.players.p1.maxHp;
  const p2Ratio = p2.currentHp / p2.maxHp;

  room.status = "FINISHED";
  room.finishReason = "TURN_LIMIT";
  room.currentTurn = null;
  room.turnStartedAt = null;
  room.turnDeadlineAt = null;
  room.skipBonusActive = false;
  room.skipBonusMultiplier = 1;

  if (Math.abs(p1Ratio - p2Ratio) < 1e-9) {
    room.winner = "DRAW";
  } else {
    room.winner = p1Ratio > p2Ratio ? "p1" : "p2";
  }
}

function isTurnExpired(room: StoredRoom, nowMs: number): boolean {
  if (room.status !== "BATTLE" || !room.players.p2 || !room.currentTurn || !room.turnDeadlineAt) {
    return false;
  }
  const deadlineMs = Date.parse(room.turnDeadlineAt);
  if (!Number.isFinite(deadlineMs)) return false;
  return nowMs >= deadlineMs + getTurnDeadlineGraceMs();
}

interface TimeoutResolutionOutcome {
  timedOut: boolean;
  timedOutSlot: PlayerSlot | null;
  finishedByTimeout: boolean;
  roomFinished: boolean;
}

/**
 * 現在ターンが制限時間を超過していれば、遅延評価でタイムアウト処理を適用する。
 * - 1回目: ターンスキップ（0ダメージ）＋次の相手ターンに無防備カウンター倍率（2.5倍）を付与
 * - 2回目: 相手から 99,999 の特大天罰ダメージを受けて HP=0 で即敗北 (finishReason="TIMEOUT")
 */
function applyTimeoutIfExpired(room: StoredRoom, nowMs: number): TimeoutResolutionOutcome {
  if (!isTurnExpired(room, nowMs) || !room.players.p2 || !room.currentTurn) {
    return { timedOut: false, timedOutSlot: null, finishedByTimeout: false, roomFinished: false };
  }

  const timedOutSlot = room.currentTurn;
  const opponentSlot: PlayerSlot = timedOutSlot === "p1" ? "p2" : "p1";
  const timedOutPlayer = timedOutSlot === "p1" ? room.players.p1 : room.players.p2;
  const opponentPlayer = opponentSlot === "p1" ? room.players.p1 : room.players.p2;

  timedOutPlayer.timeoutCount += 1;

  const nowIso = new Date(nowMs).toISOString();
  const turnMultiplier = calcTurnMultiplier(room.turnNumber);
  const provider = getActiveJudgeProviderType();

  // 2回目の時間切れ → 相手からバカみたいな特大天罰ダメージを食らって即敗北
  if (timedOutPlayer.timeoutCount >= room.maxTimeouts) {
    const hpBefore = timedOutPlayer.currentHp;
    const penaltyDamage = Math.max(TIMEOUT_PENALTY_DAMAGE, hpBefore);
    const turnLog: TurnLog = {
      turnNumber: room.turnNumber,
      attacker: opponentSlot,
      defender: timedOutSlot,
      moveName: "時間切れ天罰カウンター",
      ogiriScore: 1,
      toxicityScore: 0,
      rawScore: MAX_DAMAGE,
      ethicsMultiplier: 1,
      turnMultiplier,
      skipBonusMultiplier: 1,
      ethicsStatus: "SAFE",
      damage: penaltyDamage,
      defenderHpBefore: hpBefore,
      defenderHpAfter: 0,
      commentary: `${timedOutPlayer.name}が${room.maxTimeouts}回目の時間切れ！完全に隙を晒し、${opponentPlayer.name}の${penaltyDamage.toLocaleString("ja-JP")}天罰カウンターで一撃敗北！`,
      provider,
      timedOut: true,
      createdAt: nowIso,
    };

    timedOutPlayer.currentHp = 0;
    room.turns = [...room.turns, turnLog];
    room.version += 1;
    room.updatedAt = nowIso;
    room.status = "FINISHED";
    room.winner = opponentSlot;
    room.finishReason = "TIMEOUT";
    room.currentTurn = null;
    room.turnStartedAt = null;
    room.turnDeadlineAt = null;
    room.skipBonusActive = false;
    room.skipBonusMultiplier = 1;

    return { timedOut: true, timedOutSlot, finishedByTimeout: true, roomFinished: true };
  }

  // 1回目の時間切れ → スキップ（0ダメージ）＋直後の相手攻撃に 2.5 倍の無防備ボーナス付与
  const turnLog: TurnLog = {
    turnNumber: room.turnNumber,
    attacker: timedOutSlot,
    defender: opponentSlot,
    moveName: "（時間切れスキップ）",
    ogiriScore: 0,
    toxicityScore: 0,
    rawScore: 0,
    ethicsMultiplier: 1,
    turnMultiplier,
    skipBonusMultiplier: 1,
    ethicsStatus: "SAFE",
    damage: 0,
    defenderHpBefore: opponentPlayer.currentHp,
    defenderHpAfter: opponentPlayer.currentHp,
    commentary: `時間切れ！${timedOutPlayer.name}は言葉が出ず無防備になった！次の${opponentPlayer.name}の攻撃は×${SKIP_BONUS_MULTIPLIER}倍の大チャンス！（次の時間切れで即敗北）`,
    provider,
    timedOut: true,
    createdAt: nowIso,
  };

  room.turns = [...room.turns, turnLog];
  room.version += 1;
  room.updatedAt = nowIso;

  if (room.turnNumber >= room.maxTurns) {
    finalizeByTurnLimit(room);
    return { timedOut: true, timedOutSlot, finishedByTimeout: false, roomFinished: true };
  } else {
    room.turnNumber += 1;
    room.currentTurn = opponentSlot;
    room.turnTimeLimitSec = getTurnTimeLimitSec(room.turnNumber);
    room.currentTurnMultiplier = calcTurnMultiplier(room.turnNumber);
    room.skipBonusActive = true;
    room.skipBonusMultiplier = SKIP_BONUS_MULTIPLIER;
    const window = computeTurnWindow(nowMs, room.turnTimeLimitSec, true);
    room.turnStartedAt = window.turnStartedAt;
    room.turnDeadlineAt = window.turnDeadlineAt;
  }

  return { timedOut: true, timedOutSlot, finishedByTimeout: false, roomFinished: false };
}

type TryJoinResult =
  | { matched: true; response: JoinRoomResponse }
  | { matched: false; stale: boolean };

async function acquireJoinLock(
  store: RoomStore,
  lockKey: string,
  waitBudgetMs: number,
  baseDelayMs: number,
  jitterMs: number,
  busyMessage: string,
): Promise<string> {
  const deadlineMs = Date.now() + waitBudgetMs;
  while (true) {
    const token = await store.acquireLock(lockKey, JOIN_LOCK_TTL_MS);
    if (token) return token;
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) break;
    await sleep(Math.min(remainingMs, baseDelayMs + randomInt(0, jitterMs)));
  }
  throw new ApiError(409, "MATCHMAKING_BUSY", busyMessage);
}

async function tryJoinWaitingRoom(
  store: RoomStore,
  waitingRoomId: string,
  validatedPlayerName: string | null,
  expectedMode: MatchMode,
  onCleanupIndex: () => Promise<void>,
): Promise<TryJoinResult> {
  const roomLockKey = `room:${waitingRoomId}`;
  const roomLockToken = await store.acquireLock(roomLockKey, ROOM_LOCK_TTL_MS);
  if (!roomLockToken) {
    // ちょうど P1 がキャンセル処理中などでロック中の場合はスキップ
    return { matched: false, stale: false };
  }

  let shouldCleanupIndex = false;
  try {
    const rawExisting = await store.getRoom(waitingRoomId);
    const existing = rawExisting ? hydrateStoredRoom(rawExisting) : null;
    if (
      !existing ||
      existing.matchMode !== expectedMode ||
      existing.status !== "WAITING" ||
      existing.players.p2 !== null
    ) {
      shouldCleanupIndex = true;
      return { matched: false, stale: true };
    }

    const p2Name = validatedPlayerName ?? "プレイヤー2";
    const p2 = makeBattlePlayer("p2", p2Name, [existing.players.p1.character.id]);
    const p2Token = `tok_${randomBytes(16).toString("hex")}`;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const firstTurn: PlayerSlot = randomInt(0, 2) === 0 ? "p1" : "p2";
    const firstTurnLimit = getTurnTimeLimitSec(1);
    const window = computeTurnWindow(nowMs, firstTurnLimit, false);

    const updated: StoredRoom = {
      ...existing,
      status: "BATTLE",
      version: existing.version + 1,
      turnNumber: 1,
      currentTurn: firstTurn,
      turnTimeLimitSec: firstTurnLimit,
      turnStartedAt: window.turnStartedAt,
      turnDeadlineAt: window.turnDeadlineAt,
      currentTurnMultiplier: calcTurnMultiplier(1),
      skipBonusActive: false,
      skipBonusMultiplier: 1,
      players: {
        p1: existing.players.p1,
        p2,
      },
      tokens: {
        p1: existing.tokens.p1,
        p2: p2Token,
      },
      updatedAt: now,
    };

    await store.saveRoom(updated);
    shouldCleanupIndex = true;

    return {
      matched: true,
      response: {
        roomId: updated.roomId,
        playerSlot: "p2",
        playerToken: p2Token,
        matched: true,
        room: toPublicRoom(updated),
        serverNow: now,
      },
    };
  } finally {
    if (shouldCleanupIndex) {
      await Promise.all([safeReleaseLock(store, roomLockKey, roomLockToken), onCleanupIndex()]);
    } else {
      await safeReleaseLock(store, roomLockKey, roomLockToken);
    }
  }
}

function buildNewWaitingRoom(input: {
  matchMode: MatchMode;
  passcode: string | null;
  normalizedPasscode: string | null;
  validatedPlayerName: string | null;
}): { room: StoredRoom; p1Token: string; nowMs: number; now: string } {
  const roomId = `rm_${randomBytes(8).toString("hex")}`;
  const p1Token = `tok_${randomBytes(16).toString("hex")}`;
  const p1Name = input.validatedPlayerName ?? "プレイヤー1";
  const p1 = makeBattlePlayer("p1", p1Name);
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const turnTimeLimitSec = getTurnTimeLimitSec(1);

  const room: StoredRoom = {
    roomId,
    matchMode: input.matchMode,
    passcode: input.passcode,
    normalizedPasscode: input.normalizedPasscode,
    status: "WAITING",
    version: 1,
    maxTurns: MAX_TURNS,
    turnNumber: 0,
    currentTurn: null,
    turnTimeLimitSec,
    maxTimeouts: MAX_TIMEOUTS,
    turnStartedAt: null,
    turnDeadlineAt: null,
    currentTurnMultiplier: calcTurnMultiplier(1),
    skipBonusActive: false,
    skipBonusMultiplier: 1,
    winner: null,
    finishReason: null,
    players: {
      p1,
      p2: null,
    },
    tokens: {
      p1: p1Token,
      p2: null,
    },
    turns: [],
    createdAt: now,
    updatedAt: now,
  };

  return { room, p1Token, nowMs, now };
}

export async function joinPasscodeRoom(input: {
  passcode: unknown;
  playerName?: unknown;
}): Promise<JoinRoomResponse> {
  const { display: passcode, normalized: normalizedPasscode } = normalizePasscode(input.passcode);
  const validatedPlayerName = normalizeOptionalPlayerName(input.playerName);
  const store = getRoomStore();
  const lockKey = `join:passcode:${normalizedPasscode}`;

  const lockToken = await acquireJoinLock(
    store,
    lockKey,
    PASSCODE_JOIN_LOCK_WAIT_BUDGET_MS,
    70,
    50,
    "同じあいことばでマッチング処理中です。少し待って再試行してください。",
  );

  try {
    const waitingRoomId = await store.getWaitingRoomId(normalizedPasscode);
    if (waitingRoomId) {
      const attempt = await tryJoinWaitingRoom(
        store,
        waitingRoomId,
        validatedPlayerName,
        "passcode",
        () => safeClearWaitingRoomId(store, normalizedPasscode, waitingRoomId),
      );
      if (attempt.matched) {
        return attempt.response;
      }
    }

    const { room: created, p1Token, now } = buildNewWaitingRoom({
      matchMode: "passcode",
      passcode,
      normalizedPasscode,
      validatedPlayerName,
    });

    await store.saveRoom(created);
    await store.setWaitingRoomId(normalizedPasscode, created.roomId);

    return {
      roomId: created.roomId,
      playerSlot: "p1",
      playerToken: p1Token,
      matched: false,
      room: toPublicRoom(created),
      serverNow: now,
    };
  } finally {
    await safeReleaseLock(store, lockKey, lockToken);
  }
}

export async function joinRandomRoom(input: {
  playerName?: unknown;
} = {}): Promise<JoinRoomResponse> {
  const validatedPlayerName = normalizeOptionalPlayerName(input.playerName);
  const store = getRoomStore();
  const lockKey = "join:random";

  const lockToken = await acquireJoinLock(
    store,
    lockKey,
    RANDOM_JOIN_LOCK_WAIT_BUDGET_MS,
    60,
    80,
    "ランダムマッチングが混み合っています。少し待って再試行してください。",
  );

  try {
    const minHeartbeatMs = Date.now() - getRandomQueueStaleSec() * 1000;
    const candidateIds = await store.listActiveRandomWaitingRoomIds(minHeartbeatMs);

    for (const candidateId of candidateIds) {
      const attempt = await tryJoinWaitingRoom(
        store,
        candidateId,
        validatedPlayerName,
        "random",
        () => safeRemoveRandomWaitingRoom(store, candidateId),
      );
      if (attempt.matched) {
        return attempt.response;
      }
    }

    const { room: created, p1Token, nowMs, now } = buildNewWaitingRoom({
      matchMode: "random",
      passcode: null,
      normalizedPasscode: null,
      validatedPlayerName,
    });

    await store.saveRoom(created);
    await store.upsertRandomWaitingRoom(created.roomId, nowMs);

    return {
      roomId: created.roomId,
      playerSlot: "p1",
      playerToken: p1Token,
      matched: false,
      room: toPublicRoom(created),
      serverNow: now,
    };
  } finally {
    await safeReleaseLock(store, lockKey, lockToken);
  }
}

export async function joinOrCreateRoom(input: {
  mode?: unknown;
  passcode?: unknown;
  playerName?: unknown;
}): Promise<JoinRoomResponse> {
  const mode = normalizeMatchMode(input.mode);
  if (mode === "random") {
    return joinRandomRoom({ playerName: input.playerName });
  }
  return joinPasscodeRoom({
    passcode: input.passcode,
    playerName: input.playerName,
  });
}

export async function getRandomQueueStatus(): Promise<RandomQueueStatusResponse> {
  const store = getRoomStore();
  const staleAfterSec = getRandomQueueStaleSec();
  const minHeartbeatMs = Date.now() - staleAfterSec * 1000;
  const candidateIds = await store.listActiveRandomWaitingRoomIds(minHeartbeatMs);

  let waitingCount = 0;
  if (candidateIds.length > 0) {
    const rooms = await store.getRooms(candidateIds);
    const staleIds: string[] = [];

    for (let i = 0; i < candidateIds.length; i += 1) {
      const raw = rooms[i];
      const room = raw ? hydrateStoredRoom(raw) : null;
      if (room && room.matchMode === "random" && room.status === "WAITING" && !room.players.p2) {
        waitingCount += 1;
      } else {
        staleIds.push(candidateIds[i]);
      }
    }

    if (staleIds.length > 0) {
      await safeRemoveRandomWaitingRooms(store, staleIds);
    }
  }

  return {
    waitingCount,
    staleAfterSec,
    serverNow: new Date().toISOString(),
  };
}

export async function getPublicRoom(roomId: string): Promise<RoomResponse> {
  const cleanId = roomId.trim();
  if (!cleanId) {
    throw new ApiError(404, "ROOM_NOT_FOUND", "指定されたルームが見つかりません。");
  }
  const store = getRoomStore();
  const readStartedAtMs = Date.now();
  const rawRoom = await store.getRoom(cleanId);
  if (!rawRoom) {
    throw new ApiError(
      404,
      "ROOM_NOT_FOUND",
      "指定されたルームが見つかりません（期限切れまたは存在しません）。",
    );
  }

  let room = hydrateStoredRoom(rawRoom);

  // ランダムマッチ待機中のポーリングを生存ハートビートとして反映（ゴースト待機対策）
  if (room.matchMode === "random" && room.status === "WAITING" && room.players.p2 === null) {
    try {
      await store.upsertRandomWaitingRoom(room.roomId, readStartedAtMs);
    } catch (err) {
      console.error(`[Store] Failed to refresh random queue heartbeat for ${room.roomId}:`, err);
    }
  }

  // 締切超過を検知した場合のみロックを取得し、遅延評価でタイムアウトを確定させる
  if (isTurnExpired(room, Date.now())) {
    const lockKey = `room:${cleanId}`;
    const lockToken = await store.acquireLock(lockKey, ROOM_LOCK_TTL_MS);
    if (lockToken) {
      try {
        const latestRaw = await store.getRoom(cleanId);
        if (latestRaw) {
          const latest = hydrateStoredRoom(latestRaw);
          const outcome = applyTimeoutIfExpired(latest, Date.now());
          if (outcome.timedOut) {
            await store.saveRoom(latest);
          }
          room = latest;
        }
      } finally {
        await safeReleaseLock(store, lockKey, lockToken);
      }
    }
  }

  return {
    room: toPublicRoom(room),
    serverNow: new Date().toISOString(),
  };
}

export async function executeAttack(input: {
  roomId: string;
  playerToken: string | null | undefined;
  moveName: unknown;
}): Promise<AttackResponse> {
  const moveName = normalizeMoveName(input.moveName);
  const store = getRoomStore();
  const lockKey = `room:${input.roomId}`;
  const lockToken = await store.acquireLock(lockKey, ROOM_LOCK_TTL_MS);

  if (!lockToken) {
    throw new ApiError(
      409,
      "TURN_IN_PROGRESS",
      "現在ターンの判定処理中です。完了までお待ちください。",
    );
  }

  try {
    const rawRoom = await store.getRoom(input.roomId);
    if (!rawRoom) {
      throw new ApiError(404, "ROOM_NOT_FOUND", "指定されたルームが見つかりません。");
    }
    const room = hydrateStoredRoom(rawRoom);

    const callerSlot = resolveCallerSlot(room, input.playerToken);

    // 攻撃受付前に制限時間切れをチェック（ロック保持中のため審査中の競合は起きない）
    const timeoutOutcome = applyTimeoutIfExpired(room, Date.now());
    if (timeoutOutcome.timedOut) {
      await store.saveRoom(room);
      if (timeoutOutcome.timedOutSlot === callerSlot) {
        throw new ApiError(
          409,
          "TURN_TIMED_OUT",
          timeoutOutcome.finishedByTimeout
            ? "2回目の制限時間切れにより敗北となりました。"
            : "制限時間切れのためターンがスキップされました。相手のターンに移ります。",
        );
      }
    }

    if (room.status !== "BATTLE" || !room.players.p2) {
      throw new ApiError(409, "ROOM_NOT_IN_BATTLE", "このルームは現在バトル中ではありません。");
    }
    if (room.currentTurn !== callerSlot) {
      throw new ApiError(409, "NOT_YOUR_TURN", "現在は相手のターンです。");
    }

    const attackerSlot: PlayerSlot = callerSlot;
    const defenderSlot: PlayerSlot = callerSlot === "p1" ? "p2" : "p1";
    const attacker = attackerSlot === "p1" ? room.players.p1 : room.players.p2;
    const defender = defenderSlot === "p1" ? room.players.p1 : room.players.p2;

    const canonical = canonicalMoveKey(moveName);
    const alreadyUsed = attacker.usedMoves.some((m) => canonicalMoveKey(m) === canonical);
    if (alreadyUsed) {
      throw new ApiError(
        400,
        "DUPLICATE_MOVE",
        "同じ試合内で既に使用した技名は再使用できません。別の技名を考えてください！",
      );
    }

    const previousMoves = room.turns.filter((t) => !t.timedOut).map((t) => t.moveName);
    const judgeResult = await evaluateMove({
      attacker: attacker.character,
      defender: defender.character,
      moveName,
      turnNumber: room.turnNumber,
      previousMoves,
    });

    const appliedSkipBonus = room.skipBonusActive ? room.skipBonusMultiplier : 1;
    const scored = calculateDamage(judgeResult.ogiriScore, judgeResult.toxicityScore, moveName, {
      turnNumber: room.turnNumber,
      skipBonusMultiplier: appliedSkipBonus,
      defenderMaxHp: defender.maxHp,
      attackerCurrentHp: attacker.currentHp,
      attackerMaxHp: attacker.maxHp,
    });

    const defenderHpBefore = defender.currentHp;
    const defenderHpAfter = Math.max(0, defenderHpBefore - scored.damage);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();

    const tags: string[] = [];
    if (scored.ethicsStatus !== "OUT" && scored.damage > 0) {
      if (appliedSkipBonus > 1) {
        tags.push(`無防備カウンター×${appliedSkipBonus}`);
      } else if (room.turnNumber === 1 && scored.turnMultiplier < 1) {
        tags.push(`先攻初手×${scored.turnMultiplier}`);
      }
      if (scored.comebackMultiplier >= 1.08) {
        tags.push(`背水の陣×${scored.comebackMultiplier.toFixed(2)}`);
      }
    }
    const commentary =
      tags.length > 0 ? `【${tags.join("・")}】${judgeResult.commentary}` : judgeResult.commentary;

    const turnLog: TurnLog = {
      turnNumber: room.turnNumber,
      attacker: attackerSlot,
      defender: defenderSlot,
      moveName,
      ogiriScore: scored.ogiriScore,
      toxicityScore: scored.toxicityScore,
      rawScore: scored.rawScore,
      ethicsMultiplier: scored.ethicsMultiplier,
      turnMultiplier: scored.turnMultiplier,
      skipBonusMultiplier: scored.skipBonusMultiplier,
      comebackMultiplier: scored.comebackMultiplier,
      softCapped: scored.softCapped,
      ethicsStatus: scored.ethicsStatus,
      damage: scored.damage,
      defenderHpBefore,
      defenderHpAfter,
      commentary,
      provider: judgeResult.provider,
      createdAt: now,
    };

    attacker.usedMoves = [...attacker.usedMoves, moveName];
    defender.currentHp = defenderHpAfter;
    room.turns = [...room.turns, turnLog];
    room.version += 1;
    room.updatedAt = now;
    room.skipBonusActive = false;
    room.skipBonusMultiplier = 1;

    if (defenderHpAfter === 0) {
      room.status = "FINISHED";
      room.winner = attackerSlot;
      room.finishReason = "KO";
      room.currentTurn = null;
      room.turnStartedAt = null;
      room.turnDeadlineAt = null;
    } else if (room.turnNumber >= room.maxTurns) {
      finalizeByTurnLimit(room);
    } else {
      room.turnNumber += 1;
      room.currentTurn = defenderSlot;
      room.turnTimeLimitSec = getTurnTimeLimitSec(room.turnNumber);
      room.currentTurnMultiplier = calcTurnMultiplier(room.turnNumber);
      const window = computeTurnWindow(nowMs, room.turnTimeLimitSec, true);
      room.turnStartedAt = window.turnStartedAt;
      room.turnDeadlineAt = window.turnDeadlineAt;
    }

    await store.saveRoom(room);

    return {
      turn: turnLog,
      room: toPublicRoom(room),
      serverNow: now,
    };
  } finally {
    await safeReleaseLock(store, lockKey, lockToken);
  }
}

export async function leaveOrSurrender(input: {
  roomId: string;
  playerToken: string | null | undefined;
}): Promise<LeaveResponse> {
  const store = getRoomStore();
  const lockKey = `room:${input.roomId}`;
  const lockToken = await store.acquireLock(lockKey, ROOM_LOCK_TTL_MS);

  if (!lockToken) {
    throw new ApiError(
      409,
      "TURN_IN_PROGRESS",
      "ルームを更新中です。少し待って再試行してください。",
    );
  }

  try {
    const rawRoom = await store.getRoom(input.roomId);
    if (!rawRoom) {
      throw new ApiError(404, "ROOM_NOT_FOUND", "指定されたルームが見つかりません。");
    }
    const room = hydrateStoredRoom(rawRoom);

    const callerSlot = resolveCallerSlot(room, input.playerToken);

    if (room.status === "FINISHED") {
      return { room: toPublicRoom(room), serverNow: new Date().toISOString() };
    }

    // すでに2回目の時間切れや最終ターン時間切れ等で決着していればそのまま確定して返す
    const timeoutOutcome = applyTimeoutIfExpired(room, Date.now());
    if (timeoutOutcome.roomFinished) {
      await store.saveRoom(room);
      return { room: toPublicRoom(room), serverNow: new Date().toISOString() };
    }

    const now = new Date().toISOString();
    room.version += 1;
    room.updatedAt = now;
    room.currentTurn = null;
    room.turnStartedAt = null;
    room.turnDeadlineAt = null;
    room.skipBonusActive = false;
    room.skipBonusMultiplier = 1;

    const wasWaiting = room.status === "WAITING";
    if (wasWaiting) {
      room.status = "FINISHED";
      room.winner = null;
      room.finishReason = "CANCELLED";
    } else {
      room.status = "FINISHED";
      room.winner = callerSlot === "p1" ? "p2" : "p1";
      room.finishReason = "SURRENDER";
    }

    await store.saveRoom(room);

    if (wasWaiting) {
      if (room.matchMode === "random") {
        await safeRemoveRandomWaitingRoom(store, room.roomId);
      } else if (room.normalizedPasscode) {
        await safeClearWaitingRoomId(store, room.normalizedPasscode, room.roomId);
      }
    }

    return { room: toPublicRoom(room), serverNow: now };
  } finally {
    await safeReleaseLock(store, lockKey, lockToken);
  }
}

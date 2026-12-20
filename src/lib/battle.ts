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
  PlayerSlot,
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
export const MAX_TIMEOUTS = 2;

const MAX_PASSCODE_LENGTH = 32;
const MAX_PLAYER_NAME_LENGTH = 20;
const MAX_MOVE_NAME_LENGTH = 50;
const JOIN_LOCK_TTL_MS = 5000;
const JOIN_LOCK_MAX_ATTEMPTS = 12;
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

function hydratePlayer(player: BattlePlayer): BattlePlayer {
  return {
    ...player,
    timeoutCount: typeof player.timeoutCount === "number" ? player.timeoutCount : 0,
  };
}

/** 既存フォーマットで Redis に保存されていたルームを読み込んだ際も安全に補完する */
function hydrateStoredRoom(raw: StoredRoom): StoredRoom {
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

export function normalizePlayerName(raw: unknown, fallback: string): string {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== "string") {
    throw new ApiError(400, "INVALID_PLAYER_NAME", "プレイヤー名は文字列で入力してください。");
  }
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed.length > MAX_PLAYER_NAME_LENGTH) {
    throw new ApiError(
      400,
      "INVALID_PLAYER_NAME",
      `プレイヤー名は${MAX_PLAYER_NAME_LENGTH}文字以内で入力してください。`,
    );
  }
  return trimmed;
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

export async function joinOrCreateRoom(input: {
  passcode: unknown;
  playerName?: unknown;
}): Promise<JoinRoomResponse> {
  const { display: passcode, normalized: normalizedPasscode } = normalizePasscode(input.passcode);
  const store = getRoomStore();
  const lockKey = `join:${normalizedPasscode}`;

  let lockToken: string | null = null;
  for (let attempt = 0; attempt < JOIN_LOCK_MAX_ATTEMPTS; attempt += 1) {
    lockToken = await store.acquireLock(lockKey, JOIN_LOCK_TTL_MS);
    if (lockToken) break;
    await sleep(80 + randomInt(0, 40));
  }
  if (!lockToken) {
    throw new ApiError(
      409,
      "MATCHMAKING_BUSY",
      "同じあいことばでマッチング処理中です。少し待って再試行してください。",
    );
  }

  try {
    const waitingRoomId = await store.getWaitingRoomId(normalizedPasscode);
    if (waitingRoomId) {
      const rawExisting = await store.getRoom(waitingRoomId);
      const existing = rawExisting ? hydrateStoredRoom(rawExisting) : null;
      if (existing && existing.status === "WAITING" && existing.players.p2 === null) {
        const p2Name = normalizePlayerName(input.playerName, "プレイヤー2");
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
        await store.clearWaitingRoomId(normalizedPasscode, existing.roomId);

        return {
          roomId: updated.roomId,
          playerSlot: "p2",
          playerToken: p2Token,
          matched: true,
          room: toPublicRoom(updated),
          serverNow: now,
        };
      }
      // 待機インデックスが古い場合は掃除
      await store.clearWaitingRoomId(normalizedPasscode, waitingRoomId);
    }

    const roomId = `rm_${randomBytes(8).toString("hex")}`;
    const p1Token = `tok_${randomBytes(16).toString("hex")}`;
    const p1Name = normalizePlayerName(input.playerName, "プレイヤー1");
    const p1 = makeBattlePlayer("p1", p1Name);
    const now = new Date().toISOString();
    const turnTimeLimitSec = getTurnTimeLimitSec(1);

    const created: StoredRoom = {
      roomId,
      passcode,
      normalizedPasscode,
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

    await store.saveRoom(created);
    await store.setWaitingRoomId(normalizedPasscode, roomId);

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

export async function getPublicRoom(roomId: string): Promise<RoomResponse> {
  const cleanId = roomId.trim();
  if (!cleanId) {
    throw new ApiError(404, "ROOM_NOT_FOUND", "指定されたルームが見つかりません。");
  }
  const store = getRoomStore();
  const rawRoom = await store.getRoom(cleanId);
  if (!rawRoom) {
    throw new ApiError(
      404,
      "ROOM_NOT_FOUND",
      "指定されたルームが見つかりません（期限切れまたは存在しません）。",
    );
  }

  let room = hydrateStoredRoom(rawRoom);
  const nowMs = Date.now();

  // 締切超過を検知した場合のみロックを取得し、遅延評価でタイムアウトを確定させる
  if (isTurnExpired(room, nowMs)) {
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

    if (room.status === "WAITING") {
      room.status = "FINISHED";
      room.winner = null;
      room.finishReason = "CANCELLED";
      await store.clearWaitingRoomId(room.normalizedPasscode, room.roomId);
    } else {
      room.status = "FINISHED";
      room.winner = callerSlot === "p1" ? "p2" : "p1";
      room.finishReason = "SURRENDER";
    }

    await store.saveRoom(room);
    return { room: toPublicRoom(room), serverNow: now };
  } finally {
    await safeReleaseLock(store, lockKey, lockToken);
  }
}

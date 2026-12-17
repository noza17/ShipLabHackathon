import { randomBytes, randomInt } from "node:crypto";
import { pickRandomCharacter } from "@/lib/characters";
import { ApiError } from "@/lib/errors";
import { evaluateMove } from "@/lib/judge";
import { calculateDamage } from "@/lib/scoring";
import { getRoomStore } from "@/lib/store";
import type {
  AttackResponse,
  BattlePlayer,
  JoinRoomResponse,
  LeaveResponse,
  PlayerSlot,
  RoomState,
  StoredRoom,
  TurnLog,
} from "@/types/game";

export const MAX_TURNS = 20;
const MAX_PASSCODE_LENGTH = 32;
const MAX_PLAYER_NAME_LENGTH = 20;
const MAX_MOVE_NAME_LENGTH = 50;
const JOIN_LOCK_TTL_MS = 5000;
const ROOM_LOCK_TTL_MS = 20000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  return {
    roomId: stored.roomId,
    passcode: stored.passcode,
    status: stored.status,
    version: stored.version,
    maxTurns: stored.maxTurns,
    turnNumber: stored.turnNumber,
    currentTurn: stored.currentTurn,
    winner: stored.winner,
    finishReason: stored.finishReason,
    players: stored.players,
    turns: stored.turns,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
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

function makeBattlePlayer(slot: PlayerSlot, name: string, excludeCharIds: number[] = []): BattlePlayer {
  const character = pickRandomCharacter(excludeCharIds);
  return {
    slot,
    name,
    character,
    maxHp: character.hp,
    currentHp: character.hp,
    usedMoves: [],
  };
}

export async function joinOrCreateRoom(input: {
  passcode: unknown;
  playerName?: unknown;
}): Promise<JoinRoomResponse> {
  const { display: passcode, normalized: normalizedPasscode } = normalizePasscode(input.passcode);
  const store = getRoomStore();
  const lockKey = `join:${normalizedPasscode}`;

  let lockToken: string | null = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    lockToken = await store.acquireLock(lockKey, JOIN_LOCK_TTL_MS);
    if (lockToken) break;
    await sleep(60);
  }
  if (!lockToken) {
    throw new ApiError(409, "MATCHMAKING_BUSY", "同じあいことばでマッチング処理中です。少し待って再試行してください。");
  }

  try {
    const waitingRoomId = await store.getWaitingRoomId(normalizedPasscode);
    if (waitingRoomId) {
      const existing = await store.getRoom(waitingRoomId);
      if (existing && existing.status === "WAITING" && existing.players.p2 === null) {
        const p2Name = normalizePlayerName(input.playerName, "プレイヤー2");
        const p2 = makeBattlePlayer("p2", p2Name, [existing.players.p1.character.id]);
        const p2Token = `tok_${randomBytes(16).toString("hex")}`;
        const now = new Date().toISOString();
        const firstTurn: PlayerSlot = randomInt(0, 2) === 0 ? "p1" : "p2";

        const updated: StoredRoom = {
          ...existing,
          status: "BATTLE",
          version: existing.version + 1,
          turnNumber: 1,
          currentTurn: firstTurn,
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

    const created: StoredRoom = {
      roomId,
      passcode,
      normalizedPasscode,
      status: "WAITING",
      version: 1,
      maxTurns: MAX_TURNS,
      turnNumber: 0,
      currentTurn: null,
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
    };
  } finally {
    await store.releaseLock(lockKey, lockToken);
  }
}

export async function getPublicRoom(roomId: string): Promise<RoomState> {
  const cleanId = roomId.trim();
  if (!cleanId) {
    throw new ApiError(404, "ROOM_NOT_FOUND", "指定されたルームが見つかりません。");
  }
  const room = await getRoomStore().getRoom(cleanId);
  if (!room) {
    throw new ApiError(404, "ROOM_NOT_FOUND", "指定されたルームが見つかりません（期限切れまたは存在しません）。");
  }
  return toPublicRoom(room);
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
    throw new ApiError(409, "TURN_IN_PROGRESS", "現在ターンの判定処理中です。完了までお待ちください。");
  }

  try {
    const room = await store.getRoom(input.roomId);
    if (!room) {
      throw new ApiError(404, "ROOM_NOT_FOUND", "指定されたルームが見つかりません。");
    }

    const callerSlot = resolveCallerSlot(room, input.playerToken);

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

    const previousMoves = room.turns.map((t) => t.moveName);
    const judgeResult = await evaluateMove({
      attacker: attacker.character,
      defender: defender.character,
      moveName,
      turnNumber: room.turnNumber,
      previousMoves,
    });

    const scored = calculateDamage(
      judgeResult.ogiriScore,
      judgeResult.toxicityScore,
      moveName,
    );

    const defenderHpBefore = defender.currentHp;
    const defenderHpAfter = Math.max(0, defenderHpBefore - scored.damage);
    const now = new Date().toISOString();

    const turnLog: TurnLog = {
      turnNumber: room.turnNumber,
      attacker: attackerSlot,
      defender: defenderSlot,
      moveName,
      ogiriScore: scored.ogiriScore,
      toxicityScore: scored.toxicityScore,
      rawScore: scored.rawScore,
      ethicsMultiplier: scored.ethicsMultiplier,
      ethicsStatus: scored.ethicsStatus,
      damage: scored.damage,
      defenderHpBefore,
      defenderHpAfter,
      commentary: judgeResult.commentary,
      provider: judgeResult.provider,
      createdAt: now,
    };

    attacker.usedMoves = [...attacker.usedMoves, moveName];
    defender.currentHp = defenderHpAfter;
    room.turns = [...room.turns, turnLog];
    room.version += 1;
    room.updatedAt = now;

    if (defenderHpAfter === 0) {
      room.status = "FINISHED";
      room.winner = attackerSlot;
      room.finishReason = "KO";
      room.currentTurn = null;
    } else if (room.turnNumber >= room.maxTurns) {
      const p1Ratio = room.players.p1.currentHp / room.players.p1.maxHp;
      const p2Ratio = room.players.p2.currentHp / room.players.p2.maxHp;
      room.status = "FINISHED";
      room.finishReason = "TURN_LIMIT";
      room.currentTurn = null;
      if (Math.abs(p1Ratio - p2Ratio) < 1e-9) {
        room.winner = "DRAW";
      } else {
        room.winner = p1Ratio > p2Ratio ? "p1" : "p2";
      }
    } else {
      room.turnNumber += 1;
      room.currentTurn = defenderSlot;
    }

    await store.saveRoom(room);

    return {
      turn: turnLog,
      room: toPublicRoom(room),
    };
  } finally {
    await store.releaseLock(lockKey, lockToken);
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
    throw new ApiError(409, "TURN_IN_PROGRESS", "ルームを更新中です。少し待って再試行してください。");
  }

  try {
    const room = await store.getRoom(input.roomId);
    if (!room) {
      throw new ApiError(404, "ROOM_NOT_FOUND", "指定されたルームが見つかりません。");
    }

    const callerSlot = resolveCallerSlot(room, input.playerToken);

    if (room.status === "FINISHED") {
      return { room: toPublicRoom(room) };
    }

    const now = new Date().toISOString();
    room.version += 1;
    room.updatedAt = now;
    room.currentTurn = null;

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
    return { room: toPublicRoom(room) };
  } finally {
    await store.releaseLock(lockKey, lockToken);
  }
}

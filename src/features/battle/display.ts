import type {
  BattlePlayer,
  CharacterTier,
  EthicsStatus,
  PlayerSlot,
  RoomState,
  TurnLog,
} from "@/types/game";

/**
 * 倫理ステータスの見た目。配色は黄・黒・白だけに絞り、塗りと模様で区別する。
 * SAFE: 白 / EDGY_BONUS: 黄 / WARNING: 黄黒の斜線 / OUT: 黒地に黄文字
 */
export const ETHICS_META: Record<EthicsStatus, { label: string; badge: string }> = {
  SAFE: {
    label: "健全",
    badge: "bg-surface-container text-on-surface",
  },
  EDGY_BONUS: {
    label: "毒舌ボーナス",
    badge: "bg-primary-container text-on-primary-container",
  },
  WARNING: {
    label: "攻めすぎ注意",
    badge: "bg-surface-container-high text-on-surface [box-shadow:inset_0_-5px_0_0_#ffe500,inset_0_-7px_0_0_#111]",
  },
  OUT: {
    label: "コンプラ違反",
    badge: "bg-error-container text-on-error-container",
  },
};

export const TIER_META: Record<CharacterTier, { badge: string; star: boolean }> = {
  コモン: { badge: "bg-surface-container-low text-on-surface-variant", star: false },
  レア: { badge: "bg-secondary-container text-on-secondary-container", star: false },
  エピック: { badge: "bg-primary-container text-on-primary-container", star: false },
  レジェンダリー: { badge: "bg-secondary-container text-on-secondary-container", star: true },
};

export const otherSlot = (slot: PlayerSlot): PlayerSlot => (slot === "p1" ? "p2" : "p1");

export function getPlayer(room: RoomState, slot: PlayerSlot): BattlePlayer | null {
  return slot === "p1" ? room.players.p1 : room.players.p2;
}

export function playerLabel(room: RoomState, slot: PlayerSlot): string {
  return getPlayer(room, slot)?.name ?? (slot === "p1" ? "プレイヤー1" : "プレイヤー2");
}

export function isCritical(turn: TurnLog): boolean {
  return turn.ethicsStatus !== "OUT" && (turn.ogiriScore >= 0.85 || turn.damage >= 8000);
}

export function formatNumber(n: number): string {
  return n.toLocaleString("ja-JP");
}

export function lastTurnNumber(room: RoomState): number {
  return room.turns.at(-1)?.turnNumber ?? 0;
}

/**
 * 演出がまだ終わっていないターンを差し引いた、画面に出す HP。
 * 再生中のターンがヒット済みなら、そのターンのダメージは反映する。
 */
export function computeDisplayHp(
  room: RoomState,
  pending: TurnLog[],
  hitTurn: number | null,
): Record<PlayerSlot, number> {
  const hp: Record<PlayerSlot, number> = {
    p1: room.players.p1.currentHp,
    p2: room.players.p2?.currentHp ?? 0,
  };
  const unplayed = pending.filter((t, i) => !(i === 0 && t.turnNumber === hitTurn));
  for (let i = unplayed.length - 1; i >= 0; i -= 1) {
    hp[unplayed[i].defender] = unplayed[i].defenderHpBefore;
  }
  return hp;
}

export interface PlayerStats {
  totalDamage: number;
  bestTurn: TurnLog | null;
  edgyCount: number;
  outCount: number;
  criticalCount: number;
}

export function collectStats(turns: TurnLog[], slot: PlayerSlot): PlayerStats {
  const mine = turns.filter((t) => t.attacker === slot);
  let bestTurn: TurnLog | null = null;
  for (const t of mine) {
    if (!bestTurn || t.damage > bestTurn.damage) bestTurn = t;
  }
  return {
    totalDamage: mine.reduce((sum, t) => sum + t.damage, 0),
    bestTurn,
    edgyCount: mine.filter((t) => t.ethicsStatus === "EDGY_BONUS").length,
    outCount: mine.filter((t) => t.ethicsStatus === "OUT").length,
    criticalCount: mine.filter(isCritical).length,
  };
}

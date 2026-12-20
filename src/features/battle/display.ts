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
    badge: "bg-whiteest text-on-surface [box-shadow:inset_0_-5px_0_0_#ffe500,inset_0_-7px_0_0_#111]",
  },
  OUT: {
    label: "コンプラ違反",
    badge: "bg-error-container text-on-error-container",
  },
};

/** stars: レア度の星の数（最大 MAX_TIER_STARS） */
export const TIER_META: Record<CharacterTier, { badge: string; stars: number }> = {
  コモン: { badge: "bg-surface-container-low text-on-surface-variant", stars: 1 },
  レア: { badge: "bg-secondary-container text-on-secondary-container", stars: 2 },
  エピック: { badge: "bg-primary-container text-on-primary-container", stars: 3 },
  レジェンダリー: { badge: "bg-secondary-container text-on-secondary-container", stars: 4 },
};

export const MAX_TIER_STARS = 4;

export const otherSlot = (slot: PlayerSlot): PlayerSlot => (slot === "p1" ? "p2" : "p1");

export function getPlayer(room: RoomState, slot: PlayerSlot): BattlePlayer | null {
  return slot === "p1" ? room.players.p1 : room.players.p2;
}

export function playerLabel(room: RoomState, slot: PlayerSlot): string {
  return getPlayer(room, slot)?.name ?? (slot === "p1" ? "プレイヤー1" : "プレイヤー2");
}

/** 受けた側の最大 HP のこの割合以上のダメージで、画面全体を覆う大ダメージ演出を出す */
export const BIG_DAMAGE_HP_RATIO = 0.4;

/** 画面全体を覆う大ダメージ演出の対象か（受けた側の最大 HP の 4 割以上。コンプラ違反・1 回目の時間切れは除く） */
export function isBigHit(turn: TurnLog, defenderMaxHp: number | null | undefined): boolean {
  if (!defenderMaxHp || turn.ethicsStatus === "OUT") return false;
  return turn.damage >= defenderMaxHp * BIG_DAMAGE_HP_RATIO;
}

export function isCritical(turn: TurnLog): boolean {
  return !turn.timedOut && turn.ethicsStatus !== "OUT" && (turn.ogiriScore >= 0.85 || turn.damage >= 8000);
}

/** 1 回目の時間切れ（ターンを飛ばされただけ。attacker が時間切れした側） */
export function isTimeoutSkip(turn: TurnLog): boolean {
  return turn.timedOut === true && turn.damage === 0;
}

/** 2 回目の時間切れ（天罰カウンターで即敗北。defender が時間切れした側） */
export function isTimeoutPenalty(turn: TurnLog): boolean {
  return turn.timedOut === true && turn.damage > 0;
}

/** 倍率を「×1.2」「×2.5」の形にする（小数 2 桁まで、末尾の 0 は落とす） */
export function formatMultiplier(m: number): string {
  return `×${Number(m.toFixed(2))}`;
}

/** ラウンドボーナス・無防備カウンターのうち、かかった（1 でない）ものの内訳 */
export function bonusBreakdown(turnMultiplier: number, skipBonusMultiplier: number): string[] {
  const parts: string[] = [];
  if (turnMultiplier > 1) parts.push(`ラウンド${formatMultiplier(turnMultiplier)}`);
  if (skipBonusMultiplier > 1) parts.push(`無防備${formatMultiplier(skipBonusMultiplier)}`);
  return parts;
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

/**
 * ログ 1 行分の文言。head は「誰が何をしたか」、result は判定とダメージ。
 * 時間切れのターンは技名ではなく時間切れとして書く。
 */
export function describeTurn(turn: TurnLog, nameOf: (slot: PlayerSlot) => string): { head: string; result: string } {
  if (isTimeoutPenalty(turn)) {
    return {
      head: `${nameOf(turn.defender)} 時間切れ → ${nameOf(turn.attacker)} の天罰カウンター`,
      result: `${formatNumber(turn.damage)} ダメージで決着`,
    };
  }
  if (isTimeoutSkip(turn)) {
    return { head: `${nameOf(turn.attacker)} 時間切れ（ターンスキップ）`, result: "ダメージなし" };
  }
  const out = turn.ethicsStatus === "OUT";
  const bonus = out ? [] : bonusBreakdown(turn.turnMultiplier, turn.skipBonusMultiplier);
  const damage = out ? "ダメージなし" : `${formatNumber(turn.damage)} ダメージ`;
  return {
    head: `${nameOf(turn.attacker)}「${out ? "■■■■■■" : turn.moveName}」`,
    result: `${ETHICS_META[turn.ethicsStatus].label}・${damage}${bonus.length > 0 ? `（${bonus.join("・")}）` : ""}`,
  };
}

export interface PlayerStats {
  totalDamage: number;
  bestTurn: TurnLog | null;
  edgyCount: number;
  outCount: number;
  criticalCount: number;
}

export function collectStats(turns: TurnLog[], slot: PlayerSlot): PlayerStats {
  // 時間切れのターン（スキップ・天罰カウンター）は技を出していないので成績に数えない
  const mine = turns.filter((t) => t.attacker === slot && !t.timedOut);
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

import type { EthicsStatus } from "@/types/game";

/** 後方互換用の基準定数 */
export const MAX_DAMAGE = 10000;

/** レアリティ格差をマイルドにしつつ進行速度を統一するための基準HPブレンド設定 */
export const BASE_ANCHOR_HP = 9500;
export const DEFENDER_HP_BLEND = 0.9;
export const BASE_DAMAGE_RATIO = 0.42;

/** 緩急ターン倍率の設定（T1先攻初撃は0.58、T2〜3は1.00、T4以降は二次カーブで加速） */
export const FIRST_TURN_MULTIPLIER = 0.58;
export const TURN_ACCEL_START_TURN = 4;
export const MAX_TURN_MULTIPLIER = 3.2;

/** 攻撃側の残りHP減少に応じた「背水の陣（ピンチ逆転）」最大加算率 (+16%) */
export const MAX_COMEBACK_BONUS = 0.16;

/** 時間切れペナルティ関連 */
export const SKIP_BONUS_MULTIPLIER = 2.5;
export const TIMEOUT_PENALTY_DAMAGE = 99999;

/** 序盤〜中盤のスムーズ・ソフトキャップ（相手最大HPに対する割合） */
export const EARLY_SOFT_CAP_START = 0.34;
export const EARLY_SOFT_CAP_MAX = 0.5;
export const MID_SOFT_CAP_START = 0.52;
export const MID_SOFT_CAP_MAX = 0.78;

const GAUSSIAN_PEAK = 0.85;
const GAUSSIAN_SIGMA = 0.2;
const RAW_CURVE_MAX =
  0.7 + 0.3 * Math.exp(-((1 - GAUSSIAN_PEAK) ** 2) / (2 * GAUSSIAN_SIGMA ** 2));

const WEIGHT_SAFE = 1.0;
const WEIGHT_EDGY = 1.3;
const WEIGHT_TOXIC = 0.0;

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * 1. 面白さカーブ（正規化 0〜1）
 * 手抜き・スベりを抑えつつ、面白い回答〜IPPON級を大きく伸ばすガウシアン重み付け曲線。
 */
export function calcOgiriCurve(ogiriScore: number): number {
  const x = clamp01(ogiriScore);
  if (x <= 0) return 0;
  const exponent = -((x - GAUSSIAN_PEAK) ** 2) / (2 * GAUSSIAN_SIGMA ** 2);
  const raw = 0.7 * x * x + 0.3 * Math.exp(exponent);
  return clamp01(raw / RAW_CURVE_MAX);
}

/**
 * 防御側最大HPと固定基準HP(9,500)を 90:10 でブレンドした有効スケール。
 * 高レアリティのタフさを程よく残しつつ（コモン vs レジェ ≒ 42% : 58%）、
 * どのレアリティ同士でも平均 6〜7 ターンの一定の進行速度に揃える。
 */
export function calcEffectiveScale(defenderMaxHp?: number): number {
  if (typeof defenderMaxHp === "number" && Number.isFinite(defenderMaxHp) && defenderMaxHp > 0) {
    return DEFENDER_HP_BLEND * defenderMaxHp + (1 - DEFENDER_HP_BLEND) * BASE_ANCHOR_HP;
  }
  return BASE_ANCHOR_HP;
}

/**
 * 1.2 基本点 RawScore(x, defenderMaxHp)
 */
export function calcRawScore(ogiriScore: number, defenderMaxHp?: number): number {
  return calcEffectiveScale(defenderMaxHp) * BASE_DAMAGE_RATIO * calcOgiriCurve(ogiriScore);
}

/** 2.1 メンバーシップ関数: 健全 (Safe) */
export function muSafe(e: number): number {
  const v = clamp01(e);
  if (v <= 0.4) return 1;
  if (v < 0.7) return (0.7 - v) / 0.3;
  return 0;
}

/** 2.1 メンバーシップ関数: ギリギリ毒舌 (Edgy) */
export function muEdgy(e: number): number {
  const v = clamp01(e);
  if (v <= 0.4 || v >= 0.85) return 0;
  if (v < 0.65) return (v - 0.4) / 0.25;
  return (0.85 - v) / 0.2;
}

/** 2.1 メンバーシップ関数: アウト (Toxic) */
export function muToxic(e: number): number {
  const v = clamp01(e);
  if (v <= 0.75) return 0;
  if (v < 0.9) return (v - 0.75) / 0.15;
  return 1;
}

/**
 * 2.2 脱ファジィ化 (重心法による倫理倍率算出)
 * M_ethics(e) = (1.00*mu_safe + 1.30*mu_edgy + 0.00*mu_toxic) / (mu_safe + mu_edgy + mu_toxic)
 */
export function calcEthicsMultiplier(toxicityScore: number): number {
  const e = clamp01(toxicityScore);
  const s = muSafe(e);
  const g = muEdgy(e);
  const t = muToxic(e);
  const denom = s + g + t;
  if (denom <= 0) return 0;
  return (WEIGHT_SAFE * s + WEIGHT_EDGY * g + WEIGHT_TOXIC * t) / denom;
}

/** UI表示・演出用の倫理ステータス分類 */
export function classifyEthicsStatus(toxicityScore: number): EthicsStatus {
  const e = clamp01(toxicityScore);
  if (e <= 0.4) return "SAFE";
  if (e <= 0.75) return "EDGY_BONUS";
  if (e < 0.85) return "WARNING";
  return "OUT";
}

/**
 * 2.3 緩急ターン倍率 M_turn(turnNumber)
 * - Turn 1（先攻初撃）: 0.58（先攻＋0.5手リードを相殺する先制ジャブ）
 * - Turn 2〜3（序盤）: 1.00
 * - Turn 4以降（中盤〜終盤）: 1.00 + 0.04k + 0.02k² (k = t - 3、上限 3.20)
 *   T4: 1.06, T5: 1.16, T6: 1.30, T7: 1.48, T8: 1.70, T9: 1.96, T10: 2.26 ...
 */
export function calcTurnMultiplier(turnNumber: number): number {
  if (!Number.isFinite(turnNumber) || turnNumber <= 0) return 1.0;
  const t = Math.floor(turnNumber);
  if (t === 1) return FIRST_TURN_MULTIPLIER;
  if (t < TURN_ACCEL_START_TURN) return 1.0;
  const k = t - (TURN_ACCEL_START_TURN - 1);
  const raw = 1.0 + 0.04 * k + 0.02 * k * k;
  return round4(Math.min(MAX_TURN_MULTIPLIER, raw));
}

/**
 * 2.4 背水の陣（ピンチ逆転ブースト）倍率 M_comeback
 * 攻撃者の残りHP割合が低いほど最大 1.16 倍まで上昇する。
 */
export function calcComebackMultiplier(
  attackerCurrentHp?: number,
  attackerMaxHp?: number,
): number {
  if (
    typeof attackerCurrentHp !== "number" ||
    typeof attackerMaxHp !== "number" ||
    !Number.isFinite(attackerCurrentHp) ||
    !Number.isFinite(attackerMaxHp) ||
    attackerMaxHp <= 0
  ) {
    return 1.0;
  }
  const hpRatio = clamp01(attackerCurrentHp / attackerMaxHp);
  return round4(1.0 + MAX_COMEBACK_BONUS * (1.0 - hpRatio));
}

/**
 * 2.5 スムーズ・ソフトキャップ（序盤ワンパン防止＆後半リミッター解除）
 * しきい値 C_soft を超えた超過分を指数関数で滑らかに圧縮する（単調増加のため高スコアほど必ず高ダメージ）。
 * - T1〜T2: 相手最大HPの 34% から圧縮、上限 50%
 * - T3〜T5: 相手最大HPの 52% から圧縮、上限 78%
 * - T6以降、または無防備カウンター（skipBonusMultiplier > 1）時: リミッター解除
 */
export function applySoftCap(
  damage: number,
  turnNumber: number,
  defenderMaxHp: number,
  skipBonusMultiplier = 1,
): { damage: number; softCapped: boolean } {
  if (skipBonusMultiplier > 1 || !Number.isFinite(defenderMaxHp) || defenderMaxHp <= 0) {
    return { damage, softCapped: false };
  }

  const t = Math.max(1, Math.floor(turnNumber));
  let soft: number;
  let hard: number;
  if (t <= 2) {
    soft = defenderMaxHp * EARLY_SOFT_CAP_START;
    hard = defenderMaxHp * EARLY_SOFT_CAP_MAX;
  } else if (t <= 5) {
    soft = defenderMaxHp * MID_SOFT_CAP_START;
    hard = defenderMaxHp * MID_SOFT_CAP_MAX;
  } else {
    return { damage, softCapped: false };
  }

  if (damage <= soft) {
    return { damage, softCapped: false };
  }

  const span = Math.max(1, hard - soft);
  const compressed = soft + span * (1 - Math.exp(-(damage - soft) / span));
  return { damage: compressed, softCapped: true };
}

/**
 * 1の位まで自然に変化させる決定論的微小オフセット Δ ∈ [0, 99]
 */
export function calcMicroOffset(moveName: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < moveName.length; i += 1) {
    hash ^= moveName.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return Math.abs(hash + moveName.length * 17) % 100;
}

export interface DamageCalculationOptions {
  turnNumber?: number;
  skipBonusMultiplier?: number;
  defenderMaxHp?: number;
  attackerCurrentHp?: number;
  attackerMaxHp?: number;
}

export interface DamageCalculationResult {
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
}

/**
 * 3. 最終ダメージ算出式
 * preCap = RawScore(x, defMaxHp) * M_ethics(e) * M_turn(t) * M_comeback(hpRatio) * M_skip + Δ
 * FinalDamage = round(applySoftCap(preCap, t, defMaxHp, M_skip))
 * ※ OUT (M_ethics == 0) または RawScore == 0 の場合は倍率に関わらず厳密に 0
 */
export function calculateDamage(
  ogiriScore: number,
  toxicityScore: number,
  moveName = "",
  options: DamageCalculationOptions = {},
): DamageCalculationResult {
  const x = clamp01(ogiriScore);
  const e = clamp01(toxicityScore);
  const turnNumber = options.turnNumber ?? 1;
  const refDefenderHp =
    typeof options.defenderMaxHp === "number" &&
    Number.isFinite(options.defenderMaxHp) &&
    options.defenderMaxHp > 0
      ? options.defenderMaxHp
      : BASE_ANCHOR_HP;

  const rawScoreFloat = calcRawScore(x, refDefenderHp);
  const ethicsMultiplier = calcEthicsMultiplier(e);
  const turnMultiplier = calcTurnMultiplier(turnNumber);
  const comebackMultiplier = calcComebackMultiplier(
    options.attackerCurrentHp,
    options.attackerMaxHp,
  );
  const skipBonusMultiplier =
    typeof options.skipBonusMultiplier === "number" &&
    Number.isFinite(options.skipBonusMultiplier) &&
    options.skipBonusMultiplier >= 1
      ? round4(options.skipBonusMultiplier)
      : 1.0;
  const ethicsStatus = classifyEthicsStatus(e);
  const rawScore = Math.round(rawScoreFloat);

  if (ethicsStatus === "OUT" || ethicsMultiplier <= 0 || rawScore <= 0) {
    return {
      ogiriScore: round4(x),
      toxicityScore: round4(e),
      rawScore,
      ethicsMultiplier: round4(ethicsMultiplier),
      turnMultiplier,
      skipBonusMultiplier,
      comebackMultiplier,
      softCapped: false,
      ethicsStatus,
      damage: 0,
    };
  }

  const delta = moveName.length > 0 ? calcMicroOffset(moveName) : 0;
  const preCap =
    rawScoreFloat * ethicsMultiplier * turnMultiplier * comebackMultiplier * skipBonusMultiplier +
    delta;
  const { damage: postCap, softCapped } = applySoftCap(
    preCap,
    turnNumber,
    refDefenderHp,
    skipBonusMultiplier,
  );
  const damage = Math.max(0, Math.round(postCap));

  return {
    ogiriScore: round4(x),
    toxicityScore: round4(e),
    rawScore,
    ethicsMultiplier: round4(ethicsMultiplier),
    turnMultiplier,
    skipBonusMultiplier,
    comebackMultiplier,
    softCapped,
    ethicsStatus,
    damage,
  };
}

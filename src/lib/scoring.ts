import type { EthicsStatus } from "@/types/game";

export const MAX_DAMAGE = 10000;
export const TURN_BONUS_START_ROUND = 3;
export const TURN_BONUS_PER_ROUND = 0.2;
export const MAX_TURN_MULTIPLIER = 3.0;
export const SKIP_BONUS_MULTIPLIER = 2.5;
export const TIMEOUT_PENALTY_DAMAGE = 99999;

const GAUSSIAN_PEAK = 0.85;
const GAUSSIAN_SIGMA = 0.2;

const WEIGHT_SAFE = 1.0;
const WEIGHT_EDGY = 1.25;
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
 * 1. 基本点: ガウシアン重み付けスケーリング (0 ~ 10,000点)
 * RawScore(x) = 10000 * (0.7 * x^2 + 0.3 * exp(-((x - 0.85)^2) / (2 * sigma^2)))
 */
export function calcRawScore(ogiriScore: number): number {
  const x = clamp01(ogiriScore);
  const exponent = -((x - GAUSSIAN_PEAK) ** 2) / (2 * GAUSSIAN_SIGMA ** 2);
  return MAX_DAMAGE * (0.7 * x * x + 0.3 * Math.exp(exponent));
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
 * M_ethics(e) = (1.00*mu_safe + 1.25*mu_edgy + 0.00*mu_toxic) / (mu_safe + mu_edgy + mu_toxic)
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

/**
 * 2.3 ラウンド経過ダメージボーナス倍率（長期化防止）
 * 先攻・後攻の公平性のため、通しターン数ではなくラウンド数 (ceil(turnNumber / 2)) で算出する。
 * - Round 1〜2 (Turn 1〜4): 1.00
 * - Round 3〜10 (Turn 5〜20): 毎ラウンド +0.20 (1.20 〜 2.60、上限 3.00)
 */
export function calcTurnMultiplier(turnNumber: number): number {
  if (!Number.isFinite(turnNumber) || turnNumber <= 0) return 1.0;
  const round = Math.ceil(turnNumber / 2);
  if (round < TURN_BONUS_START_ROUND) return 1.0;
  const raw = 1.0 + TURN_BONUS_PER_ROUND * (round - (TURN_BONUS_START_ROUND - 1));
  return round4(Math.min(MAX_TURN_MULTIPLIER, raw));
}

export interface DamageCalculationOptions {
  turnNumber?: number;
  skipBonusMultiplier?: number;
}

export interface DamageCalculationResult {
  ogiriScore: number;
  toxicityScore: number;
  rawScore: number;
  ethicsMultiplier: number;
  turnMultiplier: number;
  skipBonusMultiplier: number;
  ethicsStatus: EthicsStatus;
  damage: number;
}

/**
 * 3. 最終ダメージ算出式
 * FinalDamage(x, e, turn, skipBonus) =
 *   min(round(10000 * M_turn * M_skip), round(RawScore(x) * M_ethics(e) * M_turn * M_skip) + Δ)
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
  const rawScoreFloat = calcRawScore(x);
  const ethicsMultiplier = calcEthicsMultiplier(e);
  const turnMultiplier = calcTurnMultiplier(options.turnNumber ?? 1);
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
      ethicsStatus,
      damage: 0,
    };
  }

  const effectiveMaxDamage = Math.round(MAX_DAMAGE * turnMultiplier * skipBonusMultiplier);
  const baseDamage = Math.round(rawScoreFloat * ethicsMultiplier * turnMultiplier * skipBonusMultiplier);
  const delta = moveName.length > 0 ? calcMicroOffset(moveName) : 0;
  const damage = Math.min(effectiveMaxDamage, Math.max(0, baseDamage + delta));

  return {
    ogiriScore: round4(x),
    toxicityScore: round4(e),
    rawScore,
    ethicsMultiplier: round4(ethicsMultiplier),
    turnMultiplier,
    skipBonusMultiplier,
    ethicsStatus,
    damage,
  };
}

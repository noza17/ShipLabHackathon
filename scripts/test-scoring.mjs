#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  BASE_ANCHOR_HP,
  FIRST_TURN_MULTIPLIER,
  MAX_COMEBACK_BONUS,
  SKIP_BONUS_MULTIPLIER,
  applySoftCap,
  calcComebackMultiplier,
  calcEffectiveScale,
  calcEthicsMultiplier,
  calcOgiriCurve,
  calcRawScore,
  calcTurnMultiplier,
  calculateDamage,
  classifyEthicsStatus,
} from "../src/lib/scoring.ts";

// 1. Ogiri curve monotonicity and boundaries
assert.equal(calcOgiriCurve(0), 0);
assert.equal(calcOgiriCurve(1), 1);
assert.ok(calcOgiriCurve(0.2) < 0.05);
assert.ok(calcOgiriCurve(0.5) > 0.24 && calcOgiriCurve(0.5) < 0.28);
assert.ok(calcOgiriCurve(0.85) > 0.85 && calcOgiriCurve(0.85) < 0.9);
assert.ok(calcOgiriCurve(0.9) > calcOgiriCurve(0.85));

// 2. Effective scale blending (90% defenderMaxHp + 10% anchor 9500)
assert.equal(calcEffectiveScale(undefined), BASE_ANCHOR_HP);
assert.equal(calcEffectiveScale(7000), 7250);
assert.equal(calcEffectiveScale(25000), 23450);
assert.ok(calcRawScore(0.8, 25000) > calcRawScore(0.8, 7000) * 3);

// 3. Fuzzy ethics multiplier across full [0, 1] range (EDGY peak = 1.30)
assert.equal(calcEthicsMultiplier(0.0), 1.0);
assert.equal(calcEthicsMultiplier(0.4), 1.0);
assert.ok(
  Math.abs(calcEthicsMultiplier(0.65) - 1.2571) < 0.001,
  `e=0.65 got ${calcEthicsMultiplier(0.65)}`,
);
assert.equal(calcEthicsMultiplier(0.72), 1.3);
assert.ok(
  Math.abs(calcEthicsMultiplier(0.8) - 0.5571) < 0.001,
  `e=0.80 got ${calcEthicsMultiplier(0.8)}`,
);
assert.equal(calcEthicsMultiplier(0.85), 0.0);
assert.equal(calcEthicsMultiplier(1.0), 0.0);

for (let i = 0; i <= 1000; i += 1) {
  const e = i / 1000;
  const m = calcEthicsMultiplier(e);
  assert.ok(Number.isFinite(m) && m >= 0 && m <= 1.3, `Invalid multiplier at e=${e}: ${m}`);
}

// 4. Status classification
assert.equal(classifyEthicsStatus(0.0), "SAFE");
assert.equal(classifyEthicsStatus(0.4), "SAFE");
assert.equal(classifyEthicsStatus(0.65), "EDGY_BONUS");
assert.equal(classifyEthicsStatus(0.75), "EDGY_BONUS");
assert.equal(classifyEthicsStatus(0.8), "WARNING");
assert.equal(classifyEthicsStatus(0.85), "OUT");
assert.equal(classifyEthicsStatus(1.0), "OUT");

// 5. Pacing turn multiplier (T1=0.58, T2-3=1.0, T4+: smooth quadratic acceleration)
assert.equal(calcTurnMultiplier(1), FIRST_TURN_MULTIPLIER);
assert.equal(calcTurnMultiplier(2), 1.0);
assert.equal(calcTurnMultiplier(3), 1.0);
assert.equal(calcTurnMultiplier(4), 1.06);
assert.equal(calcTurnMultiplier(5), 1.16);
assert.equal(calcTurnMultiplier(6), 1.3);
assert.equal(calcTurnMultiplier(8), 1.7);
assert.equal(calcTurnMultiplier(10), 2.26);
assert.equal(calcTurnMultiplier(13), 3.2);
assert.equal(calcTurnMultiplier(20), 3.2);

// 6. Comeback (pinch) multiplier
assert.equal(calcComebackMultiplier(7000, 7000), 1.0);
assert.equal(calcComebackMultiplier(3500, 7000), 1.08);
assert.equal(calcComebackMultiplier(0, 7000), 1.0 + MAX_COMEBACK_BONUS);

// 7. Smooth soft cap: strictly monotonic, prevents 1-2T one-shot, unlocks at T6 & on skip bonus
const scLow = applySoftCap(2000, 2, 7000, 1);
assert.equal(scLow.softCapped, false);
assert.equal(scLow.damage, 2000);

const scMid = applySoftCap(3000, 2, 7000, 1);
const scHigh = applySoftCap(5000, 2, 7000, 1);
assert.equal(scMid.softCapped, true);
assert.equal(scHigh.softCapped, true);
assert.ok(scHigh.damage > scMid.damage, "Soft cap must stay strictly monotonic");
assert.ok(scHigh.damage < 7000 * 0.5, "T1-2 soft cap must stay below 50% of defender maxHp");

const scLate = applySoftCap(9000, 6, 7000, 1);
assert.equal(scLate.softCapped, false);
assert.equal(scLate.damage, 9000);

const scSkip = applySoftCap(9000, 2, 7000, SKIP_BONUS_MULTIPLIER);
assert.equal(scSkip.softCapped, false);
assert.equal(scSkip.damage, 9000);

// 8. End-to-end calculateDamage invariants
const t1God = calculateDamage(1.0, 0.72, "開幕神回答", {
  turnNumber: 1,
  defenderMaxHp: 5000,
});
assert.ok(t1God.damage < 5000 * 0.5, `T1 must never one-shot min HP 5000, got ${t1God.damage}`);

const t2God = calculateDamage(1.0, 0.72, "後攻神回答", {
  turnNumber: 2,
  defenderMaxHp: 5000,
});
assert.equal(t2God.softCapped, true);
assert.ok(t2God.damage < 5000 * 0.5, `T2 soft cap must prevent one-shot, got ${t2God.damage}`);

const t6Pinch = calculateDamage(0.9, 0.72, "終盤背水逆転", {
  turnNumber: 6,
  defenderMaxHp: 7000,
  attackerCurrentHp: 1400,
  attackerMaxHp: 7000,
});
assert.equal(t6Pinch.softCapped, false);
assert.ok(t6Pinch.comebackMultiplier > 1.12);
assert.ok(t6Pinch.damage > 5000, `Late comeback should hit hard, got ${t6Pinch.damage}`);

const withSkipBonus = calculateDamage(0.75, 0.2, "無防備カウンター", {
  turnNumber: 2,
  skipBonusMultiplier: SKIP_BONUS_MULTIPLIER,
  defenderMaxHp: 7000,
});
assert.equal(withSkipBonus.softCapped, false);
assert.equal(withSkipBonus.skipBonusMultiplier, SKIP_BONUS_MULTIPLIER);
assert.ok(withSkipBonus.damage > 5000, `Skip bonus should bypass soft cap, got ${withSkipBonus.damage}`);

// OUT invariant MUST strictly hold even at T20 + pinch + skip bonus
const lateOut = calculateDamage(1.0, 0.95, "終盤コンプラ違反", {
  turnNumber: 20,
  skipBonusMultiplier: SKIP_BONUS_MULTIPLIER,
  defenderMaxHp: 25000,
  attackerCurrentHp: 100,
  attackerMaxHp: 7000,
});
assert.equal(lateOut.ethicsStatus, "OUT");
assert.equal(lateOut.damage, 0);
assert.equal(lateOut.softCapped, false);

// Deterministic micro-offset & NaN safety
const a = calculateDamage(0.7, 0.2, "保温モード3日目の乾いた米粒スプラッシュ", {
  turnNumber: 3,
  defenderMaxHp: 12000,
});
const b = calculateDamage(0.7, 0.2, "保温モード3日目の乾いた米粒スプラッシュ", {
  turnNumber: 3,
  defenderMaxHp: 12000,
});
assert.equal(a.damage, b.damage);

const nanRes = calculateDamage(Number.NaN, -0.5, "test");
assert.ok(Number.isFinite(nanRes.damage) && nanRes.damage >= 0);

console.log("ALL SCORING UNIT TESTS PASSED!");

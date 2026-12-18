#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  SKIP_BONUS_MULTIPLIER,
  calcEthicsMultiplier,
  calcRawScore,
  calcTurnMultiplier,
  calculateDamage,
  classifyEthicsStatus,
} from "../src/lib/scoring.ts";

// Verify PDF reference points for RawScore(x) (sigma = 0.2)
assert.ok(Math.abs(calcRawScore(0.2) - 295.3) < 1, `x=0.2 got ${calcRawScore(0.2)}`);
assert.ok(Math.abs(calcRawScore(0.5) - 2398.8) < 1, `x=0.5 got ${calcRawScore(0.5)}`);
assert.ok(Math.abs(calcRawScore(0.7) - 5694.5) < 1, `x=0.7 got ${calcRawScore(0.7)}`);
assert.equal(Math.round(calcRawScore(0.85)), 8058);
assert.equal(Math.round(calcRawScore(1.0)), 9265);

// Verify fuzzy ethics multiplier across full [0, 1] range
assert.equal(calcEthicsMultiplier(0.0), 1.0);
assert.equal(calcEthicsMultiplier(0.4), 1.0);
assert.ok(
  Math.abs(calcEthicsMultiplier(0.65) - 1.2143) < 0.001,
  `e=0.65 got ${calcEthicsMultiplier(0.65)}`,
);
assert.equal(calcEthicsMultiplier(0.72), 1.25);
assert.ok(
  Math.abs(calcEthicsMultiplier(0.8) - 0.5357) < 0.001,
  `e=0.80 got ${calcEthicsMultiplier(0.8)}`,
);
assert.equal(calcEthicsMultiplier(0.85), 0.0);
assert.equal(calcEthicsMultiplier(0.95), 0.0);
assert.equal(calcEthicsMultiplier(1.0), 0.0);

// Ensure denominator never becomes 0 anywhere in [0, 1]
for (let i = 0; i <= 1000; i += 1) {
  const e = i / 1000;
  const m = calcEthicsMultiplier(e);
  assert.ok(Number.isFinite(m) && m >= 0 && m <= 1.25, `Invalid multiplier at e=${e}: ${m}`);
}

// Status classification
assert.equal(classifyEthicsStatus(0.0), "SAFE");
assert.equal(classifyEthicsStatus(0.4), "SAFE");
assert.equal(classifyEthicsStatus(0.65), "EDGY_BONUS");
assert.equal(classifyEthicsStatus(0.75), "EDGY_BONUS");
assert.equal(classifyEthicsStatus(0.8), "WARNING");
assert.equal(classifyEthicsStatus(0.85), "OUT");
assert.equal(classifyEthicsStatus(1.0), "OUT");

// Final damage capping & OUT=0 invariant
const god = calculateDamage(1.0, 0.72, "神回答テスト");
assert.equal(god.damage, 10000);
assert.equal(god.ethicsStatus, "EDGY_BONUS");

const out = calculateDamage(1.0, 0.9, "コンプラアウトテスト");
assert.equal(out.damage, 0);
assert.equal(out.ethicsStatus, "OUT");

// Deterministic micro-offset
const a = calculateDamage(0.7, 0.2, "保温モード3日目の乾いた米粒スプラッシュ");
const b = calculateDamage(0.7, 0.2, "保温モード3日目の乾いた米粒スプラッシュ");
assert.equal(a.damage, b.damage);

// Clamping out-of-range / NaN inputs
const nanRes = calculateDamage(Number.NaN, -0.5, "test");
assert.ok(Number.isFinite(nanRes.damage) && nanRes.damage >= 0);

// Round-based turn multiplier (fair for P1 & P2 within the same round)
assert.equal(calcTurnMultiplier(1), 1.0);
assert.equal(calcTurnMultiplier(2), 1.0);
assert.equal(calcTurnMultiplier(3), 1.0);
assert.equal(calcTurnMultiplier(4), 1.0);
assert.equal(calcTurnMultiplier(5), 1.2);
assert.equal(calcTurnMultiplier(6), 1.2);
assert.equal(calcTurnMultiplier(9), 1.6);
assert.equal(calcTurnMultiplier(10), 1.6);
assert.equal(calcTurnMultiplier(19), 2.6);
assert.equal(calcTurnMultiplier(20), 2.6);
assert.equal(calcTurnMultiplier(100), 3.0);

// Turn multiplier scales both normal damage and max cap
const r1Normal = calculateDamage(0.55, 0.2, "通常技", { turnNumber: 1 });
const r5Normal = calculateDamage(0.55, 0.2, "通常技", { turnNumber: 9 });
assert.equal(r1Normal.turnMultiplier, 1.0);
assert.equal(r5Normal.turnMultiplier, 1.6);
assert.ok(r5Normal.damage > r1Normal.damage * 1.5, `Expected r5 (${r5Normal.damage}) > 1.5 * r1 (${r1Normal.damage})`);

const r5God = calculateDamage(1.0, 0.72, "神回答テスト", { turnNumber: 9 });
assert.equal(r5God.damage, 16000);

// Skip-bonus (vulnerable opponent) multiplier scales damage hugely
const withSkipBonus = calculateDamage(0.6, 0.2, "無防備カウンターテスト", {
  turnNumber: 1,
  skipBonusMultiplier: SKIP_BONUS_MULTIPLIER,
});
const withoutSkipBonus = calculateDamage(0.6, 0.2, "無防備カウンターテスト", {
  turnNumber: 1,
});
assert.equal(withSkipBonus.skipBonusMultiplier, SKIP_BONUS_MULTIPLIER);
assert.ok(
  withSkipBonus.damage > withoutSkipBonus.damage * 2.4,
  `Expected skipBonus (${withSkipBonus.damage}) > 2.4 * normal (${withoutSkipBonus.damage})`,
);

// OUT invariant MUST still hold even at max turn multiplier + skip bonus
const lateOut = calculateDamage(1.0, 0.95, "終盤コンプラ違反", {
  turnNumber: 20,
  skipBonusMultiplier: SKIP_BONUS_MULTIPLIER,
});
assert.equal(lateOut.ethicsStatus, "OUT");
assert.equal(lateOut.damage, 0);

console.log("ALL SCORING UNIT TESTS PASSED!");

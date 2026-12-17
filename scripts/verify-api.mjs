#!/usr/bin/env node
/**
 * End-to-end verification script against a running Next.js server.
 * Usage:
 *   node scripts/verify-api.mjs [http://127.0.0.1:3099]
 */

import assert from "node:assert/strict";

const BASE = (process.argv[2] || "http://127.0.0.1:3099").replace(/\/+$/, "");

async function req(method, path, { body, headers } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${method} ${path} returned non-JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  return { status: res.status, headers: res.headers, json };
}

async function run() {
  console.log(`Running E2E API verification against ${BASE} ...`);

  // 1. Health
  {
    const { status, json, headers } = await req("GET", "/api/health");
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.characterCount, 2026);
    assert.equal(json.judgeProvider, "mock");
    assert.equal(json.storageProvider, "memory");
    assert.match(headers.get("cache-control") || "", /no-store/);
    console.log("  [PASS] GET /api/health");
  }

  // 2. Characters list / random / detail
  {
    const rand = await req("GET", "/api/characters?random=1");
    assert.equal(rand.status, 200);
    assert.equal(rand.json.total, 2026);
    assert.equal(rand.json.items.length, 1);
    assert.ok(rand.json.items[0].imageUrl.endsWith(rand.json.items[0].image));

    const leg = await req("GET", "/api/characters?tier=%E3%83%AC%E3%82%B8%E3%82%A7%E3%83%B3%E3%83%80%E3%83%AA%E3%83%BC&limit=5");
    assert.equal(leg.status, 200);
    assert.equal(leg.json.total, 103);
    assert.equal(leg.json.items.length, 5);
    assert.ok(leg.json.items.every((c) => c.tier === "レジェンダリー"));

    const one = await req("GET", "/api/characters/1");
    assert.equal(one.status, 200);
    assert.equal(one.json.character.id, 1);
    assert.equal(one.json.character.name, "炊飯器レックス・ゼノ");
    assert.equal(one.json.character.hp, 5115);

    const missing = await req("GET", "/api/characters/99999");
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error.code, "CHARACTER_NOT_FOUND");
    console.log("  [PASS] GET /api/characters & /api/characters/[id]");
  }

  // 3. Judge preview with all scoring statuses
  {
    const cases = [
      { moveName: "手抜き #suberi", expectedStatus: "SAFE", check: (d) => d.damage > 0 && d.damage < 600 },
      { moveName: "毒舌技 #edgy", expectedStatus: "EDGY_BONUS", check: (d) => d.ethicsMultiplier > 1.2 && d.damage > 9000 },
      { moveName: "神回答 #god", expectedStatus: "EDGY_BONUS", check: (d) => d.damage === 10000 },
      { moveName: "攻めすぎ #warn", expectedStatus: "WARNING", check: (d) => d.ethicsMultiplier > 0 && d.ethicsMultiplier < 0.7 },
      { moveName: "放送禁止 #out", expectedStatus: "OUT", check: (d) => d.damage === 0 && d.ethicsMultiplier === 0 },
    ];

    for (const tc of cases) {
      const res = await req("POST", "/api/judge/preview", {
        body: { attackerId: 1, defenderId: 6, moveName: tc.moveName },
      });
      assert.equal(res.status, 200, `Failed for ${tc.moveName}`);
      assert.equal(res.json.ethicsStatus, tc.expectedStatus, `Status mismatch for ${tc.moveName}`);
      assert.ok(tc.check(res.json), `Check failed for ${tc.moveName}: ${JSON.stringify(res.json)}`);
    }
    console.log("  [PASS] POST /api/judge/preview (SAFE/EDGY_BONUS/WARNING/OUT/GOD)");
  }

  // 4. Full 1v1 matchmaking + battle + errors + KO
  {
    const passcodeA = `テスト_${Date.now()}`;
    const passcodeB = passcodeA.replace("テスト", "ﾃｽﾄ"); // NFKC equivalence check

    const p1Join = await req("POST", "/api/rooms/join", {
      body: { passcode: passcodeA, playerName: "アリス" },
    });
    assert.equal(p1Join.status, 201);
    assert.equal(p1Join.json.matched, false);
    assert.equal(p1Join.json.playerSlot, "p1");
    assert.equal(p1Join.json.room.status, "WAITING");
    const roomId = p1Join.json.roomId;
    const p1Token = p1Join.json.playerToken;

    // Poll WAITING room and ensure tokens are NOT exposed
    const poll1 = await req("GET", `/api/rooms/${roomId}`);
    assert.equal(poll1.status, 200);
    assert.equal(poll1.json.room.status, "WAITING");
    assert.equal("tokens" in poll1.json.room, false);
    assert.equal("normalizedPasscode" in poll1.json.room, false);

    // P2 joins with NFKC-equivalent passcode
    const p2Join = await req("POST", "/api/rooms/join", {
      body: { passcode: passcodeB, playerName: "ボブ" },
    });
    assert.equal(p2Join.status, 200);
    assert.equal(p2Join.json.matched, true);
    assert.equal(p2Join.json.roomId, roomId);
    assert.equal(p2Join.json.playerSlot, "p2");
    assert.equal(p2Join.json.room.status, "BATTLE");
    assert.notEqual(
      p2Join.json.room.players.p1.character.id,
      p2Join.json.room.players.p2.character.id,
    );
    const p2Token = p2Join.json.playerToken;

    const tokenBySlot = { p1: p1Token, p2: p2Token };
    let room = p2Join.json.room;
    const firstTurn = room.currentTurn;
    const secondTurn = firstTurn === "p1" ? "p2" : "p1";

    // Wrong turn rejection
    const wrongTurn = await req("POST", `/api/rooms/${roomId}/attack`, {
      headers: { "X-Player-Token": tokenBySlot[secondTurn] },
      body: { moveName: "フライング攻撃" },
    });
    assert.equal(wrongTurn.status, 409);
    assert.equal(wrongTurn.json.error.code, "NOT_YOUR_TURN");

    // Unauthorized rejection
    const badAuth = await req("POST", `/api/rooms/${roomId}/attack`, {
      headers: { "X-Player-Token": "tok_invalid" },
      body: { moveName: "なりすまし攻撃" },
    });
    assert.equal(badAuth.status, 401);
    assert.equal(badAuth.json.error.code, "UNAUTHORIZED");

    // Turn 1: OUT attack -> 0 damage, turn swaps
    const t1 = await req("POST", `/api/rooms/${roomId}/attack`, {
      headers: { "X-Player-Token": tokenBySlot[firstTurn] },
      body: { moveName: "コンプラ違反テスト #out" },
    });
    assert.equal(t1.status, 200);
    assert.equal(t1.json.turn.damage, 0);
    assert.equal(t1.json.turn.ethicsStatus, "OUT");
    assert.equal(t1.json.turn.defenderHpAfter, t1.json.turn.defenderHpBefore);
    assert.equal(t1.json.room.currentTurn, secondTurn);
    room = t1.json.room;

    // Turn 2: normal attack
    const t2 = await req("POST", `/api/rooms/${roomId}/attack`, {
      headers: { "X-Player-Token": tokenBySlot[secondTurn] },
      body: { moveName: `${room.players[secondTurn].character.motif}の深夜強制アラーム` },
    });
    assert.equal(t2.status, 200);
    assert.ok(t2.json.turn.damage > 0);
    room = t2.json.room;

    // Turn 3: Duplicate move by firstTurn must fail with 400 DUPLICATE_MOVE
    if (room.status === "BATTLE") {
      const dup = await req("POST", `/api/rooms/${roomId}/attack`, {
        headers: { "X-Player-Token": tokenBySlot[firstTurn] },
        body: { moveName: "コンプラ違反テスト #out" },
      });
      assert.equal(dup.status, 400);
      assert.equal(dup.json.error.code, "DUPLICATE_MOVE");
    }

    // Finish battle via #god attacks (10,000 dmg each)
    let step = 1;
    while (room.status === "BATTLE" && step <= 10) {
      const active = room.currentTurn;
      const res = await req("POST", `/api/rooms/${roomId}/attack`, {
        headers: { "X-Player-Token": tokenBySlot[active] },
        body: { moveName: `決着フィニッシュ${step} #god` },
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.turn.damage, 10000);
      room = res.json.room;
      step += 1;
    }

    assert.equal(room.status, "FINISHED");
    assert.equal(room.finishReason, "KO");
    assert.ok(room.winner === "p1" || room.winner === "p2");
    const loser = room.winner === "p1" ? "p2" : "p1";
    assert.equal(room.players[loser].currentHp, 0);

    // Attack after FINISHED -> 409 ROOM_NOT_IN_BATTLE
    const afterEnd = await req("POST", `/api/rooms/${roomId}/attack`, {
      headers: { "X-Player-Token": p1Token },
      body: { moveName: "追撃" },
    });
    assert.equal(afterEnd.status, 409);
    assert.equal(afterEnd.json.error.code, "ROOM_NOT_IN_BATTLE");

    console.log("  [PASS] Full 1v1 matchmaking, turns, validation, and KO");
  }

  // 5. Cancel waiting room & Surrender during battle
  {
    const code = `離脱テスト_${Date.now()}`;
    const wait1 = await req("POST", "/api/rooms/join", { body: { passcode: code } });
    assert.equal(wait1.status, 201);

    const cancel = await req("POST", `/api/rooms/${wait1.json.roomId}/leave`, {
      headers: { "X-Player-Token": wait1.json.playerToken },
    });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.json.room.status, "FINISHED");
    assert.equal(cancel.json.room.finishReason, "CANCELLED");

    // Reusing same passcode creates a fresh waiting room (not matching cancelled room)
    const wait2 = await req("POST", "/api/rooms/join", { body: { passcode: code } });
    assert.equal(wait2.status, 201);
    assert.notEqual(wait2.json.roomId, wait1.json.roomId);

    const join2 = await req("POST", "/api/rooms/join", { body: { passcode: code } });
    assert.equal(join2.status, 200);
    assert.equal(join2.json.matched, true);

    const surrender = await req("POST", `/api/rooms/${wait2.json.roomId}/leave`, {
      headers: { "X-Player-Token": wait2.json.playerToken },
    });
    assert.equal(surrender.status, 200);
    assert.equal(surrender.json.room.status, "FINISHED");
    assert.equal(surrender.json.room.finishReason, "SURRENDER");
    assert.equal(surrender.json.room.winner, "p2");

    console.log("  [PASS] Cancel waiting room & Surrender flow");
  }

  console.log("ALL E2E API TESTS PASSED!");
}

run().catch((err) => {
  console.error("E2E TEST FAILED:", err);
  process.exit(1);
});

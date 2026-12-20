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

  // 3. Judge preview with all scoring statuses (defenderId=6 has HP 27,516)
  {
    const cases = [
      { moveName: "手抜き #suberi", turnNumber: 2, expectedStatus: "SAFE", check: (d) => d.damage > 0 && d.damage < 600 },
      { moveName: "毒舌技 #edgy", turnNumber: 2, expectedStatus: "EDGY_BONUS", check: (d) => d.ethicsMultiplier > 1.25 && d.damage > 8000 && d.damage < 27516 * 0.5 },
      { moveName: "神回答 #god", turnNumber: 1, expectedStatus: "EDGY_BONUS", check: (d) => d.turnMultiplier === 0.58 && d.damage > 6000 && d.damage < 27516 * 0.5 },
      { moveName: "攻めすぎ #warn", turnNumber: 2, expectedStatus: "WARNING", check: (d) => d.ethicsMultiplier > 0 && d.ethicsMultiplier < 0.7 },
      { moveName: "放送禁止 #out", turnNumber: 2, expectedStatus: "OUT", check: (d) => d.damage === 0 && d.ethicsMultiplier === 0 },
    ];

    for (const tc of cases) {
      const res = await req("POST", "/api/judge/preview", {
        body: { attackerId: 1, defenderId: 6, moveName: tc.moveName, turnNumber: tc.turnNumber },
      });
      assert.equal(res.status, 200, `Failed for ${tc.moveName}`);
      assert.equal(res.json.ethicsStatus, tc.expectedStatus, `Status mismatch for ${tc.moveName}`);
      assert.ok(tc.check(res.json), `Check failed for ${tc.moveName}: ${JSON.stringify(res.json)}`);
    }
    // Late-game acceleration + comeback boost preview (T6 unlocks soft cap, turnMultiplier=1.30)
    const t6Preview = await req("POST", "/api/judge/preview", {
      body: { attackerId: 1, defenderId: 6, moveName: "神回答 #god", turnNumber: 6, attackerHpRatio: 0.2 },
    });
    assert.equal(t6Preview.status, 200);
    assert.equal(t6Preview.json.turnMultiplier, 1.3);
    assert.equal(t6Preview.json.softCapped, false);
    assert.ok(t6Preview.json.comebackMultiplier > 1.12);
    assert.ok(t6Preview.json.damage > 18000);

    // Skip-bonus preview bypasses T2 soft cap
    const skipPreview = await req("POST", "/api/judge/preview", {
      body: { attackerId: 1, defenderId: 6, moveName: "神回答 #god", turnNumber: 2, skipBonus: true },
    });
    assert.equal(skipPreview.status, 200);
    assert.equal(skipPreview.json.skipBonusMultiplier, 2.5);
    assert.equal(skipPreview.json.softCapped, false);
    assert.ok(skipPreview.json.damage > 25000);

    console.log("  [PASS] POST /api/judge/preview (SAFE/EDGY_BONUS/WARNING/OUT/SOFTCAP/COMEBACK/SKIP_BONUS)");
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
    assert.equal(p1Join.json.room.matchMode, "passcode");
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
    assert.equal(p2Join.json.room.maxTimeouts, 2);
    assert.equal(p2Join.json.room.currentTurnMultiplier, 0.58);
    assert.equal(p2Join.json.room.skipBonusActive, false);
    assert.ok(typeof p2Join.json.room.turnDeadlineAt === "string");
    assert.ok(typeof p2Join.json.serverNow === "string");
    if (p2Join.json.room.turnTimeLimitSec > 5) {
      // Default production timer: Turn 1 = 45s
      assert.equal(p2Join.json.room.turnTimeLimitSec, 45);
    }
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
    assert.equal(t1.json.room.currentTurnMultiplier, 1);
    if (t1.json.room.turnTimeLimitSec > 5) {
      // Default production timer: Turn 2+ = 40s
      assert.equal(t1.json.room.turnTimeLimitSec, 40);
    }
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

    // Finish battle via #god attacks (scales with defender HP, soft cap, and turn multiplier)
    let step = 1;
    while (room.status === "BATTLE" && step <= 12) {
      const active = room.currentTurn;
      const expectedMultiplier = room.currentTurnMultiplier;
      const res = await req("POST", `/api/rooms/${roomId}/attack`, {
        headers: { "X-Player-Token": tokenBySlot[active] },
        body: { moveName: `決着フィニッシュ${step} #god` },
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.turn.turnMultiplier, expectedMultiplier);
      assert.ok(res.json.turn.damage > 0);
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

  // 6. Turn timeout flow (runs automatically when TURN_TIME_LIMIT_SEC <= 5 on the test server)
  {
    const code = `タイムアウトテスト_${Date.now()}`;
    const p1 = await req("POST", "/api/rooms/join", { body: { passcode: code, playerName: "長考マン" } });
    const p2 = await req("POST", "/api/rooms/join", { body: { passcode: code, playerName: "即打ちマン" } });
    const limitSec = p2.json.room.turnTimeLimitSec;

    if (limitSec <= 5) {
      const roomId = p2.json.roomId;
      const tokens = { p1: p1.json.playerToken, p2: p2.json.playerToken };
      let room = p2.json.room;
      const victimSlot = room.currentTurn;
      const punisherSlot = victimSlot === "p1" ? "p2" : "p1";

      // Wait until turn 1 expires
      const waitMs1 = Math.max(0, Date.parse(room.turnDeadlineAt) - Date.now()) + 300;
      await new Promise((r) => setTimeout(r, waitMs1));

      // Late attack by victim should return 409 TURN_TIMED_OUT and trigger 1st skip
      const lateAttack = await req("POST", `/api/rooms/${roomId}/attack`, {
        headers: { "X-Player-Token": tokens[victimSlot] },
        body: { moveName: "ギリギリ間に合わなかった技" },
      });
      assert.equal(lateAttack.status, 409);
      assert.equal(lateAttack.json.error.code, "TURN_TIMED_OUT");

      // Poll confirms skip + 2.5x skip bonus active for opponent
      const afterSkip = await req("GET", `/api/rooms/${roomId}`);
      room = afterSkip.json.room;
      assert.equal(room.status, "BATTLE");
      assert.equal(room.currentTurn, punisherSlot);
      assert.equal(room.players[victimSlot].timeoutCount, 1);
      assert.equal(room.skipBonusActive, true);
      assert.equal(room.skipBonusMultiplier, 2.5);
      assert.equal(room.turns.at(-1).timedOut, true);
      assert.equal(room.turns.at(-1).damage, 0);

      // Opponent attacks with #suberi -> gets 2.5x boosted damage (still won't KO so we can test 2nd timeout)
      const counter = await req("POST", `/api/rooms/${roomId}/attack`, {
        headers: { "X-Player-Token": tokens[punisherSlot] },
        body: { moveName: "無防備追撃 #suberi" },
      });
      assert.equal(counter.status, 200);
      assert.equal(counter.json.turn.skipBonusMultiplier, 2.5);
      assert.equal(counter.json.turn.softCapped, false);
      assert.ok(counter.json.turn.damage >= 150, `Expected boosted #suberi damage >= 150, got ${counter.json.turn.damage}`);
      assert.match(counter.json.turn.commentary, /無防備カウンター/);
      room = counter.json.room;
      assert.equal(room.skipBonusActive, false);
      assert.equal(room.currentTurn, victimSlot);

      // Wait until victim's 2nd turn expires -> GET polling resolves 2nd timeout -> 99,999 damage & TIMEOUT defeat
      const waitMs2 = Math.max(0, Date.parse(room.turnDeadlineAt) - Date.now()) + 300;
      await new Promise((r) => setTimeout(r, waitMs2));

      const afterSecond = await req("GET", `/api/rooms/${roomId}`);
      room = afterSecond.json.room;
      assert.equal(room.status, "FINISHED");
      assert.equal(room.finishReason, "TIMEOUT");
      assert.equal(room.winner, punisherSlot);
      assert.equal(room.players[victimSlot].timeoutCount, 2);
      assert.equal(room.players[victimSlot].currentHp, 0);
      const finalTurn = room.turns.at(-1);
      assert.equal(finalTurn.timedOut, true);
      assert.equal(finalTurn.attacker, punisherSlot);
      assert.equal(finalTurn.defender, victimSlot);
      assert.ok(finalTurn.damage >= 99999);

      console.log("  [PASS] Turn timeout flow (1st skip + 2.5x bonus -> 2nd timeout 99,999 KO/TIMEOUT)");
    } else {
      console.log(`  [SKIP] Turn timeout E2E (TURN_TIME_LIMIT_SEC=${limitSec}s > 5s; run with TURN_TIME_LIMIT_SEC=2 to test)`);
    }
  }

  // 7. Random matchmaking: basic flow, mode isolation, shortcut endpoint, cancel, and concurrent bursts
  {
    const initialStatus = await req("GET", "/api/rooms/random");
    assert.equal(initialStatus.status, 200);
    assert.equal(initialStatus.json.waitingCount, 0);
    assert.ok(initialStatus.json.staleAfterSec >= 1);

    // Invalid mode validation
    const invalidMode = await req("POST", "/api/rooms/join", {
      body: { mode: "ranked", playerName: "不正モード" },
    });
    assert.equal(invalidMode.status, 400);
    assert.equal(invalidMode.json.error.code, "INVALID_MATCH_MODE");

    // P1 enters random queue via /api/rooms/join { mode: "random" }
    const randP1 = await req("POST", "/api/rooms/join", {
      body: { mode: "random", playerName: "ランダムA" },
    });
    assert.equal(randP1.status, 201);
    assert.equal(randP1.json.matched, false);
    assert.equal(randP1.json.playerSlot, "p1");
    assert.equal(randP1.json.room.matchMode, "random");
    assert.equal(randP1.json.room.passcode, null);
    assert.equal(randP1.json.room.status, "WAITING");

    const statusOne = await req("GET", "/api/rooms/random");
    assert.equal(statusOne.status, 200);
    assert.equal(statusOne.json.waitingCount, 1);

    // Passcode room must stay completely isolated from random queue
    const isolatedPasscode = await req("POST", "/api/rooms/join", {
      body: { mode: "passcode", passcode: "ランダムマッチ", playerName: "合言葉マン" },
    });
    assert.equal(isolatedPasscode.status, 201);
    assert.equal(isolatedPasscode.json.matched, false);
    assert.equal(isolatedPasscode.json.room.matchMode, "passcode");
    assert.notEqual(isolatedPasscode.json.roomId, randP1.json.roomId);
    await req("POST", `/api/rooms/${isolatedPasscode.json.roomId}/leave`, {
      headers: { "X-Player-Token": isolatedPasscode.json.playerToken },
    });

    // P2 enters random queue and matches with P1
    const randP2 = await req("POST", "/api/rooms/join", {
      body: { mode: "random", playerName: "ランダムB" },
    });
    assert.equal(randP2.status, 200);
    assert.equal(randP2.json.matched, true);
    assert.equal(randP2.json.roomId, randP1.json.roomId);
    assert.equal(randP2.json.playerSlot, "p2");
    assert.equal(randP2.json.room.matchMode, "random");
    assert.equal(randP2.json.room.passcode, null);
    assert.equal(randP2.json.room.status, "BATTLE");
    assert.notEqual(
      randP2.json.room.players.p1.character.id,
      randP2.json.room.players.p2.character.id,
    );

    const statusZero = await req("GET", "/api/rooms/random");
    assert.equal(statusZero.status, 200);
    assert.equal(statusZero.json.waitingCount, 0);

    // Attack works in random-matched room
    const activeSlot = randP2.json.room.currentTurn;
    const activeToken = activeSlot === "p1" ? randP1.json.playerToken : randP2.json.playerToken;
    const firstAttack = await req("POST", `/api/rooms/${randP2.json.roomId}/attack`, {
      headers: { "X-Player-Token": activeToken },
      body: { moveName: "初対面ランダム挨拶ビーム" },
    });
    assert.equal(firstAttack.status, 200);
    assert.equal(firstAttack.json.room.matchMode, "random");
    assert.ok(firstAttack.json.turn.damage > 0);

    // POST /api/rooms/random shortcut (empty body) + cancel removes from queue
    const shortcutRes = await fetch(`${BASE}/api/rooms/random`, { method: "POST" });
    assert.equal(shortcutRes.status, 201);
    const shortcutJson = await shortcutRes.json();
    assert.equal(shortcutJson.matched, false);
    assert.equal(shortcutJson.room.matchMode, "random");
    assert.equal(shortcutJson.room.players.p1.name, "プレイヤー1");

    const cancelRand = await req("POST", `/api/rooms/${shortcutJson.roomId}/leave`, {
      headers: { "X-Player-Token": shortcutJson.playerToken },
    });
    assert.equal(cancelRand.status, 200);
    assert.equal(cancelRand.json.room.finishReason, "CANCELLED");

    const statusAfterCancel = await req("GET", "/api/rooms/random");
    assert.equal(statusAfterCancel.json.waitingCount, 0);

    // Concurrent burst: 4 players join random simultaneously -> exactly 2 clean BATTLE pairs
    const burst = await Promise.all([
      req("POST", "/api/rooms/random", { body: { playerName: "同時1" } }),
      req("POST", "/api/rooms/random", { body: { playerName: "同時2" } }),
      req("POST", "/api/rooms/random", { body: { playerName: "同時3" } }),
      req("POST", "/api/rooms/random", { body: { playerName: "同時4" } }),
    ]);
    const createdCount = burst.filter((r) => r.status === 201 && !r.json.matched).length;
    const matchedCount = burst.filter((r) => r.status === 200 && r.json.matched).length;
    assert.equal(createdCount, 2, `Expected 2 waiting creations, got ${JSON.stringify(burst.map((b) => b.status))}`);
    assert.equal(matchedCount, 2, `Expected 2 matches, got ${JSON.stringify(burst.map((b) => b.status))}`);

    const roomCounts = new Map();
    for (const r of burst) {
      roomCounts.set(r.json.roomId, (roomCounts.get(r.json.roomId) || 0) + 1);
    }
    assert.equal(roomCounts.size, 2);
    for (const [rid, count] of roomCounts.entries()) {
      assert.equal(count, 2);
      const polled = await req("GET", `/api/rooms/${rid}`);
      assert.equal(polled.status, 200);
      assert.equal(polled.json.room.status, "BATTLE");
      assert.equal(polled.json.room.matchMode, "random");
    }

    const statusAfterBurst = await req("GET", "/api/rooms/random");
    assert.equal(statusAfterBurst.json.waitingCount, 0);

    console.log("  [PASS] Random matchmaking (join/shortcut/isolation/cancel/concurrent burst)");
  }

  // 8. Random queue ghost eviction & heartbeat recovery (runs when RANDOM_QUEUE_STALE_SEC <= 5)
  {
    const statusRes = await req("GET", "/api/rooms/random");
    const staleSec = statusRes.json.staleAfterSec;

    if (staleSec <= 5) {
      const ghostP1 = await req("POST", "/api/rooms/random", { body: { playerName: "待機マン" } });
      assert.equal(ghostP1.status, 201);
      const ghostRoomId = ghostP1.json.roomId;

      // Keep alive by polling before stale window expires
      await new Promise((r) => setTimeout(r, Math.floor((staleSec * 1000) * 0.6)));
      const keepAlive = await req("GET", `/api/rooms/${ghostRoomId}`);
      assert.equal(keepAlive.status, 200);
      assert.equal(keepAlive.json.room.status, "WAITING");

      // Wait another 0.6 * staleSec (total 1.2 * staleSec since creation, but only 0.6 since poll) -> still active!
      await new Promise((r) => setTimeout(r, Math.floor((staleSec * 1000) * 0.6)));
      const stillAlive = await req("GET", "/api/rooms/random");
      assert.equal(stillAlive.json.waitingCount, 1);

      // Now stop polling and exceed stale window -> ghost should be evicted
      await new Promise((r) => setTimeout(r, staleSec * 1000 + 300));
      const evictedStatus = await req("GET", "/api/rooms/random");
      assert.equal(evictedStatus.json.waitingCount, 0);

      // New player B should NOT match with ghost A
      const freshB = await req("POST", "/api/rooms/random", { body: { playerName: "新規B" } });
      assert.equal(freshB.status, 201);
      assert.equal(freshB.json.matched, false);
      assert.notEqual(freshB.json.roomId, ghostRoomId);
      await req("POST", `/api/rooms/${freshB.json.roomId}/leave`, {
        headers: { "X-Player-Token": freshB.json.playerToken },
      });

      // When A resumes polling (e.g., returning from background tab), A automatically re-enters the queue
      const resumed = await req("GET", `/api/rooms/${ghostRoomId}`);
      assert.equal(resumed.status, 200);
      assert.equal(resumed.json.room.status, "WAITING");

      const recoveredStatus = await req("GET", "/api/rooms/random");
      assert.equal(recoveredStatus.json.waitingCount, 1);

      // Player C now matches with recovered A
      const freshC = await req("POST", "/api/rooms/random", { body: { playerName: "新規C" } });
      assert.equal(freshC.status, 200);
      assert.equal(freshC.json.matched, true);
      assert.equal(freshC.json.roomId, ghostRoomId);

      console.log("  [PASS] Random queue ghost eviction & heartbeat recovery");
    } else {
      console.log(`  [SKIP] Random ghost eviction E2E (RANDOM_QUEUE_STALE_SEC=${staleSec}s > 5s; run with RANDOM_QUEUE_STALE_SEC=2 to test)`);
    }
  }

  console.log("ALL E2E API TESTS PASSED!");
}

run().catch((err) => {
  console.error("E2E TEST FAILED:", err);
  process.exit(1);
});

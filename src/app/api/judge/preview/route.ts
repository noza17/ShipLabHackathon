import { normalizeMoveName } from "@/lib/battle";
import { getCharacterById } from "@/lib/characters";
import { ApiError, jsonError, jsonOk, parseJsonBody } from "@/lib/errors";
import { evaluateMove } from "@/lib/judge";
import { SKIP_BONUS_MULTIPLIER, calculateDamage } from "@/lib/scoring";
import type { JudgePreviewRequest, JudgePreviewResponse } from "@/types/game";

export async function POST(req: Request) {
  try {
    const body = await parseJsonBody<Partial<JudgePreviewRequest>>(req);

    const attackerId = Number(body.attackerId);
    const defenderId = Number(body.defenderId);
    if (!Number.isInteger(attackerId) || !Number.isInteger(defenderId)) {
      throw new ApiError(400, "INVALID_CHARACTER_ID", "attackerId と defenderId は整数で指定してください。");
    }

    const attacker = getCharacterById(attackerId);
    const defender = getCharacterById(defenderId);
    if (!attacker || !defender) {
      throw new ApiError(404, "CHARACTER_NOT_FOUND", "指定されたキャラクターが見つかりません。");
    }

    const moveName = normalizeMoveName(body.moveName);
    const turnNumber =
      typeof body.turnNumber === "number" && Number.isInteger(body.turnNumber) && body.turnNumber >= 1
        ? body.turnNumber
        : 1;
    const skipBonusMultiplier = body.skipBonus === true ? SKIP_BONUS_MULTIPLIER : 1;
    const attackerHpRatio =
      typeof body.attackerHpRatio === "number" && Number.isFinite(body.attackerHpRatio)
        ? Math.max(0, Math.min(1, body.attackerHpRatio))
        : 1;
    const previousMoves = Array.isArray(body.previousMoves)
      ? body.previousMoves.filter((m): m is string => typeof m === "string")
      : [];

    const judgeResult = await evaluateMove({
      attacker,
      defender,
      moveName,
      turnNumber,
      previousMoves,
    });

    const scored = calculateDamage(judgeResult.ogiriScore, judgeResult.toxicityScore, moveName, {
      turnNumber,
      skipBonusMultiplier,
      defenderMaxHp: defender.hp,
      attackerCurrentHp: Math.round(attacker.hp * attackerHpRatio),
      attackerMaxHp: attacker.hp,
    });

    const response: JudgePreviewResponse = {
      attacker,
      defender,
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
      commentary: judgeResult.commentary,
      provider: judgeResult.provider,
    };

    return jsonOk(response);
  } catch (err) {
    return jsonError(err);
  }
}

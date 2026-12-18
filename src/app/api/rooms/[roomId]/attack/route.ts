import { executeAttack } from "@/lib/battle";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/errors";
import type { AttackRequest, AttackResponse } from "@/types/game";

interface RouteContext {
  params: Promise<{ roomId: string }>;
}

export async function POST(req: Request, context: RouteContext) {
  try {
    const { roomId } = await context.params;
    const body = await parseJsonBody<Partial<AttackRequest>>(req);
    const token = req.headers.get("x-player-token") ?? body.playerToken;

    const result = await executeAttack({
      roomId,
      playerToken: token,
      moveName: body.moveName,
    });

    return jsonOk<AttackResponse>(result);
  } catch (err) {
    return jsonError(err);
  }
}

import { joinOrCreateRoom } from "@/lib/battle";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/errors";
import type { JoinRoomRequest, JoinRoomResponse } from "@/types/game";

export async function POST(req: Request) {
  try {
    const body = await parseJsonBody<Partial<JoinRoomRequest>>(req);
    const result = await joinOrCreateRoom({
      passcode: body.passcode,
      playerName: body.playerName,
    });

    return jsonOk<JoinRoomResponse>(result, result.matched ? 200 : 201);
  } catch (err) {
    return jsonError(err);
  }
}

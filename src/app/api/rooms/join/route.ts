import { joinOrCreateRoom } from "@/lib/battle";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/errors";
import type { JoinRoomResponse } from "@/types/game";

interface RawJoinRoomBody {
  mode?: unknown;
  passcode?: unknown;
  playerName?: unknown;
}

export async function POST(req: Request) {
  try {
    const body = await parseJsonBody<RawJoinRoomBody>(req);
    const result = await joinOrCreateRoom({
      mode: body.mode,
      passcode: body.passcode,
      playerName: body.playerName,
    });

    return jsonOk<JoinRoomResponse>(result, result.matched ? 200 : 201);
  } catch (err) {
    return jsonError(err);
  }
}

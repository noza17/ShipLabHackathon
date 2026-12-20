import { connection } from "next/server";
import { getRandomQueueStatus, joinRandomRoom } from "@/lib/battle";
import { ApiError, jsonError, jsonOk } from "@/lib/errors";
import type {
  JoinRoomResponse,
  RandomJoinRequest,
  RandomQueueStatusResponse,
} from "@/types/game";

export async function GET() {
  await connection();
  try {
    const status = await getRandomQueueStatus();
    return jsonOk<RandomQueueStatusResponse>(status);
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    let playerName: unknown;
    const text = await req.text();
    if (text.trim().length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ApiError(400, "INVALID_JSON", "リクエストボディのJSON解析に失敗しました。");
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new ApiError(400, "INVALID_JSON", "JSONオブジェクト形式で送信してください。");
      }
      playerName = (parsed as Partial<RandomJoinRequest>).playerName;
    }

    const result = await joinRandomRoom({ playerName });
    return jsonOk<JoinRoomResponse>(result, result.matched ? 200 : 201);
  } catch (err) {
    return jsonError(err);
  }
}

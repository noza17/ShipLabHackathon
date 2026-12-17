import { connection } from "next/server";
import { getPublicRoom } from "@/lib/battle";
import { jsonError, jsonOk } from "@/lib/errors";
import type { RoomResponse } from "@/types/game";

interface RouteContext {
  params: Promise<{ roomId: string }>;
}

export async function GET(_req: Request, context: RouteContext) {
  await connection();
  try {
    const { roomId } = await context.params;
    const room = await getPublicRoom(roomId);
    return jsonOk<RoomResponse>({ room });
  } catch (err) {
    return jsonError(err);
  }
}

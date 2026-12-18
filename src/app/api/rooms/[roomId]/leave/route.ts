import { leaveOrSurrender } from "@/lib/battle";
import { jsonError, jsonOk } from "@/lib/errors";
import type { LeaveRequest, LeaveResponse } from "@/types/game";

interface RouteContext {
  params: Promise<{ roomId: string }>;
}

export async function POST(req: Request, context: RouteContext) {
  try {
    const { roomId } = await context.params;

    let bodyToken: string | undefined;
    try {
      const text = await req.text();
      if (text.trim().length > 0) {
        const parsed = JSON.parse(text) as Partial<LeaveRequest>;
        if (typeof parsed?.playerToken === "string") {
          bodyToken = parsed.playerToken;
        }
      }
    } catch {
      // Header token takes priority; ignore malformed optional body
    }

    const token = req.headers.get("x-player-token") ?? bodyToken;
    const result = await leaveOrSurrender({ roomId, playerToken: token });
    return jsonOk<LeaveResponse>(result);
  } catch (err) {
    return jsonError(err);
  }
}

import { connection } from "next/server";
import { getCharacterById } from "@/lib/characters";
import { ApiError, jsonError, jsonOk } from "@/lib/errors";
import type { Character } from "@/types/game";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_req: Request, context: RouteContext) {
  await connection();
  try {
    const { id: rawId } = await context.params;
    if (!/^\d+$/.test(rawId)) {
      throw new ApiError(400, "INVALID_CHARACTER_ID", "キャラクターIDは正の整数で指定してください。");
    }

    const id = Number.parseInt(rawId, 10);
    const character = getCharacterById(id);
    if (!character) {
      throw new ApiError(404, "CHARACTER_NOT_FOUND", `ID=${id} のキャラクターは存在しません。`);
    }

    return jsonOk<{ character: Character }>({ character });
  } catch (err) {
    return jsonError(err);
  }
}

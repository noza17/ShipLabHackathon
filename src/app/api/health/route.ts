import { connection } from "next/server";
import { getCharacterCount } from "@/lib/characters";
import { jsonError, jsonOk } from "@/lib/errors";
import { getActiveJudgeProviderType } from "@/lib/judge";
import { getActiveStorageProviderType } from "@/lib/store";
import type { HealthResponse } from "@/types/game";

export async function GET() {
  await connection();
  try {
    const payload: HealthResponse = {
      ok: true,
      characterCount: getCharacterCount(),
      judgeProvider: getActiveJudgeProviderType(),
      storageProvider: getActiveStorageProviderType(),
      timestamp: new Date().toISOString(),
    };
    return jsonOk(payload);
  } catch (err) {
    return jsonError(err);
  }
}

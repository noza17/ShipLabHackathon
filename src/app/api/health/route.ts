import { connection } from "next/server";
import { getCharacterCount } from "@/lib/characters";
import { jsonError, jsonOk } from "@/lib/errors";
import { getActiveJudgeProviderType } from "@/lib/judge";
import { getActiveStorageProviderType, getStorageWarnings } from "@/lib/store";
import type { HealthResponse } from "@/types/game";

export async function GET() {
  await connection();
  try {
    const warnings = getStorageWarnings();
    const payload: HealthResponse = {
      ok: true,
      characterCount: getCharacterCount(),
      judgeProvider: getActiveJudgeProviderType(),
      storageProvider: getActiveStorageProviderType(),
      ...(warnings.length > 0 ? { warnings } : {}),
      timestamp: new Date().toISOString(),
    };
    return jsonOk(payload);
  } catch (err) {
    return jsonError(err);
  }
}

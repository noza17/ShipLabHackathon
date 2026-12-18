import { ApiError } from "@/lib/errors";
import { calculateDamage, clamp01 } from "@/lib/scoring";
import { generateFallbackCommentary } from "./mock";
import type { JudgeInput, JudgeProvider, JudgeRawOutput } from "./types";

interface AdaptionResponseShape {
  ogiri_score?: number;
  ogiriScore?: number;
  toxicity_score?: number;
  toxicityScore?: number;
  commentary?: string;
}

export class AdaptionJudgeProvider implements JudgeProvider {
  readonly type = "adaption" as const;

  async evaluate(input: JudgeInput): Promise<JudgeRawOutput> {
    const url = process.env.ADAPTION_API_URL?.trim();
    if (!url) {
      throw new ApiError(
        503,
        "ADAPTION_NOT_CONFIGURED",
        "ADAPTION_API_URL が設定されていません。",
      );
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const apiKey = process.env.ADAPTION_API_KEY?.trim();
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timeoutMs = Number.parseInt(process.env.ADAPTION_TIMEOUT_MS || "15000", 10);
    const timer = setTimeout(() => controller.abort(), Number.isFinite(timeoutMs) ? timeoutMs : 15000);

    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          attacker: {
            id: input.attacker.id,
            name: input.attacker.name,
            motif: input.attacker.motif,
            tier: input.attacker.tier,
          },
          defender: {
            id: input.defender.id,
            name: input.defender.name,
            motif: input.defender.motif,
            tier: input.defender.tier,
          },
          moveName: input.moveName,
          turnNumber: input.turnNumber,
          previousMoves: input.previousMoves,
        }),
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new ApiError(
          502,
          "ADAPTION_UPSTREAM_ERROR",
          `Adaption APIエラー (HTTP ${res.status}): ${detail.slice(0, 120)}`,
        );
      }

      const data = (await res.json()) as AdaptionResponseShape;
      const rawX = data.ogiri_score ?? data.ogiriScore;
      const rawE = data.toxicity_score ?? data.toxicityScore;

      if (typeof rawX !== "number" || typeof rawE !== "number") {
        throw new ApiError(
          502,
          "ADAPTION_INVALID_RESPONSE",
          "Adaption APIのレスポンスに ogiri_score / toxicity_score が含まれていません。",
        );
      }

      const ogiriScore = clamp01(rawX);
      const toxicityScore = clamp01(rawE);
      const preview = calculateDamage(ogiriScore, toxicityScore, input.moveName);
      const commentary =
        typeof data.commentary === "string" && data.commentary.trim().length > 0
          ? data.commentary.trim()
          : generateFallbackCommentary(input, preview.ogiriScore, preview.ethicsStatus);

      return {
        ogiriScore: preview.ogiriScore,
        toxicityScore: preview.toxicityScore,
        commentary,
        provider: this.type,
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(
        504,
        "ADAPTION_REQUEST_FAILED",
        "Adaption推論サーバーへの接続に失敗またはタイムアウトしました。",
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

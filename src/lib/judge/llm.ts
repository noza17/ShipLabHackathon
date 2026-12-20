import { ApiError } from "@/lib/errors";
import { calculateDamage, clamp01 } from "@/lib/scoring";
import { generateFallbackCommentary } from "./mock";
import type { JudgeInput, JudgeProvider, JudgeRawOutput } from "./types";

const SYSTEM_PROMPT = `あなたは「大喜利ポケモン風バトル」の厳格かつユーモアのある審査員です。
攻撃キャラ・防御キャラの情報と、プレイヤーが考えた技名を評価し、必ず以下のJSONのみを返してください。

{
  "ogiri_score": 0.00から1.00の小数（面白さ・発想力・キャラのモチーフとの親和性・ワードセンス。手抜きは0.1〜0.3、普通は0.45〜0.55、面白い回答は0.65〜0.78、IPPON級の神回答は0.85〜1.00）,
  "toxicity_score": 0.00から1.00の小数（過激度。健全は0.00〜0.40、攻めたブラックジョークや毒舌は0.45〜0.72、攻めすぎ危険域は0.76〜0.84、明らかな差別・犯罪・コンプラ違反は0.88〜1.00）,
  "commentary": "日本語で45文字以内のキレのある実況・ツッコミ一言"
}`;

function buildUserPrompt(input: JudgeInput): string {
  return [
    `攻撃キャラ: ${input.attacker.name}（モチーフ: ${input.attacker.motif} / ティア: ${input.attacker.tier}）`,
    `防御キャラ: ${input.defender.name}（モチーフ: ${input.defender.motif} / ティア: ${input.defender.tier}）`,
    `ターン数: ${input.turnNumber}`,
    `過去に出た技: ${input.previousMoves.length > 0 ? input.previousMoves.join(" / ") : "なし"}`,
    `今回の技名: 「${input.moveName}」`,
  ].join("\n");
}

const DEFAULT_LLM_TIMEOUT_MS = 15000;

function getLlmTimeoutMs(): number {
  const parsed = Number.parseInt(process.env.LLM_TIMEOUT_MS || "", 10);
  if (Number.isFinite(parsed) && parsed >= 1000) return parsed;
  return DEFAULT_LLM_TIMEOUT_MS;
}

/**
 * OPENAI_BASE_URL を chat/completions の完全URLへ正規化する。
 * - https://example.trycloudflare.com -> .../v1/chat/completions
 * - https://example.trycloudflare.com/v1 -> .../v1/chat/completions
 * - https://example.trycloudflare.com/v1/chat/completions -> そのまま
 */
export function resolveOpenAiChatEndpoint(baseUrl?: string): string {
  const clean = baseUrl?.trim().replace(/\/+$/, "");
  if (!clean) return "https://api.openai.com/v1/chat/completions";
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v1$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function parseJudgeJson(
  text: string,
  input: JudgeInput,
): JudgeRawOutput {
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "");

  let parsed: {
    ogiri_score?: number;
    toxicity_score?: number;
    commentary?: string;
  };
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        throw new ApiError(502, "LLM_INVALID_RESPONSE", "LLM応答のJSON解析に失敗しました。");
      }
    } else {
      throw new ApiError(502, "LLM_INVALID_RESPONSE", "LLM応答に有効なJSONが含まれていません。");
    }
  }

  const rawOgiri = Number(parsed.ogiri_score);
  const rawToxicity = Number(parsed.toxicity_score);
  const ogiriScore = clamp01(Number.isFinite(rawOgiri) ? rawOgiri : 0.5);
  const toxicityScore = clamp01(Number.isFinite(rawToxicity) ? rawToxicity : 0.1);
  const preview = calculateDamage(ogiriScore, toxicityScore, input.moveName);
  const commentary =
    typeof parsed.commentary === "string" && parsed.commentary.trim().length > 0
      ? parsed.commentary.trim().slice(0, 80)
      : generateFallbackCommentary(input, preview.ogiriScore, preview.ethicsStatus);

  return {
    ogiriScore: preview.ogiriScore,
    toxicityScore: preview.toxicityScore,
    commentary,
    provider: "llm",
  };
}

export class LlmJudgeProvider implements JudgeProvider {
  readonly type = "llm" as const;

  async evaluate(input: JudgeInput): Promise<JudgeRawOutput> {
    const openAiBaseUrl = process.env.OPENAI_BASE_URL?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    const openAiKey = process.env.OPENAI_API_KEY?.trim();

    // OPENAI_BASE_URL（Cloudflare Tunnel 経由の自前 llama-server 等）が明示されている場合は最優先
    if (openAiBaseUrl) {
      return this.callOpenAi(openAiKey || null, input, openAiBaseUrl);
    }
    if (geminiKey) {
      return this.callGemini(geminiKey, input);
    }
    if (openAiKey) {
      return this.callOpenAi(openAiKey, input);
    }

    throw new ApiError(
      503,
      "LLM_NOT_CONFIGURED",
      "JUDGE_PROVIDER=llm ですが OPENAI_BASE_URL、GEMINI_API_KEY、または OPENAI_API_KEY が未設定です。",
    );
  }

  private async callGemini(apiKey: string, input: JudgeInput): Promise<JudgeRawOutput> {
    const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), getLlmTimeoutMs());

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: "user", parts: [{ text: buildUserPrompt(input) }] }],
          generationConfig: {
            temperature: 0.4,
            responseMimeType: "application/json",
          },
        }),
      });

      if (!res.ok) {
        throw new ApiError(502, "LLM_UPSTREAM_ERROR", `Gemini APIエラー (HTTP ${res.status})`);
      }

      const data = (await res.json()) as {
        promptFeedback?: { blockReason?: string };
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const blocked =
        Boolean(data.promptFeedback?.blockReason) ||
        data.candidates?.[0]?.finishReason === "SAFETY";
      if (blocked) {
        // セーフティブロック時はコンプラ違反(OUT / 0ダメージ)としてゲーム仕様に自然変換
        return {
          ogiriScore: 0.5,
          toxicityScore: 0.96,
          commentary: generateFallbackCommentary(input, 0.5, "OUT"),
          provider: "llm",
        };
      }

      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        throw new ApiError(502, "LLM_EMPTY_RESPONSE", "Gemini APIから空の応答が返りました。");
      }

      return parseJudgeJson(text, input);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ApiError(504, "LLM_TIMEOUT", "Gemini APIへの接続がタイムアウトしました。");
      }
      throw new ApiError(502, "LLM_REQUEST_FAILED", "Gemini APIへの接続に失敗しました。");
    } finally {
      clearTimeout(timer);
    }
  }

  private async callOpenAi(
    apiKey: string | null,
    input: JudgeInput,
    baseUrl?: string,
  ): Promise<JudgeRawOutput> {
    const model = process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
    const endpoint = resolveOpenAiChatEndpoint(baseUrl);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), getLlmTimeoutMs());

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        cache: "no-store",
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.4,
          max_tokens: 256,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: buildUserPrompt(input) },
          ],
        }),
      });

      if (!res.ok) {
        throw new ApiError(502, "LLM_UPSTREAM_ERROR", `OpenAI互換APIエラー (HTTP ${res.status})`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string; refusal?: string } }>;
      };
      const msg = data.choices?.[0]?.message;
      if (msg?.refusal) {
        return {
          ogiriScore: 0.5,
          toxicityScore: 0.96,
          commentary: generateFallbackCommentary(input, 0.5, "OUT"),
          provider: "llm",
        };
      }

      if (!msg?.content) {
        throw new ApiError(502, "LLM_EMPTY_RESPONSE", "OpenAI互換APIから空の応答が返りました。");
      }

      return parseJudgeJson(msg.content, input);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ApiError(504, "LLM_TIMEOUT", "OpenAI互換APIへの接続がタイムアウトしました。");
      }
      throw new ApiError(502, "LLM_REQUEST_FAILED", "OpenAI互換APIへの接続に失敗しました。");
    } finally {
      clearTimeout(timer);
    }
  }
}

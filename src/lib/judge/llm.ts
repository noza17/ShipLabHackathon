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

function parseJudgeJson(
  text: string,
  input: JudgeInput,
): JudgeRawOutput {
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned) as {
    ogiri_score?: number;
    toxicity_score?: number;
    commentary?: string;
  };

  const ogiriScore = clamp01(Number(parsed.ogiri_score ?? 0.5));
  const toxicityScore = clamp01(Number(parsed.toxicity_score ?? 0.1));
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
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    const openAiKey = process.env.OPENAI_API_KEY?.trim();

    if (geminiKey) {
      return this.callGemini(geminiKey, input);
    }
    if (openAiKey) {
      return this.callOpenAi(openAiKey, input);
    }

    throw new ApiError(
      503,
      "LLM_NOT_CONFIGURED",
      "JUDGE_PROVIDER=llm ですが GEMINI_API_KEY または OPENAI_API_KEY が未設定です。",
    );
  }

  private async callGemini(apiKey: string, input: JudgeInput): Promise<JudgeRawOutput> {
    const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
  }

  private async callOpenAi(apiKey: string, input: JudgeInput): Promise<JudgeRawOutput> {
    const model = process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(input) },
        ],
      }),
    });

    if (!res.ok) {
      throw new ApiError(502, "LLM_UPSTREAM_ERROR", `OpenAI APIエラー (HTTP ${res.status})`);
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
      throw new ApiError(502, "LLM_EMPTY_RESPONSE", "OpenAI APIから空の応答が返りました。");
    }

    return parseJudgeJson(msg.content, input);
  }
}

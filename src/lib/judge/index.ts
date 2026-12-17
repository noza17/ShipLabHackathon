import type { JudgeProviderType } from "@/types/game";
import { AdaptionJudgeProvider } from "./adaption";
import { LlmJudgeProvider } from "./llm";
import { MockJudgeProvider } from "./mock";
import type { JudgeInput, JudgeProvider, JudgeRawOutput } from "./types";

const providers: Record<JudgeProviderType, JudgeProvider> = {
  mock: new MockJudgeProvider(),
  llm: new LlmJudgeProvider(),
  adaption: new AdaptionJudgeProvider(),
};

export function getActiveJudgeProviderType(): JudgeProviderType {
  const configured = (process.env.JUDGE_PROVIDER || "mock").trim().toLowerCase();
  if (configured === "adaption" || configured === "llm" || configured === "mock") {
    return configured;
  }
  return "mock";
}

export async function evaluateMove(input: JudgeInput): Promise<JudgeRawOutput> {
  const providerType = getActiveJudgeProviderType();
  return providers[providerType].evaluate(input);
}

export type { JudgeInput, JudgeRawOutput };

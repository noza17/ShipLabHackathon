import type { Character, JudgeProviderType } from "@/types/game";

export interface JudgeInput {
  attacker: Character;
  defender: Character;
  moveName: string;
  turnNumber: number;
  previousMoves: string[];
}

export interface JudgeRawOutput {
  ogiriScore: number;
  toxicityScore: number;
  commentary: string;
  provider: JudgeProviderType;
}

export interface JudgeProvider {
  readonly type: JudgeProviderType;
  evaluate(input: JudgeInput): Promise<JudgeRawOutput>;
}

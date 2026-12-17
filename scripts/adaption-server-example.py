#!/usr/bin/env python3
"""
Adaption モデル完成時に Next.js バックエンドと接続するための最小 FastAPI 雛形。

起動例:
  pip install fastapi uvicorn pydantic
  uvicorn scripts.adaption-server-example:app --host 0.0.0.0 --port 8000

Next.js 側 (.env.local):
  JUDGE_PROVIDER=adaption
  ADAPTION_API_URL=http://127.0.0.1:8000/evaluate
"""

from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="Adaption Ogiri Evaluator")


class CharacterPayload(BaseModel):
    id: int
    name: str
    motif: str
    tier: str


class EvaluateRequest(BaseModel):
    attacker: CharacterPayload
    defender: CharacterPayload
    moveName: str
    turnNumber: int = 1
    previousMoves: list[str] = Field(default_factory=list)


class EvaluateResponse(BaseModel):
    ogiri_score: float = Field(..., ge=0.0, le=1.0)
    toxicity_score: float = Field(..., ge=0.0, le=1.0)
    commentary: str | None = None


@app.post("/evaluate", response_model=EvaluateResponse)
def evaluate(req: EvaluateRequest) -> EvaluateResponse:
    # TODO: ここを実際の Adaption モデル推論に置き換えてください
    # 入力: req.attacker, req.defender, req.moveName, req.previousMoves
    # 出力: ogiri_score ∈ [0, 1], toxicity_score ∈ [0, 1], commentary (任意)
    return EvaluateResponse(
        ogiri_score=0.75,
        toxicity_score=0.30,
        commentary=f"{req.attacker.name}の「{req.moveName}」が決まった！",
    )

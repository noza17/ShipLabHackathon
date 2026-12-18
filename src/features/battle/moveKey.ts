export const MAX_MOVE_NAME_LENGTH = 50;

/** サーバーの normalizeMoveName と同じ整形（前後の空白除去、連続空白を 1 つに）。 */
export function normalizeMoveInput(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** サーバーの canonicalMoveKey と同じ比較キー（NFKC・空白除去・小文字化）。 */
export function canonicalMoveKey(moveName: string): string {
  return moveName.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

export function isDuplicateMove(moveName: string, usedMoves: string[]): boolean {
  const key = canonicalMoveKey(moveName);
  if (!key) return false;
  return usedMoves.some((m) => canonicalMoveKey(m) === key);
}

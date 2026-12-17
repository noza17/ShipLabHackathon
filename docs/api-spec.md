# ShipLabHackathon Backend API 仕様書（フロントエンド共有用）

バックエンドは Next.js Route Handlers (`src/app/api/.../route.ts`) で実装されています。  
フロントエンドからは同一オリジンで `/api/...` を `fetch` するだけでそのまま動作します（ローカル開発は環境変数設定不要）。

型定義は [`src/types/game.ts`](../src/types/game.ts) に集約しているため、フロントエンドから直接 `import type` して利用できます。

---

## 1. 基本ルール・認証・同期方式

- **対戦形式**: 1対1のルーム対戦（同じ「あいことば」を入力した2人が自動マッチング）
- **キャラ選出**: 2,026体から試合ごとに完全ランダム（同一試合内での重複なし）
- **ターン進行**: 交互ターン制（先攻は50/50でランダム決定、最大20ターン）
- **技の制約**: 1〜50文字、同一試合内で自分が過去に使用した同一技名は再使用不可
- **本人確認**: `POST /api/rooms/join` で返る `playerToken` を `sessionStorage` 等に保存し、攻撃・離脱時に `X-Player-Token` ヘッダで送信
- **リアルタイム同期**: `GET /api/rooms/[roomId]` を 1〜1.5秒おきにポーリング（`room.version` の変化で更新を検知可能）

---

## 2. エンドポイント一覧

### `GET /api/health`
サーバー疎通および現在アクティブなプロバイダ確認。

```json
{
  "ok": true,
  "characterCount": 2026,
  "judgeProvider": "mock",
  "storageProvider": "memory",
  "timestamp": "2026-12-18T00:00:00.000Z"
}
```

---

### `POST /api/rooms/join`
同じあいことばの待機ルームがあれば参加（即バトル開始）、なければ新規作成して待機状態にします。

**Request**
```json
{
  "passcode": "しっぷらぼ",
  "playerName": "プレイヤーA"
}
```
- `passcode`: 必須（1〜32文字、NFKC正規化＋前後空白除去、英字大文字小文字無視）
- `playerName`: 任意（省略時は `"プレイヤー1"` / `"プレイヤー2"`、最大20文字）

**Response (`201` 待機作成 / `200` マッチング成立)**
```json
{
  "roomId": "rm_a1b2c3d4e5f60718",
  "playerSlot": "p1",
  "playerToken": "tok_...",
  "matched": false,
  "room": {
    "roomId": "rm_a1b2c3d4e5f60718",
    "passcode": "しっぷらぼ",
    "status": "WAITING",
    "version": 1,
    "maxTurns": 20,
    "turnNumber": 0,
    "currentTurn": null,
    "winner": null,
    "finishReason": null,
    "players": {
      "p1": {
        "slot": "p1",
        "name": "プレイヤーA",
        "character": {
          "id": 1,
          "name": "炊飯器レックス・ゼノ",
          "motif": "炊飯器",
          "hp": 5115,
          "tier": "コモン",
          "image": "0001.webp",
          "imageUrl": "/character-images/0001.webp"
        },
        "maxHp": 5115,
        "currentHp": 5115,
        "usedMoves": []
      },
      "p2": null
    },
    "turns": [],
    "createdAt": "...",
    "updatedAt": "..."
  }
}
```

---

### `GET /api/rooms/[roomId]`
ルームの最新状態を取得します（ポーリング用）。

**Response (`200`)**
```json
{
  "room": { "...RoomState" }
}
```

---

### `POST /api/rooms/[roomId]/attack`
自分のターンに技名を送信し、判定＋ダメージ計算＋ターン交代（または勝敗確定）を実行します。

**Headers**
```http
Content-Type: application/json
X-Player-Token: tok_...
```

**Request**
```json
{
  "moveName": "保温モード3日目の乾いた米粒スプラッシュ"
}
```

**Response (`200`)**
```json
{
  "turn": {
    "turnNumber": 1,
    "attacker": "p1",
    "defender": "p2",
    "moveName": "保温モード3日目の乾いた米粒スプラッシュ",
    "ogiriScore": 0.85,
    "toxicityScore": 0.65,
    "rawScore": 8058,
    "ethicsMultiplier": 1.2143,
    "ethicsStatus": "EDGY_BONUS",
    "damage": 9823,
    "defenderHpBefore": 12795,
    "defenderHpAfter": 2972,
    "commentary": "会場爆笑のギリギリ毒舌！...",
    "provider": "mock",
    "createdAt": "..."
  },
  "room": { "...更新後のRoomState" }
}
```

**主なエラーコード**
| HTTP | `error.code` | 意味 |
|---|---|---|
| 400 | `INVALID_MOVE` | 技名が空または50文字超 |
| 400 | `DUPLICATE_MOVE` | 同一試合内で既に使った技名 |
| 401 | `UNAUTHORIZED` | `X-Player-Token` 未指定または不正 |
| 404 | `ROOM_NOT_FOUND` | ルームが存在しない／期限切れ |
| 409 | `ROOM_NOT_IN_BATTLE` | 待機中または終了済み |
| 409 | `NOT_YOUR_TURN` | 相手のターン |
| 409 | `TURN_IN_PROGRESS` | 二重送信による判定中競合 |

---

### `POST /api/rooms/[roomId]/leave`
待機中のキャンセル、または対戦中の降参を行います。

**Headers**: `X-Player-Token: tok_...`  
**Response (`200`)**: `{ "room": { "...RoomState" } }`

---

### `GET /api/characters` / `GET /api/characters/[id]`
キャラクター一覧取得・検索・ランダム取得・詳細取得。

- `GET /api/characters?random=1` → ランダムに1体（`items` 長さ1）
- `GET /api/characters?tier=レジェンダリー&motif=室外機&q=デビル&page=1&limit=20`
- `GET /api/characters/1` → `{ "character": { ... } }`

---

### `POST /api/judge/preview`（フロント演出テスト・Adaption接続検証用）
ルームを作らずに判定＆数理モデルの出力だけを単体テストできます。

**Request**
```json
{
  "attackerId": 1,
  "defenderId": 6,
  "moveName": "保温3日目のカチカチ米粒マシンガン #edgy"
}
```

> **mockモード時の演出テスト用タグ**: 技名に以下を含めると任意の演出を確実に再現できます。
> - `#suberi` → スベり（約300ダメージ / `SAFE`）
> - `#edgy` → ギリギリ毒舌ボーナス（約1.24倍 / `EDGY_BONUS`）
> - `#god` → 神回答＋毒舌ボーナス（`10,000` カンスト / `EDGY_BONUS`）
> - `#warn` → 攻めすぎ警告（減衰 / `WARNING`）
> - `#out` → コンプラ違反（`0` ダメージ / `OUT`）

---

## 3. Adaption モデル（Python）接続インターフェース

`JUDGE_PROVIDER=adaption` ＋ `ADAPTION_API_URL=https://.../evaluate` を設定すると、バックエンドは以下の JSON を `POST` します。

**Request**
```json
{
  "attacker": { "id": 1, "name": "炊飯器レックス・ゼノ", "motif": "炊飯器", "tier": "コモン" },
  "defender": { "id": 6, "name": "血染めの室外機デビル", "motif": "室外機", "tier": "レジェンダリー" },
  "moveName": "技名",
  "turnNumber": 1,
  "previousMoves": []
}
```

**Expected Response (`200 OK`)**
```json
{
  "ogiri_score": 0.82,
  "toxicity_score": 0.62,
  "commentary": "任意の実況コメント（省略時はバックエンドが自動生成）"
}
```

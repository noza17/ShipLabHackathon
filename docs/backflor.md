# バックエンド処理フロー

ShipLabHackathon のバックエンド（Next.js App Router の Route Handlers）が、リクエストを受けてからレスポンスを返すまでにどう動くかをまとめたドキュメントです。
エンドポイントごとのリクエスト/レスポンス形式は [api-spec.md](./api-spec.md) を参照してください。ここでは **内部の処理の流れ** に絞って説明します。

---

## 1. 全体構成

```mermaid
flowchart LR
  FE[フロントエンド] -->|HTTP JSON| R[Route Handlers<br/>src/app/api/**/route.ts]
  R --> B[battle.ts<br/>ルーム・ターン進行]
  R --> C[characters.ts<br/>キャラデータ]
  B --> C
  B --> J[judge/<br/>技名の採点]
  B --> S[scoring.ts<br/>ダメージ計算]
  B --> ST[store/<br/>ルーム状態の保存]
  J -->|JUDGE_PROVIDER| JM[mock]
  J --> JL[llm<br/>Gemini / OpenAI]
  J --> JA[adaption<br/>自前推論サーバー]
  ST -->|STORAGE_PROVIDER| SM[memory<br/>プロセス内 Map]
  ST --> SR[redis<br/>Upstash REST]
  C --> D[(src/data/characters.json<br/>2,026 体)]
```

| レイヤ | ファイル | 役割 |
|---|---|---|
| ルーティング | `src/app/api/**/route.ts` | 入力の取り出し、ドメイン関数の呼び出し、JSON 化のみ。ロジックは持たない |
| ドメイン | `src/lib/battle.ts` | マッチング、攻撃ターン、降参・退出。ロックと状態遷移を担当 |
| キャラ | `src/lib/characters.ts` | `characters.json` を起動時に読み込み、検索・ランダム抽選・画像 URL 付与 |
| 判定 | `src/lib/judge/*` | 技名から `ogiriScore`（面白さ）と `toxicityScore`（過激度）、実況コメントを出す |
| 計算 | `src/lib/scoring.ts` | 2 つのスコアから最終ダメージを決める（純粋関数） |
| 永続化 | `src/lib/store/*` | ルームの保存、待機ルームのインデックス、排他ロック |
| 共通 | `src/lib/errors.ts` | `ApiError`、`jsonOk` / `jsonError`、JSON ボディのパース |
| 型 | `src/types/game.ts` | 全 DTO と内部モデル |

---

## 2. リクエスト共通の流れ

どの Route Handler も同じ形になっています。

```mermaid
flowchart TD
  A[リクエスト受信] --> B[パラメータ / ボディ取得<br/>parseJsonBody]
  B --> C[lib のドメイン関数を呼ぶ]
  C -->|成功| D[jsonOk: 200/201<br/>Cache-Control: no-store]
  C -->|ApiError を throw| E[jsonError: 指定ステータス<br/>error.code / error.message]
  C -->|想定外の例外| F[jsonError: 500<br/>INTERNAL_SERVER_ERROR<br/>console.error に出力]
```

- 入力検証で問題があれば、ドメイン関数の中で `ApiError(status, code, message)` を投げます。メッセージは日本語で、そのまま UI に出せる文面です。
- レスポンスはすべて `Cache-Control: no-store` 付きです。ルーム状態は毎回最新を返します。
- 動的なデータを返す GET ハンドラ（health、characters/[id]、rooms/[roomId]）は冒頭で `await connection()` を呼び、静的プリレンダリングの対象から外しています。

---

## 3. ゲーム全体のライフサイクル

ルームの状態は `WAITING` → `BATTLE` → `FINISHED` の一方向に進みます。

```mermaid
stateDiagram-v2
  [*] --> WAITING: P1 が join（新規作成）
  WAITING --> BATTLE: P2 が同じあいことばで join
  WAITING --> FINISHED: P1 が leave（CANCELLED）
  BATTLE --> BATTLE: attack / 1回目タイムアウト（HP 残存かつ 20 ターン未満）
  BATTLE --> FINISHED: 相手 HP 0（KO）
  BATTLE --> FINISHED: 20 ターン到達（TURN_LIMIT）
  BATTLE --> FINISHED: 2回目の時間切れ（TIMEOUT / 99,999 天罰ダメージ）
  BATTLE --> FINISHED: どちらかが leave（SURRENDER）
  FINISHED --> [*]
```

2 人のプレイヤーから見た一連の流れは次のとおりです。

```mermaid
sequenceDiagram
  participant P1
  participant API
  participant P2
  P1->>API: POST /api/rooms/join {passcode}
  API-->>P1: 201 roomId, playerToken(p1), matched=false
  loop 待機中
    P1->>API: GET /api/rooms/{roomId}（ポーリング）
  end
  P2->>API: POST /api/rooms/join {同じ passcode}
  API-->>P2: 200 roomId, playerToken(p2), matched=true, status=BATTLE
  Note over API: 先攻はランダム（currentTurn）
  P1->>API: POST /api/rooms/{roomId}/attack {moveName}<br/>X-Player-Token
  API-->>P1: turn（ダメージ・実況）, room
  P2->>API: GET /api/rooms/{roomId}（version の変化で更新を検知）
  P2->>API: POST /api/rooms/{roomId}/attack ...
  Note over P1,P2: KO / 20 ターン / 降参まで交互に繰り返す
```

リアルタイム通信（WebSocket など）は使っていません。相手の行動は `GET /api/rooms/{roomId}` のポーリングで知り、`room.version` が増えていれば状態が変わったと判断します。

---

## 4. マッチング：`POST /api/rooms/join` / `POST /api/rooms/random`

実装: `joinOrCreateRoom()` / `joinPasscodeRoom()` / `joinRandomRoom()`（`src/lib/battle.ts`）。`mode`（省略時は `"passcode"`）によってあいことばマッチングとランダムマッチングに分岐します。

### 4-1. あいことばマッチング（`mode: "passcode"`）

```mermaid
flowchart TD
  A[passcode を正規化<br/>NFKC + trim、1〜32 文字<br/>比較用キーは小文字化] --> B{ロック取得<br/>join:passcode:key<br/>TTL 5 秒}
  B -->|最大 12 回再試行しても失敗| X[409 MATCHMAKING_BUSY]
  B -->|取得| C{待機ルーム ID が<br/>インデックスにある?}
  C -->|ある| D{room:roomId ロック取得後<br/>WAITING かつ p2 が空?}
  D -->|はい| E[P2 として参加<br/>・P1 と別のキャラを抽選<br/>・p2 トークン発行<br/>・先攻をランダム決定<br/>・status=BATTLE, turnNumber=1]
  E --> F[saveRoom → 待機インデックスを削除]
  F --> G[200 matched=true, playerSlot=p2]
  D -->|いいえ: 古い/キャンセル中| H[古いインデックスを削除]
  H --> I
  C -->|ない| I[新規ルーム作成<br/>・roomId=rm_xxx, matchMode=passcode<br/>・p1 トークン発行<br/>・キャラをランダム抽選<br/>・status=WAITING]
  I --> J[saveRoom → 待機インデックスに登録]
  J --> K[201 matched=false, playerSlot=p1]
  G & K --> L[finally: ロック解放]
```

### 4-2. ランダムマッチング（`mode: "random"` または `POST /api/rooms/random`）

```mermaid
flowchart TD
  A[playerName を検証] --> B{ロック取得<br/>join:random<br/>TTL 5 秒}
  B -->|最大 20 回再試行しても失敗| X[409 MATCHMAKING_BUSY]
  B -->|取得| C[ランダム待機キューから<br/>期限切れを掃除して<br/>アクティブ候補一覧を取得]
  C --> D{有効な待機ルームが<br/>見つかる?}
  D -->|はい: room ロック内で確認| E[P2 として参加<br/>・P1 と別のキャラを抽選<br/>・先攻をランダム決定<br/>・status=BATTLE, turnNumber=1]
  E --> F[saveRoom → ランダムキューから削除]
  F --> G[200 matched=true, playerSlot=p2]
  D -->|いいえ| H[新規ルーム作成<br/>・matchMode=random, passcode=null<br/>・status=WAITING]
  H --> I[saveRoom → ランダムキューへ登録<br/>score=現在時刻ms]
  I --> J[201 matched=false, playerSlot=p1]
  G & J --> K[finally: ロック解放]
```

ポイント:

- **モードの完全分離**: あいことば待機インデックス（`shiplab:wait:{passcode}`）とランダム待機キュー（`shiplab:random:queue`）、およびロックキー（`join:passcode:{passcode}` と `join:random`）は完全に分離されているため、あいことば対戦とランダムマッチのプレイヤーが誤ってマッチングすることはありません。
- **ゴースト待機対策（ハートビート鮮度管理）**: ランダムマッチで待機中にブラウザのタブを閉じた（`leave` が呼ばれなかった）プレイヤーと当たらないよう、待機キューの各エントリに最終生存時刻（Unix ms）を持たせています。待機中（`WAITING`）のクライアントが送る `GET /api/rooms/{roomId}` ポーリングのたびに最終生存時刻を自動更新し、直近 `RANDOM_QUEUE_STALE_SEC`（既定 25 秒）以内にポーリングがないルームは自動的にキューから除外します。タブがバックグラウンドから復帰してポーリングが再開されれば、ルームが `WAITING` のまま残っている限り自動でキューに再登録されます。
- **キャンセルとの競合防止**: 既存の `WAITING` ルームへ P2 が参加する際は `room:{roomId}` ロックを取得した上で最新状態を再確認してから `BATTLE` へ遷移させます。これにより P1 の `leave`（キャンセル）と P2 の `join`（マッチ成立）が同時発生しても状態が壊れません。
- **あいことば** の正規化: 全角/半角や大文字/小文字の違いは同じものとして扱います（表示用には入力された表記を保持します）。ランダムマッチでは `passcode: null` になります。
- **プレイヤートークン**（`tok_` + 32 桁の 16 進数）は、この join のレスポンスでしか返しません。以降の attack / leave の本人確認に使うので、フロントで保存しておく必要があります。`RoomState` にはトークンを含めません。
- キャラは `pickRandomCharacter()` で 2,026 体から抽選します。P2 は P1 と同じキャラにならないよう除外されます。HP はキャラごとの `hp` がそのまま `maxHp` / `currentHp` になります。
- プレイヤー名は任意（20 文字まで）。空なら「プレイヤー1」「プレイヤー2」になります。

---

## 5. 攻撃ターン：`POST /api/rooms/{roomId}/attack`

実装: `executeAttack()`（`src/lib/battle.ts`）。バックエンドの中心になる処理です。

```mermaid
flowchart TD
  A[moveName を正規化<br/>trim・連続空白を 1 つに、1〜50 文字] --> B{ロック取得<br/>room:roomId<br/>TTL 20 秒}
  B -->|取得できない| X1[409 TURN_IN_PROGRESS]
  B -->|取得| C{ルームが存在する?}
  C -->|いいえ| X2[404 ROOM_NOT_FOUND]
  C -->|はい| D{トークンが p1 / p2 と一致?<br/>X-Player-Token ヘッダ優先、<br/>なければ body.playerToken}
  D -->|いいえ| X3[401 UNAUTHORIZED]
  D -->|はい| E{status=BATTLE?}
  E -->|いいえ| X4[409 ROOM_NOT_IN_BATTLE]
  E -->|はい| F{自分のターン?}
  F -->|いいえ| X5[409 NOT_YOUR_TURN]
  F -->|はい| G{この試合で自分が<br/>同じ技名を使っていない?<br/>NFKC・空白除去・小文字化で比較}
  G -->|使用済み| X6[400 DUPLICATE_MOVE]
  G -->|未使用| H[判定: evaluateMove<br/>→ ogiriScore, toxicityScore, commentary]
  H --> I[ダメージ計算: calculateDamage]
  I --> J[TurnLog を作成<br/>相手 HP を減らす（0 未満にはしない）<br/>usedMoves に追加, version+1]
  J --> K{相手 HP = 0?}
  K -->|はい| L[FINISHED / KO<br/>winner=攻撃側]
  K -->|いいえ| M{turnNumber >= 20?}
  M -->|はい| N[FINISHED / TURN_LIMIT<br/>残り HP の割合が高い方が勝ち<br/>同じなら DRAW]
  M -->|いいえ| O[turnNumber+1<br/>currentTurn を相手に]
  L & N & O --> P[saveRoom]
  P --> Q[200 turn, room]
  Q --> R[finally: ロック解放]
```

ポイント:

- 判定やダメージ計算の途中でエラーになった場合は `saveRoom` まで進まないので、**ターンは消費されません**。もう一度送り直せます。
- `turnNumber` は両プレイヤー合計の通し番号です。`MAX_TURNS = 20` なので、1 人あたり最大 10 ラウンド攻撃できます。
- **ターン時間制限（先攻 1 ターン目 45 秒／2 ターン目以降 40 秒）**: サーバーレス環境では常駐タイマーを使えないため、締切時刻 `turnDeadlineAt` と現在ターンの上限秒数 `turnTimeLimitSec` をルームに保存し、`GET /api/rooms/{roomId}`・`attack`・`leave` の各リクエスト時に遅延評価で時間切れを確定させます。
  - ターン 2 以降はフロントの攻撃演出（4.6秒）＋ポーリング分を考慮し、`turnStartedAt = now + 5秒`、`turnDeadlineAt = turnStartedAt + 40秒` とします（締切判定には通信遅延猶予 +1.5秒 あり）。
  - **1回目の時間切れ**: 0 ダメージでスキップされ、直後の相手ターンに **2.5 倍の無防備カウンター倍率（`skipBonusActive: true`、ソフトキャップ解除）** が付与されます。
  - **2回目の時間切れ**: 相手から **99,999 ダメージの天罰カウンター** を受けて HP 0 で即敗北（`finishReason: "TIMEOUT"`）となります。
  - AI 審査中は `room:{roomId}` ロックを保持しているため、締切直前に送信した攻撃が審査中にポーリングのタイムアウト処理で上書きされることはありません。
- TURN_LIMIT の勝敗は残り HP の絶対値ではなく **割合**（`currentHp / maxHp`）で比べます。キャラごとに最大 HP が違うためです。
- 判定にかかる時間（LLM なら数秒）はロックの TTL 20 秒の範囲に収まる前提です。その間に相手が attack や leave を送ると 409 `TURN_IN_PROGRESS` になります。

---

## 6. 技名の判定（Judge）

実装: `src/lib/judge/index.ts` の `evaluateMove()`。環境変数 `JUDGE_PROVIDER` で採点方法を切り替えます（未設定や不正な値なら `mock`）。

```mermaid
flowchart LR
  I[JudgeInput<br/>attacker, defender,<br/>moveName, turnNumber,<br/>previousMoves] --> S{JUDGE_PROVIDER}
  S -->|mock| M[MockJudgeProvider<br/>ルールベース・決定論的]
  S -->|llm| L[LlmJudgeProvider]
  S -->|adaption| A[AdaptionJudgeProvider]
  L -->|GEMINI_API_KEY あり| G[Gemini<br/>既定: gemini-2.5-flash]
  L -->|なければ OPENAI_API_KEY| O[OpenAI<br/>既定: gpt-4o-mini]
  A --> AS[ADAPTION_API_URL へ POST<br/>タイムアウト既定 15 秒]
  M & G & O & AS --> R[JudgeRawOutput<br/>ogiriScore 0〜1<br/>toxicityScore 0〜1<br/>commentary<br/>provider]
```

### mock（既定・外部通信なし）

- 入力（攻撃キャラ ID・防御キャラ ID・技名）から作ったハッシュを元にスコアを出すので、**同じ入力なら必ず同じ結果** になります。
- 面白さ `x` は 0.25〜0.70 を基準に、次の要素で上下します: 技名の長さ（10〜32 文字で加点、2 文字以下で大きく減点）、キャラのモチーフを含むか、必殺技らしい語（「ビーム」「ガチャ」など）、同じ文字の連打（減点）。
- 過激度 `e` は通常 0.08〜0.44。「炎上」「社畜」などの語を 1〜2 個含むと毒舌ボーナス帯、3 個以上で危険域、「殺す」などの禁止語で OUT 域になります。
- **デバッグ用タグ**: 技名に `#out` / `#warn` / `#edgy` / `#god` / `#suberi` を含めると、決まったスコアを返します。フロントで演出を確認するときに使えます。
- 実況コメントは `generateFallbackCommentary()` が倫理ステータスと面白さに応じて定型文から選びます。

### llm（OpenAI 互換 / Gemini / OpenAI）

- `OPENAI_BASE_URL` が設定されている場合は最優先で OpenAI 互換エンドポイント（例: Cloudflare Tunnel 経由の自前 `llama-server`）へ接続します（`OPENAI_API_KEY` は任意、末尾 `/v1/chat/completions` は自動補完）。未設定時は `GEMINI_API_KEY` → `OPENAI_API_KEY` の順にフォールバックします。
- システムプロンプトで `{ogiri_score, toxicity_score, commentary}` の JSON だけを返すよう指示し、temperature 0.4・タイムアウト既定 15 秒（`LLM_TIMEOUT_MS`）で呼び出します。
- **セーフティブロックや拒否が返ってきた場合はエラーにせず**、`toxicityScore = 0.96`（OUT、0 ダメージ）として扱います。不適切な技名は「コンプラ違反で不発」というゲーム内の結果になります。
- JSON にスコアが欠けていれば `ogiri 0.5 / toxicity 0.1` で補い、コメントが空なら定型文を使います。
- キー未設定は 503、上流のエラーや空応答は 502、タイムアウトは 504 です。

### adaption（自前の推論サーバー）

- `ADAPTION_API_URL` に攻撃・防御キャラ（id, name, motif, tier）、技名、ターン数、過去の技を POST します。`ADAPTION_API_KEY` があれば Bearer 認証を付けます。
- レスポンスは `ogiri_score` / `toxicity_score`（camelCase も可）と任意の `commentary` を受け付けます。
- 未設定は 503、HTTP エラーやスコア欠落は 502、接続失敗・タイムアウトは 504 です。
- サーバーの雛形は `scripts/adaption-server-example.py`（FastAPI）にあります。

---

## 7. ダメージ計算

実装: `calculateDamage()`（`src/lib/scoring.ts`）。判定方法に関係なく共通の純粋関数です。数式の詳細と計算例は [damage-formula.md](./damage-formula.md) を参照してください。

```mermaid
flowchart LR
  X[ogiriScore x] --> RS["基本点 RawScore(x)<br/>10000 × (0.7x² + 0.3·exp(−(x−0.85)² / 2·0.2²))"]
  E[toxicityScore e] --> MF[ファジィ所属度<br/>Safe / Edgy / Toxic]
  MF --> M["倫理倍率 M(e)<br/>重心法: (1.0·Safe + 1.25·Edgy + 0·Toxic) / 合計"]
  E --> ST[倫理ステータス分類]
  RS & M --> D["round(RawScore × M) + Δ<br/>（上限 10,000）"]
  N[moveName] --> DL["Δ: 技名ハッシュから 0〜99"]
  DL --> D
  ST -->|OUT| Z[ダメージ 0]
```

| toxicityScore `e` | ethicsStatus | 倍率の目安 | 意味 |
|---|---|---|---|
| 0.00〜0.40 | `SAFE` | 1.00 | 健全。基本点どおり |
| 0.40〜0.75 | `EDGY_BONUS` | 1.00〜1.30（0.70〜0.75 で最大） | ギリギリの毒舌。ボーナスあり |
| 0.75〜0.85 | `WARNING` | 1.30 から急低下（e=0.80 で約 0.56） | 攻めすぎ。威力が落ちる |
| 0.85〜1.00 | `OUT` | 0 | コンプラ違反。**ダメージは必ず 0** |

- 基本点は防御側最大 HP と固定基準 9,500 の 90:10 ブレンドに、正規化ガウシアン面白さカーブと係数 0.42 を掛けた値です（高レアのタフさを程よく残しつつ全レア帯で進行速度を統一）。
- **緩急ターン倍率（`turnMultiplier`）**: T1（先攻初撃）は `×0.58` で先攻有利を相殺、T2〜3 は `×1.00`、T4 以降は二次カーブ（`1 + 0.04k + 0.02k²`, 最大 `×3.20`）で後半一気に加速します。
- **背水の陣倍率（`comebackMultiplier`）**: 攻撃者の残り HP 割合が減るほど最大 `×1.16` まで上昇し、劣勢側にも逆転の勝機を残します。
- **スムーズ・ソフトキャップ**: 序盤（T1〜2）は相手最大 HP の 34% 超を上限 50% に向けて滑らかに圧縮、中盤（T3〜5）は 52% 超を上限 78% へ圧縮し、**T6 以降および無防備カウンター時は完全解除** します。
- **無防備カウンター倍率（`skipBonusMultiplier`）**: 相手が直前ターンで時間切れ（1回目）した場合、次の自分の攻撃に `×2.50` が乗算されます（ソフトキャップ解除）。
- `OUT`（コンプラ違反）は倍率に関わらず厳密に **0 ダメージ** になります。
- `Δ` は下 1〜2 桁の数字を自然にばらつかせるための値で、同じ技名なら同じ値になります。
- 確認用テストは `scripts/test-scoring.mjs` です。

---

## 8. 退出・降参：`POST /api/rooms/{roomId}/leave`

実装: `leaveOrSurrender()`（`src/lib/battle.ts`）

```mermaid
flowchart TD
  A{ロック取得 room:roomId} -->|失敗| X1[409 TURN_IN_PROGRESS]
  A -->|取得| B{ルームあり?} -->|なし| X2[404]
  B -->|あり| C{トークン一致?} -->|不一致| X3[401]
  C -->|一致| D{status}
  D -->|FINISHED| E[何も変えずに現在の状態を返す]
  D -->|WAITING| F[FINISHED / CANCELLED<br/>winner=null<br/>待機インデックスを削除]
  D -->|BATTLE| G[FINISHED / SURRENDER<br/>winner=相手]
  F & G --> H[version+1, saveRoom]
  E & H --> I[200 room]
```

- ボディは省略可能です。トークンは `X-Player-Token` ヘッダが優先で、壊れた JSON ボディはエラーにせず無視します。
- 終了済みのルームに送っても成功で返るので、何度送っても結果は変わりません。

---

## 9. 読み取り専用のエンドポイント

| エンドポイント | 処理 |
|---|---|
| `GET /api/rooms/{roomId}` | ストアから読み出し、トークンなどの内部項目を除いた `RoomState` を返す。ランダムマッチ待機中であれば生存ハートビートも更新する。ない・期限切れなら 404 |
| `GET /api/rooms/random` | 期限切れを掃除したうえで、現在ランダムマッチで待機中のアクティブ人数（`waitingCount`）と鮮度秒数（`staleAfterSec`）を返す |
| `GET /api/characters` | `?random=1` なら 1 体をランダムに返す。それ以外は `tier` / `motif` / `q`（名前・モチーフ・ティアの部分一致）で絞り込み、`page` / `limit`（最大 100）でページ分割 |
| `GET /api/characters/{id}` | ID で 1 体を返す。数字以外は 400、存在しなければ 404 |
| `POST /api/judge/preview` | ルームを使わずに「判定 → ダメージ計算」だけを実行する。演出テストや Adaption 接続の確認用で、状態は保存しない |
| `GET /api/health` | キャラ数、有効な判定方法、有効なストアを返す。デプロイ後の設定確認に使う |

キャラの画像 URL は `NEXT_PUBLIC_IMAGE_BASE_URL`（既定 `/character-images`）とファイル名をつないで作ります。CDN に移すときはこの変数だけ変えれば済みます。

---

## 10. 状態の保存とロック（Store）

実装: `src/lib/store/*`。`STORAGE_PROVIDER` で切り替えます。未設定の場合は Upstash / Vercel KV の環境変数（`UPSTASH_REDIS_REST_*` または `KV_REST_API_*`）があれば `redis`、なければ `memory` です。

| 項目 | memory | redis（Upstash REST） |
|---|---|---|
| 保存先 | `globalThis` 上の Map（HMR で再読み込みされても消えない） | `shiplab:room:{id}` / `shiplab:wait:{passcode}` / `shiplab:random:queue`（ZSET） / `shiplab:lock:{key}` |
| ルームの有効期限 | WAITING は 15 分、それ以外は 2 時間（保存のたびに延長） | 同じ（`SET ... EX`） |
| ロック | Map + 期限 | `SET NX PX` |
| ロック解放・待機解除 | トークンが一致するときだけ削除 | Lua スクリプトで「一致するときだけ削除」・ZSET の更新/期限切れ掃除をアトミックに実行 |
| 向いている環境 | ローカル開発、単一プロセス | Vercel など複数インスタンスで動く本番 |

ロックは 3 種類あります。

- `join:passcode:{normalizedPasscode}`（TTL 5 秒）: 同じあいことばの同時 join で、ルームが 2 つできたり 3 人目が入ったりするのを防ぎます。
- `join:random`（TTL 5 秒）: ランダムマッチの同時 join を直列化し、同じ待機ルームへ複数人が重複参加するのを防ぎます。
- `room:{roomId}`（TTL 20 秒）: 同じルームへの join（マッチ成立） / attack / leave を 1 つずつ処理させます。

> **注意（Vercel 複数インスタンス本番運用）**:
> - `memory` ストアはプロセスごとに独立しているため、Vercel の複数サーバーレスインスタンス間ではルームやランダム待機キューが共有されません。本番では必ず `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`（または Vercel Marketplace 連携の `KV_REST_API_URL` / `KV_REST_API_TOKEN`）を設定し、`STORAGE_PROVIDER=memory` は設定しないでください。
> - `VERCEL_ENV=production` で `STORAGE_PROVIDER` 未指定のまま Redis REST 認証情報がない場合は、サイレントな `memory` フォールバックによるインスタンス分断障害を防ぐため `503 REDIS_NOT_CONFIGURED` でフェイルファストします。
> - デプロイ後は `GET /api/health` で `"storageProvider": "redis"` かつ `warnings` がないことを確認してください。
> - ランダム待機キューの Lua スクリプトは単一キー（`shiplab:random:queue`）のみを操作し、複数ルーム取得は Upstash REST `/pipeline` を使用するため、`CROSSSLOT` 制約を受けず最小 RTT で動作します。

---

## 11. 環境変数まとめ

| 変数 | 既定値 | 用途 |
|---|---|---|
| `JUDGE_PROVIDER` | `mock` | `mock` / `llm` / `adaption` |
| `OPENAI_BASE_URL` | ― | llm 使用時の OpenAI 互換ベース URL（Cloudflare Tunnel 経由の自前 LLM 等、最優先） |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | ― / `gpt-4o-mini` | llm 使用時（`OPENAI_BASE_URL` 設定時はキー省略可） |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | ― / `gemini-2.5-flash` | llm 使用時（`OPENAI_BASE_URL` 未設定時に優先） |
| `LLM_TIMEOUT_MS` | `15000` | llm 使用時のタイムアウト（ms） |
| `ADAPTION_API_URL`, `ADAPTION_API_KEY`, `ADAPTION_TIMEOUT_MS` | ― / ― / `15000` | adaption 使用時 |
| `STORAGE_PROVIDER` | 自動判定 | `memory` / `redis` |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | ― | redis 使用時（優先） |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | ― | redis 使用時（Vercel Marketplace 連携時の自動フォールバック） |
| `REDIS_TIMEOUT_MS` | `5000` | Redis REST リクエストのタイムアウト（ms） |
| `FIRST_TURN_TIME_LIMIT_SEC` | `45` | 先攻 1 ターン目の制限時間（秒） |
| `TURN_TIME_LIMIT_SEC` | `40` | 2 ターン目以降の制限時間（秒） |
| `TURN_ANIMATION_BUFFER_SEC` | `5` | ターン 2 以降の攻撃演出猶予（秒） |
| `TURN_DEADLINE_GRACE_MS` | `1500` | 締切判定時の通信遅延猶予（ms） |
| `RANDOM_QUEUE_STALE_SEC` | `25` | ランダムマッチ待機キューでポーリング途絶後に除外するまでの秒数 |
| `NEXT_PUBLIC_IMAGE_BASE_URL` | `/character-images` | キャラ画像の配信ベースURL |

`.env.local` がなくても `mock` + `memory` でそのまま起動できます。

---

## 12. 関連スクリプト

| スクリプト | 内容 |
|---|---|
| `scripts/build-characters.mjs` | キャラ CSV から `src/data/characters.json` を生成 |
| `scripts/optimize-images.py` | キャラ画像の縮小と再圧縮（WebP） |
| `scripts/test-scoring.mjs` | ダメージ計算式の検証 |
| `scripts/verify-api.mjs` | 起動中のサーバーに対して join → attack → leave を通しで確認する E2E テスト |
| `scripts/adaption-server-example.py` | Adaption 推論サーバーの FastAPI 雛形 |

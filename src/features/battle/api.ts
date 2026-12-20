import type {
  ApiErrorResponse,
  AttackResponse,
  JoinRoomResponse,
  LeaveResponse,
  RandomQueueStatusResponse,
  RoomResponse,
  RoomState,
} from "@/types/game";

/** API 呼び出しで発生したエラー。画面側は `code` で分岐する。 */
export class ClientApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ClientApiError";
    this.status = status;
    this.code = code;
  }
}

export function isApiError(err: unknown): err is ClientApiError {
  return err instanceof ClientApiError;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/**
 * サーバー時計とのずれ（サーバー時刻 − 端末時刻, ms）。ターンの締切はサーバー時刻で来るので、
 * 応答の serverNow から推定して、端末の時計が狂っていても残り時間を正しく出す。
 */
let serverClockOffsetMs = 0;

/** サーバー時刻の推定値（ms） */
export function serverNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

function recordServerNow(data: unknown, sentAt: number, receivedAt: number) {
  const serverNow = (data as { serverNow?: unknown } | null)?.serverNow;
  if (typeof serverNow !== "string") return;
  const serverMs = Date.parse(serverNow);
  if (!Number.isFinite(serverMs)) return;
  // 往復の真ん中でサーバーが時刻を刻んだとみなす
  serverClockOffsetMs = serverMs - (sentAt + receivedAt) / 2;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  const sentAt = Date.now();
  try {
    res = await fetch(path, { ...init, cache: "no-store" });
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw new ClientApiError(0, "NETWORK_ERROR", "通信に失敗しました。接続を確認してください。");
  }

  const receivedAt = Date.now();
  const data = (await res.json().catch(() => null)) as T | ApiErrorResponse | null;
  if (res.ok) recordServerNow(data, sentAt, receivedAt);

  if (!res.ok) {
    const body = data as ApiErrorResponse | null;
    throw new ClientApiError(
      res.status,
      body?.error?.code ?? "UNKNOWN_ERROR",
      body?.error?.message ?? `通信エラーが発生しました（HTTP ${res.status}）。`,
    );
  }
  if (data === null) {
    throw new ClientApiError(res.status, "INVALID_RESPONSE", "サーバーの応答を読み取れませんでした。");
  }
  return data as T;
}

function jsonInit(body: unknown, token?: string): RequestInit {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["X-Player-Token"] = token;
  return { method: "POST", headers, body: JSON.stringify(body) };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 混雑（MATCHMAKING_BUSY）なら少し待って 2 回まで再試行する */
async function withBusyRetry<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (err) {
      if (isApiError(err) && err.code === "MATCHMAKING_BUSY" && attempt < 2) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

/** あいことばマッチング */
export function joinRoom(passcode: string, playerName: string): Promise<JoinRoomResponse> {
  const body = { passcode, playerName: playerName || undefined };
  return withBusyRetry(() => request<JoinRoomResponse>("/api/rooms/join", jsonInit(body)));
}

/** ランダムマッチ。待っている人がいればその人と、いなければ自分が待機ルームを作る */
export function joinRandom(playerName: string): Promise<JoinRoomResponse> {
  const body = { playerName: playerName || undefined };
  return withBusyRetry(() => request<JoinRoomResponse>("/api/rooms/random", jsonInit(body)));
}

/** ランダムマッチで相手を待っている人数 */
export function getRandomQueueStatus(signal?: AbortSignal): Promise<RandomQueueStatusResponse> {
  return request<RandomQueueStatusResponse>("/api/rooms/random", { signal });
}

export async function getRoom(roomId: string, signal?: AbortSignal): Promise<RoomState> {
  const data = await request<RoomResponse>(`/api/rooms/${encodeURIComponent(roomId)}`, { signal });
  return data.room;
}

export function attack(roomId: string, token: string, moveName: string): Promise<AttackResponse> {
  return request<AttackResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}/attack`,
    jsonInit({ moveName }, token),
  );
}

export function leaveRoom(roomId: string, token: string): Promise<LeaveResponse> {
  return request<LeaveResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}/leave`,
    jsonInit({}, token),
  );
}

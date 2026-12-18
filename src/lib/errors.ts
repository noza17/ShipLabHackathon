import { NextResponse } from "next/server";
import type { ApiErrorResponse } from "@/types/game";

export const NO_STORE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function jsonOk<T>(body: T, status = 200): NextResponse<T> {
  return NextResponse.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

export function jsonError(err: unknown): NextResponse<ApiErrorResponse> {
  if (err instanceof ApiError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
        },
      },
      {
        status: err.status,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  console.error("[API Error]", err);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "サーバー内部でエラーが発生しました。",
      },
    },
    {
      status: 500,
      headers: NO_STORE_HEADERS,
    },
  );
}

export async function parseJsonBody<T>(req: Request): Promise<T> {
  try {
    const data = await req.json();
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      throw new ApiError(400, "INVALID_JSON", "JSONオブジェクト形式で送信してください。");
    }
    return data as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(400, "INVALID_JSON", "リクエストボディのJSON解析に失敗しました。");
  }
}

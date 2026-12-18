import {
  getCharacterCount,
  isValidTier,
  pickRandomCharacter,
  queryCharacters,
} from "@/lib/characters";
import { ApiError, jsonError, jsonOk } from "@/lib/errors";
import type { CharactersResponse } from "@/types/game";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  try {
    const randomFlag = searchParams.get("random");

    if (randomFlag === "1" || randomFlag === "true") {
      const payload: CharactersResponse = {
        total: getCharacterCount(),
        page: 1,
        limit: 1,
        items: [pickRandomCharacter()],
      };
      return jsonOk(payload);
    }

    const tier = searchParams.get("tier");
    if (tier && !isValidTier(tier.trim())) {
      throw new ApiError(
        400,
        "INVALID_TIER",
        "tier は コモン / レア / エピック / レジェンダリー のいずれかを指定してください。",
      );
    }

    const pageRaw = searchParams.get("page");
    const limitRaw = searchParams.get("limit");
    const page = pageRaw ? Number.parseInt(pageRaw, 10) : 1;
    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 20;

    if (!Number.isFinite(page) || page < 1 || !Number.isFinite(limit) || limit < 1) {
      throw new ApiError(400, "INVALID_PAGINATION", "page と limit は1以上の整数で指定してください。");
    }

    const result = queryCharacters({
      tier,
      motif: searchParams.get("motif"),
      q: searchParams.get("q"),
      page,
      limit,
    });

    return jsonOk<CharactersResponse>(result);
  } catch (err) {
    return jsonError(err);
  }
}

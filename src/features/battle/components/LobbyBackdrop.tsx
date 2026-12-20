/**
 * ロビーの背景に並べるキャラ（固定）。スマホ 3×4 / タブレット 4×3 / PC 6×2 でちょうど埋まる 12 体。
 * レア度がばらけるように選んでいる。画像は public/character-images（または NEXT_PUBLIC_IMAGE_BASE_URL）から読む。
 */
const BACKDROP_IMAGES = [
  "0006.webp", // 血染めの室外機デビル（レジェンダリー）
  "0001.webp", // 炊飯器レックス・ゼノ（コモン）
  "0003.webp", // ハルマゲドン自動販売機バジリスク（レア）
  "0002.webp", // 残酷のコートザウルス（エピック）
  "0007.webp", // 廃墟の提灯ロード（レジェンダリー）
  "0015.webp", // 狂気ステラ観覧車（レア）
  "0011.webp", // 月下デーモンファスナー（エピック）
  "0059.webp", // 混沌の掛け軸センチネル（レジェンダリー）
  "0005.webp", // 嫉妬ドラゴン金槌（レア）
  "0009.webp", // 冷酷バラ歯ブラシ（コモン）
  "0081.webp", // アサシン看板コマンダー（レジェンダリー）
  "0012.webp", // 陰湿のクローゼットオーバーロード（エピック）
];

const IMAGE_BASE = (process.env.NEXT_PUBLIC_IMAGE_BASE_URL || "/character-images").replace(/\/+$/, "");

/**
 * ロビーの背景にキャラを並べて薄く敷く。
 * 前面の文字を邪魔しないよう、薄く・少し傾けて、上に白いもやを重ねる。飾りなので読み上げ・操作の対象にしない。
 */
export function LobbyBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="grid h-full grid-cols-3 grid-rows-4 gap-gutter-sm p-gutter-sm md:grid-cols-4 md:grid-rows-3 lg:grid-cols-6 lg:grid-rows-2 lg:gap-gutter-md lg:p-gutter-md">
        {BACKDROP_IMAGES.map((image, i) => (
          <div
            key={image}
            className={`relative min-h-0 overflow-hidden rounded-md border-2 border-outline-variant bg-white opacity-35 shadow-comic-sm ${
              i % 3 === 0 ? "-rotate-3" : i % 3 === 1 ? "rotate-2" : "-rotate-1"
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`${IMAGE_BASE}/${image}`}
              alt=""
              width={384}
              height={683}
              decoding="async"
              className="h-full w-full object-cover object-[center_20%]"
            />
          </div>
        ))}
      </div>
      {/* 中央ほど白くして、タイトルとフォームを読みやすくする */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,0.85)_0%,rgba(255,255,255,0.55)_55%,rgba(255,255,255,0.2)_100%)]" />
    </div>
  );
}

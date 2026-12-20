// 図鑑の一覧用サムネイルを作る: public/character-images/*.webp → public/character-thumbs/*.webp
// 使い方: node scripts/make-thumbs.mjs   （画像を差し替えたときだけ再実行すればよい）
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const SRC = path.resolve("public/character-images");
const DST = path.resolve("public/character-thumbs");
const WIDTH = 200;

fs.mkdirSync(DST, { recursive: true });
const files = fs.readdirSync(SRC).filter((f) => f.endsWith(".webp"));
let bytes = 0;
for (const file of files) {
  const out = path.join(DST, file);
  await sharp(path.join(SRC, file)).resize({ width: WIDTH }).webp({ quality: 55 }).toFile(out);
  bytes += fs.statSync(out).size;
}
console.log(`${files.length} thumbs, ${(bytes / 1024 / 1024).toFixed(1)} MB, avg ${(bytes / files.length / 1024).toFixed(1)} KB`);

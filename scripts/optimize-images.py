#!/usr/bin/env python3
"""
Resize & recompress character WebP images (e.g. 1152x2048 -> 512px wide)
for lightweight upload to Cloudflare R2 / Supabase Storage / CDN.

Requirements:
  pip install pillow

Usage:
  python3 scripts/optimize-images.py \
    --src "/home/selius_lab/Downloads/New Folder/ai_individual_2026_unpacked/images" \
    --dst "./optimized_images" \
    --max-width 512 \
    --quality 78
"""

import argparse
from pathlib import Path
from PIL import Image


def main() -> None:
    parser = argparse.ArgumentParser(description="Optimize character WebP images for web delivery.")
    parser.add_argument(
        "--src",
        type=Path,
        default=Path("/home/selius_lab/Downloads/New Folder/ai_individual_2026_unpacked/images"),
        help="Source directory containing *.webp files",
    )
    parser.add_argument("--dst", type=Path, required=True, help="Output directory")
    parser.add_argument("--max-width", type=int, default=512, help="Maximum width in pixels")
    parser.add_argument("--quality", type=int, default=78, help="WebP quality (0-100)")
    parser.add_argument("--limit", type=int, default=0, help="Process only first N images (0 = all)")
    args = parser.parse_args()

    files = sorted(args.src.glob("*.webp"))
    if args.limit > 0:
        files = files[: args.limit]
    if not files:
        raise SystemExit(f"No .webp files found in {args.src}")

    args.dst.mkdir(parents=True, exist_ok=True)
    src_bytes = 0
    dst_bytes = 0

    for idx, src_file in enumerate(files, start=1):
        src_bytes += src_file.stat().st_size
        out_file = args.dst / src_file.name
        with Image.open(src_file) as img:
            if img.width > args.max_width:
                ratio = args.max_width / img.width
                new_size = (args.max_width, max(1, round(img.height * ratio)))
                img = img.resize(new_size, Image.Resampling.LANCZOS)
            img.save(out_file, format="WEBP", quality=args.quality, method=6)
        dst_bytes += out_file.stat().st_size
        if idx % 200 == 0 or idx == len(files):
            print(
                f"[{idx}/{len(files)}] "
                f"{src_bytes / 1024 / 1024:.1f} MB -> {dst_bytes / 1024 / 1024:.1f} MB"
            )

    ratio_pct = (dst_bytes / src_bytes) * 100 if src_bytes else 0.0
    print(
        f"Done! {len(files)} images: "
        f"{src_bytes / 1024 / 1024:.2f} MB -> {dst_bytes / 1024 / 1024:.2f} MB ({ratio_pct:.1f}%)"
    )


if __name__ == "__main__":
    main()

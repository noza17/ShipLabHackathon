"use client";

import { formatNumber } from "../display";
import { useAnimatedNumber } from "../hooks";

interface HpBarProps {
  hp: number;
  maxHp: number;
  /** 最大 HP の表示: always=常に / wide=md 以上の画面だけ / never=出さない */
  showMax?: "always" | "wide" | "never";
}

export function HpBar({ hp, maxHp, showMax = "never" }: HpBarProps) {
  const shown = useAnimatedNumber(hp, 800);
  const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
  const danger = ratio <= 0.2;
  const maxClass = showMax === "always" ? "" : showMax === "wide" ? "hidden md:inline" : "hidden";

  return (
    <div className="flex flex-col gap-gutter-xs">
      <div className="flex items-center justify-between">
        <span className="font-label text-label-sm text-on-surface-variant">HP</span>
        <span className="font-label text-label-sm text-on-surface tabular-nums">
          {formatNumber(shown)}
          <span className={maxClass}> / {formatNumber(maxHp)}</span>
        </span>
      </div>
      <div
        role="meter"
        aria-label="HP"
        aria-valuemin={0}
        aria-valuemax={maxHp}
        aria-valuenow={hp}
        className="h-3 w-full overflow-hidden rounded-full border-2 border-outline-variant bg-surface-container-low md:h-3.5"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-700 ease-turn-shift ${
            danger ? "bg-hazard" : "bg-primary-container"
          }`}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  );
}

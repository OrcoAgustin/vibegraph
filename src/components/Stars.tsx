"use client";

import { useState } from "react";

export function Stars({
  value,
  onChange,
  size = "text-xl",
  disabled = false,
}: {
  value: number | null;
  onChange?: (v: number) => void;
  size?: string;
  disabled?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return (
    <div className={`flex ${size} leading-none`} onMouseLeave={() => setHover(null)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          disabled={disabled || !onChange}
          onMouseEnter={() => onChange && setHover(n)}
          onClick={() => onChange?.(n)}
          className={`px-0.5 transition-colors ${n <= shown ? "text-amber-400" : "text-neutral-700"} ${
            onChange ? "cursor-pointer" : "cursor-default"
          }`}
          aria-label={`${n} de 5`}
        >
          ★
        </button>
      ))}
    </div>
  );
}

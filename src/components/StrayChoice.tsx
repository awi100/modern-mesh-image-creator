"use client";

import React, { useId } from "react";
import type { StrayLevel } from "@/lib/stray-stitches";

const LEVELS: [StrayLevel, string][] = [
  ["off", "Off"],
  ["light", "Light"],
  ["strong", "Strong"],
];

export function StrayChoice({
  level,
  onChange,
  children,
  levels = LEVELS,
}: {
  level: StrayLevel;
  onChange: (level: StrayLevel) => void;
  children?: React.ReactNode;
  levels?: [StrayLevel, string][];
}) {
  const id = useId();
  return (
    <div>
      <p id={id} className="mb-2 text-sm text-slate-600 dark:text-slate-400">
        Tidy stray stitches
      </p>
      <div role="group" aria-labelledby={id} className="flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600">
        {levels.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={level === value}
            onClick={() => onChange(value)}
            className={`min-h-10 flex-1 px-3 text-sm md:min-h-9 ${
              level === value
                ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                : "bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400" aria-live="polite">
        {children}
      </p>
    </div>
  );
}

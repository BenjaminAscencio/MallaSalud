"use client";

import { useEffect, useState } from "react";

export type FontScaleLevel = "md" | "lg" | "xl";

const STORAGE_KEY = "mallasalud_font_scale";
const LEGACY_KEY = "mallasalud_font";
const SYNC_EVENT = "mallasalud:font-scale-change";

const LEVELS: Array<{
  id: FontScaleLevel;
  shortLabel: string;
  label: string;
  title: string;
}> = [
  { id: "md", shortLabel: "A", label: "Mediano", title: "Tamaño de letra mediano (normal)" },
  { id: "lg", shortLabel: "A+", label: "Grande", title: "Tamaño de letra grande" },
  { id: "xl", shortLabel: "A++", label: "Extra Grande", title: "Tamaño de letra extra grande" },
];

export function applyFontScale(level: FontScaleLevel) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.fontScale = level;
  root.classList.toggle("font-accessible-lg", level === "lg");
}

export function readStoredFontScale(): FontScaleLevel {
  if (typeof window === "undefined") return "md";
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === "md" || saved === "lg" || saved === "xl") {
    return saved;
  }
  const legacy = window.localStorage.getItem(LEGACY_KEY);
  if (legacy === "grande") return "lg";
  return "md";
}

interface FontScaleControlProps {
  showLabels?: boolean;
  compact?: boolean;
}

export default function FontScaleControl({
  showLabels = false,
  compact = false,
}: FontScaleControlProps) {
  const [scale, setScale] = useState<FontScaleLevel>("md");

  useEffect(() => {
    const current = readStoredFontScale();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setScale(current);
    applyFontScale(current);

    const handleSync = (e: Event) => {
      const detail = (e as CustomEvent<FontScaleLevel>).detail;
      if (detail === "md" || detail === "lg" || detail === "xl") {
        setScale(detail);
        applyFontScale(detail);
      }
    };

    window.addEventListener(SYNC_EVENT, handleSync);
    return () => window.removeEventListener(SYNC_EVENT, handleSync);
  }, []);

  const handleSelect = (next: FontScaleLevel) => {
    setScale(next);
    applyFontScale(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      window.localStorage.removeItem(LEGACY_KEY);
    } catch {
      // Ignorar si storage está bloqueado
    }
    window.dispatchEvent(new CustomEvent<FontScaleLevel>(SYNC_EVENT, { detail: next }));
  };

  return (
    <div
      role="group"
      aria-label="Tamaño de letra"
      className={`inline-flex items-center rounded-lg bg-slate-100 dark:bg-surface-dark-elevated border border-border-subtle/80 dark:border-border-dark-accent p-0.5 gap-0.5 ${
        compact ? "text-[11px]" : "text-xs"
      }`}
    >
      {LEVELS.map((item) => {
        const active = scale === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => handleSelect(item.id)}
            aria-pressed={active}
            title={item.title}
            aria-label={item.title}
            className={`inline-flex items-center justify-center rounded-md font-bold transition-colors cursor-pointer select-none ${
              compact ? "min-w-7 h-7 px-1.5" : "min-w-8 h-8 px-2"
            } ${
              active
                ? "bg-teal-primary text-white shadow-2xs"
                : "text-teal-deep dark:text-mint-medium hover:bg-white/80 dark:hover:bg-surface-dark-accent"
            }`}
          >
            <span>{showLabels ? `${item.shortLabel} ${item.label}` : item.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}

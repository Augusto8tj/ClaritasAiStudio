// /src/components/settings/theme-selector.tsx
"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { useTheme, type Theme } from "@/features/theme/hooks/use-theme";
import { cn } from "@/lib/utils";

const themes: { name: string; subtitle: string; value: Theme; swatches: [string, string, string] }[] = [
  { name: "Claritas Claro", subtitle: "Porcelana & Cobalto", value: "light", swatches: ["#F8FAFC", "#FFFFFF", "#194BB8"] },
  { name: "Obsidiana", subtitle: "Escuro Institucional", value: "dark", swatches: ["#0A0F1A", "#111827", "#3B82F6"] },
  { name: "Oceano", subtitle: "Ardósia Atlântica", value: "theme-ocean", swatches: ["#F2F7FB", "#FFFFFF", "#116EB0"] },
  { name: "Areia", subtitle: "Neutro Mineral", value: "theme-desert", swatches: ["#F8F5F0", "#FEFDFB", "#B05E1C"] },
  { name: "Floresta", subtitle: "Esmeralda Sóbrio", value: "theme-forest", swatches: ["#F3F7F4", "#FFFFFF", "#1C7C54"] },
];

export function ThemeSelector() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-medium text-foreground">Paleta de Cores</h3>
        <p className="text-xs text-muted-foreground">
          Alterna instantaneamente toda a estação de trabalho, gráficos e diálogos.
        </p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {themes.map((t) => {
          const active = theme === t.value;
          return (
            <button
              key={t.value}
              type="button"
              onClick={() => setTheme(t.value)}
              className={cn(
                "group relative flex flex-col items-start gap-2.5 rounded-xl border p-3 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                  : "border-border/80 bg-card hover:border-foreground/25"
              )}
            >
              <div className="flex w-full items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {t.swatches.map((hex, i) => (
                    <span
                      key={i}
                      className="h-4 w-4 rounded-full border border-black/10"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                {active && <Check className="h-3.5 w-3.5 text-primary" />}
              </div>
              <div>
                <div className="text-xs font-semibold text-foreground">{t.name}</div>
                <div className="text-[11px] text-muted-foreground">{t.subtitle}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

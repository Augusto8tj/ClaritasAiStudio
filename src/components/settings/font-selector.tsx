// /src/components/settings/font-selector.tsx
"use client";

import { Check } from "lucide-react";
import { useTheme, type Font } from "@/features/theme/hooks/use-theme";
import { cn } from "@/lib/utils";

const fonts: { name: string; sample: string; value: Font }[] = [
  { name: "DM Sans", sample: "Padrão Editorial", value: "font-body" },
  { name: "Public Sans", sample: "Alta Densidade", value: "font-roboto" },
  { name: "Manrope", sample: "Geométrica Suave", value: "font-lato" },
  { name: "JetBrains Mono", sample: "Terminal Quant", value: "font-courier" },
  { name: "Plus Jakarta", sample: "Display Preciso", value: "font-script" },
];

export function FontSelector() {
  const { font, setFont } = useTheme();

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-medium text-foreground">Família Tipográfica</h3>
        <p className="text-xs text-muted-foreground">
          Números em tabelas e métricas mantêm alinhamento tabular em todas as opções.
        </p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {fonts.map((f) => {
          const active = font === f.value;
          return (
            <button
              key={f.value}
              type="button"
              onClick={() => setFont(f.value)}
              className={cn(
                "flex flex-col items-start justify-between gap-2 rounded-xl border p-3 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                  : "border-border/80 bg-card hover:border-foreground/25"
              )}
            >
              <div className="flex w-full items-center justify-between">
                <span className={cn("text-lg font-semibold text-foreground", f.value)}>Aa</span>
                {active && <Check className="h-3.5 w-3.5 text-primary" />}
              </div>
              <div>
                <div className={cn("text-xs font-semibold text-foreground", f.value)}>{f.name}</div>
                <div className="text-[11px] text-muted-foreground">{f.sample}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

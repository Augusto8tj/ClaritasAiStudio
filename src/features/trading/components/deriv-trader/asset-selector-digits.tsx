// src/features/trading/components/deriv-trader/asset-selector-digits.tsx
"use client";

import React, { useState, useMemo } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Asset } from "@/lib/types";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

interface AssetSelectorProps {
  selectedAsset: string;
  onAssetChange: (value: string) => void;
  assetGroups: { label: string; options: Asset[] }[];
  isAssetsLoading: boolean;
  disabled?: boolean;
}

const submarketFilters = [
  { label: "Todos Dígitos", value: "all" },
  { label: "Volatilidade", value: "random_index" },
  { label: "Bull / Bear", value: "random_daily" },
];

export function AssetSelectorDigits({
  selectedAsset,
  onAssetChange,
  assetGroups,
  isAssetsLoading,
  disabled = false,
}: AssetSelectorProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  const [marketStatusFilter, setMarketStatusFilter] = useState("open");

  const filteredAssets = useMemo(() => {
    let assets = assetGroups.flatMap((g) => g.options);

    if (marketStatusFilter === "open") {
      assets = assets.filter((a) => a.marketIsOpen);
    }

    if (filter !== "all") {
      assets = assets.filter((a) => a.submarket === filter);
    }

    const regrouped: { [key: string]: Asset[] } = {};
    assets.forEach((asset) => {
      const groupLabel =
        assetGroups.find((g) => g.options.some((o) => o.value === asset.value))?.label ||
        "Índices Sintéticos (Dígitos)";
      if (!regrouped[groupLabel]) regrouped[groupLabel] = [];
      regrouped[groupLabel].push(asset);
    });

    return Object.keys(regrouped)
      .map((label) => ({
        label,
        options: regrouped[label],
      }))
      .filter((group) => group.options.length > 0);
  }, [assetGroups, filter, marketStatusFilter]);

  const selectedAssetLabel = useMemo(() => {
    for (const group of assetGroups) {
      const asset = group.options.find((a) => a.value === selectedAsset);
      if (asset) return asset.label;
    }
    return selectedAsset || "Selecione um ativo";
  }, [assetGroups, selectedAsset]);

  const filterCounts = useMemo(() => {
    const allAssets = assetGroups.flatMap((g) => g.options);
    const counts: Record<string, number> = { all: allAssets.length };
    submarketFilters.forEach((f) => {
      if (f.value !== "all") {
        counts[f.value] = allAssets.filter((a) => a.submarket === f.value).length;
      }
    });
    return counts;
  }, [assetGroups]);

  if (isAssetsLoading) {
    return <Skeleton className="h-10 w-full sm:w-[260px]" />;
  }

  return (
    <Popover open={open && !disabled} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          disabled={disabled}
          aria-expanded={open}
          className="w-full justify-between sm:w-[260px]"
        >
          <span className="truncate">{selectedAssetLabel}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(94vw,360px)] p-0">
        <Command>
          <CommandInput placeholder="Pesquisar índice de dígitos..." />
          <div className="space-y-2 border-b p-2">
            <div>
              <p className="px-1 pb-1 text-xs font-semibold text-muted-foreground">
                Ativos compatíveis com Dígitos (Deriv):
              </p>
              <div className="flex flex-wrap gap-1">
                {submarketFilters.map((f) => (
                  <Button
                    key={f.value}
                    variant={filter === f.value ? "default" : "outline"}
                    size="sm"
                    className="h-7 px-2.5 text-[11px]"
                    onClick={() => setFilter(f.value)}
                    disabled={filterCounts[f.value] === 0 && f.value !== "all"}
                  >
                    {f.label} ({filterCounts[f.value] || 0})
                  </Button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="px-1 text-xs font-semibold text-muted-foreground">Status:</span>
              <ToggleGroup
                type="single"
                value={marketStatusFilter}
                onValueChange={(v) => v && setMarketStatusFilter(v)}
                className="h-7"
              >
                <ToggleGroupItem value="open" className="h-7 px-2.5 text-xs">
                  Abertos
                </ToggleGroupItem>
                <ToggleGroupItem value="all" className="h-7 px-2.5 text-xs">
                  Todos
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
          <CommandList>
            <CommandEmpty>Nenhum índice de dígitos encontrado.</CommandEmpty>
            {filteredAssets.map((group) => (
              <CommandGroup key={group.label} heading={group.label}>
                {group.options.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={`${option.label} ${option.value}`}
                    onSelect={() => {
                      onAssetChange(option.value);
                      setOpen(false);
                    }}
                  >
                    <div className="flex w-full items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Check
                          className={cn(
                            "h-4 w-4",
                            selectedAsset === option.value ? "opacity-100" : "opacity-0"
                          )}
                        />
                        <span>{option.label}</span>
                      </div>
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <div
                              className={cn(
                                "h-2 w-2 rounded-full",
                                option.marketIsOpen ? "bg-emerald-500" : "bg-muted-foreground"
                              )}
                            />
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>Mercado {option.marketIsOpen ? "Aberto" : "Fechado"}</p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

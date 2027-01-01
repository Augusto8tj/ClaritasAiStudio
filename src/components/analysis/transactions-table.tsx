// /src/components/analysis/transactions-table.tsx
"use client";

import * as React from "react";
import {
  deleteTransaction,
  getTransactions,
} from "@/services/financial-data-service";
import type { Transaction } from "@/lib/types";
import { useAuth } from "@/features/auth/hooks/use-auth";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Utensils,
  Home,
  Car,
  Ticket,
  ShoppingCart,
  MoreHorizontal,
  ArrowDownLeft,
  ArrowUpRight,
  Search,
  Receipt,
  X,
  Trash2,
  Loader2,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import {
  FINANCIAL_DATA_UPDATED_EVENT,
  notifyFinancialDataUpdated,
} from "@/lib/ajudaIaEvents";

const categoryIcons: Record<string, React.ReactNode> = {
  Alimentação: <Utensils className="h-3.5 w-3.5" />,
  Compras: <ShoppingCart className="h-3.5 w-3.5" />,
  Moradia: <Home className="h-3.5 w-3.5" />,
  Transporte: <Car className="h-3.5 w-3.5" />,
  Lazer: <Ticket className="h-3.5 w-3.5" />,
  Contas: <Receipt className="h-3.5 w-3.5" />,
  Outros: <MoreHorizontal className="h-3.5 w-3.5" />,
};

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
});

type TypeFilter = "all" | "income" | "expense";

export function TransactionsTable() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [transactions, setTransactions] = React.useState<Transaction[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState<TypeFilter>("all");
  const [categoryFilter, setCategoryFilter] = React.useState<string>("all");

  const fetchData = React.useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      const data = await getTransactions(user.uid);
      data.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setTransactions(data);
    } catch (err) {
      console.error("Error fetching transactions:", err);
      toast({
        title: "Erro ao Carregar Transações",
        description: "Não foi possível buscar o seu histórico de transações.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [user, toast]);

  React.useEffect(() => {
    fetchData();
  }, [fetchData]);

  React.useEffect(() => {
    const onUpdate = () => fetchData();
    window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, onUpdate);
  }, [fetchData]);

  const handleDelete = async (tx: Transaction) => {
    if (!user?.uid) return;
    setDeletingId(tx.id);
    try {
      await deleteTransaction(user.uid, tx.id);
      setTransactions((prev) => prev.filter((item) => item.id !== tx.id));
      toast({
        title: "Lançamento Removido",
        description: `"${tx.description}" foi removido do histórico.`,
      });
      notifyFinancialDataUpdated({
        kind: "transaction",
        summary: `Lançamento ${tx.description} removido`,
      });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Erro ao Remover",
        description: err?.message || "Não foi possível remover o lançamento.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  const categories = React.useMemo(() => {
    const unique = Array.from(
      new Set(transactions.map((t) => t.category).filter(Boolean))
    );
    return unique.sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [transactions]);

  const filteredTransactions = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transactions.filter((t) => {
      if (typeFilter !== "all" && t.type !== typeFilter) return false;
      if (categoryFilter !== "all" && t.category !== categoryFilter) return false;
      if (q) {
        const desc = (t.description || "").toLowerCase();
        const cat = (t.category || "").toLowerCase();
        if (!desc.includes(q) && !cat.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, searchQuery, typeFilter, categoryFilter]);

  const hasActiveFilters =
    searchQuery.trim() !== "" || typeFilter !== "all" || categoryFilter !== "all";

  const clearFilters = () => {
    setSearchQuery("");
    setTypeFilter("all");
    setCategoryFilter("all");
  };

  return (
    <section className="rounded-2xl border border-border/80 bg-card overflow-hidden">
      <div className="p-4 sm:p-6 border-b border-border/60 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-semibold font-headline text-foreground">
              Extrato de Lançamentos
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Histórico completo de receitas e despesas com busca instantânea.
            </p>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            Exibindo{" "}
            <span className="font-medium text-foreground">
              {filteredTransactions.length}
            </span>{" "}
            de{" "}
            <span className="font-medium text-foreground">
              {transactions.length}
            </span>{" "}
            registro(s)
          </p>
        </div>

        <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por descrição ou categoria..."
              aria-label="Buscar lançamentos"
              className="pl-9 h-10 sm:h-9 bg-background"
            />
          </div>

          <div
            role="group"
            aria-label="Filtrar por tipo de lançamento"
            className="grid grid-cols-3 sm:inline-flex rounded-lg border border-border bg-muted/40 p-0.5 shrink-0"
          >
            {(
              [
                { value: "all", label: "Todas" },
                { value: "income", label: "Receitas" },
                { value: "expense", label: "Despesas" },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setTypeFilter(option.value)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  typeFilter === option.value
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger
              aria-label="Filtrar por categoria"
              className="w-full lg:w-[190px] h-10 sm:h-9 bg-background"
            >
              <SelectValue placeholder="Todas as categorias" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as categorias</SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {cat}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearFilters}
              className="h-9 px-2.5 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
            >
              <X className="h-3.5 w-3.5 mr-1" />
              Limpar
            </Button>
          )}
        </div>
      </div>

      {/* Lista mobile amigável para smartphones (<640px) */}
      <div className="sm:hidden divide-y divide-border/60">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="p-4 flex items-center justify-between gap-3">
              <div className="space-y-2 flex-1">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="h-4 w-20" />
            </div>
          ))
        ) : filteredTransactions.length > 0 ? (
          filteredTransactions.map((t) => {
            const isIncome = t.type === "income";
            const isDeleting = deletingId === t.id;
            return (
              <div
                key={t.id}
                className="p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="h-9 w-9 rounded-xl bg-muted/70 flex items-center justify-center text-foreground/80 shrink-0">
                    {categoryIcons[t.category] || categoryIcons["Outros"]}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      {t.description}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {t.category} ·{" "}
                      {new Date(t.date).toLocaleDateString("pt-BR", {
                        timeZone: "UTC",
                      })}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`text-sm font-semibold tabular-nums whitespace-nowrap ${
                      isIncome
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {isIncome ? "+" : "-"}
                    {brlFormatter.format(t.amount)}
                  </span>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        aria-label={`Remover ${t.description}`}
                        disabled={isDeleting}
                      >
                        {isDeleting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remover lançamento?</AlertDialogTitle>
                        <AlertDialogDescription>
                          Esta ação remove &ldquo;{t.description}&rdquo; permanentemente do seu extrato.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => handleDelete(t)}
                          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                          Remover
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </div>
            );
          })
        ) : null}
      </div>

      {/* Tabela desktop (>=640px) */}
      <div className="hidden sm:block overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent border-border/60">
              <TableHead className="pl-6 text-xs font-medium text-muted-foreground">
                Descrição
              </TableHead>
              <TableHead className="text-xs font-medium text-muted-foreground">
                Categoria
              </TableHead>
              <TableHead className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                Data
              </TableHead>
              <TableHead className="text-right text-xs font-medium text-muted-foreground">
                Valor
              </TableHead>
              <TableHead className="w-12 pr-6 text-right text-xs font-medium text-muted-foreground">
                <span className="sr-only">Ações</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i} className="border-border/50">
                  <TableCell className="pl-6 py-3.5">
                    <Skeleton className="h-4 w-44" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-24" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-20" />
                  </TableCell>
                  <TableCell className="text-right">
                    <Skeleton className="h-4 w-20 ml-auto" />
                  </TableCell>
                  <TableCell className="pr-6" />
                </TableRow>
              ))
            ) : filteredTransactions.length > 0 ? (
              filteredTransactions.map((t) => {
                const isIncome = t.type === "income";
                const isDeleting = deletingId === t.id;
                return (
                  <TableRow
                    key={t.id}
                    className="h-12 border-border/50 hover:bg-muted/35 transition-colors"
                  >
                    <TableCell className="pl-6 font-medium text-foreground max-w-[280px] truncate">
                      {t.description}
                    </TableCell>
                    <TableCell>
                      <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="h-6 w-6 rounded-md bg-muted/70 flex items-center justify-center text-foreground/80 shrink-0">
                          {categoryIcons[t.category] || categoryIcons["Outros"]}
                        </span>
                        <span className="whitespace-nowrap">{t.category}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {new Date(t.date).toLocaleDateString("pt-BR", {
                        timeZone: "UTC",
                      })}
                    </TableCell>
                    <TableCell
                      className={`text-right font-semibold tabular-nums whitespace-nowrap ${
                        isIncome
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        {isIncome ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownLeft className="h-3.5 w-3.5" />
                        )}
                        {isIncome ? "+" : "-"}
                        {brlFormatter.format(t.amount)}
                      </span>
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            aria-label={`Remover ${t.description}`}
                            disabled={isDeleting}
                          >
                            {isDeleting ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Remover lançamento?</AlertDialogTitle>
                            <AlertDialogDescription>
                              Esta ação remove &ldquo;{t.description}&rdquo; permanentemente do seu extrato.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancelar</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => handleDelete(t)}
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            >
                              Remover
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </TableCell>
                  </TableRow>
                );
              })
            ) : null}
          </TableBody>
        </Table>
      </div>

      {/* Estado vazio unificado (mobile + desktop) */}
      {!loading && filteredTransactions.length === 0 && (
        <div className="py-12 px-4 text-center">
          <div className="flex flex-col items-center justify-center gap-2.5 max-w-sm mx-auto">
            <Receipt className="h-8 w-8 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">
              {hasActiveFilters
                ? "Nenhum lançamento combina com os filtros atuais"
                : "Nenhum lançamento registrado ainda"}
            </p>
            <p className="text-xs text-muted-foreground">
              {hasActiveFilters
                ? "Ajuste a busca ou limpe os filtros para ver todo o extrato."
                : "Adicione manualmente ou diga por voz “Gastei 65 reais no mercado hoje”."}
            </p>
            {hasActiveFilters ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={clearFilters}
                className="mt-1"
              >
                Limpar filtros
              </Button>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                <AddTransactionDialog variant="default" size="sm" />
                <OpenAjudaIaButton
                  size="sm"
                  variant="outline"
                  icon="mic"
                  options={{ tab: "chat", startVoice: true }}
                >
                  Falar lançamento
                </OpenAjudaIaButton>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

// /src/features/financials/components/dashboard/upcoming-bills.tsx
'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Clock, Mic } from "lucide-react";
import type { Transaction } from "@/lib/types";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { getTransactions } from "@/services/financial-data-service";
import { useEffect, useState, useCallback } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import { openAjudaIa, subscribeFinancialDataUpdates } from "@/lib/ajudaIaEvents";

function getBills(transactions: Transaction[]) {
  const bills = transactions.filter((t) => t.category === "Contas" && t.type === "expense");
  const today = new Date();

  return bills
    .map((bill) => {
      const dueDate = new Date(bill.date);
      const status = dueDate < today ? "Paga" : "Próxima";
      return {
        recipient: bill.description,
        dueDate: bill.date,
        amount: bill.amount,
        status,
      };
    })
    .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
}

export function UpcomingBills() {
  const { user } = useAuth();
  const [bills, setBills] = useState<ReturnType<typeof getBills>>([]);
  const [loading, setLoading] = useState(true);

  const activeUid = user?.uid || user?.id || "";

  const fetchBills = useCallback(async (silent = false) => {
    if (!activeUid) {
      setLoading(false);
      setBills([]);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const transactions = await getTransactions(activeUid);
      setBills(getBills(transactions));
    } catch (error) {
      console.error("Failed to fetch transactions for bills:", error);
      setBills([]);
    } finally {
      setLoading(false);
    }
  }, [activeUid]);

  useEffect(() => {
    void fetchBills(false);
    return subscribeFinancialDataUpdates(
      () => {
        void fetchBills(true);
      },
      { userId: activeUid || undefined, kinds: ["transaction"], revalidateOnFocus: true }
    );
  }, [activeUid, fetchBills]);

  if (loading) {
    return <Skeleton className="h-60 w-full rounded-2xl" />;
  }

  return (
    <Card className="rounded-2xl border-border/80 overflow-hidden">
      <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="font-headline text-base">Contas do Ciclo</CardTitle>
          <CardDescription>
            Compromissos registrados na categoria Contas · {bills.length}{" "}
            {bills.length === 1 ? "registro" : "registros"}
          </CardDescription>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <AddTransactionDialog
            defaultType="expense"
            defaultCategory="Contas"
            triggerLabel="Nova conta"
            variant="outline"
            size="sm"
            className="h-8 px-2.5 text-xs whitespace-nowrap"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-primary hover:text-primary shrink-0"
            aria-label="Lançar conta por voz"
            title="Lançar conta por voz"
            onClick={() => openAjudaIa({ tab: "chat", startVoice: true })}
          >
            <Mic className="h-3.5 w-3.5" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Descrição</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead>Data</TableHead>
                <TableHead className="text-right pr-6">Valor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bills.length > 0 ? (
                bills.slice(0, 6).map((bill, index) => (
                  <TableRow key={index} className="h-11">
                    <TableCell className="pl-6 font-medium text-foreground">{bill.recipient}</TableCell>
                    <TableCell>
                      {bill.status === "Paga" ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          Paga
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          Próxima
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums text-xs">
                      {new Date(bill.dueDate).toLocaleDateString("pt-BR", { timeZone: "UTC" })}
                    </TableCell>
                    <TableCell className="pr-6 text-right font-mono font-medium tabular-nums text-sm">
                      {bill.amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={4} className="text-center py-10 px-6">
                    <p className="text-sm font-medium text-foreground">Nenhuma conta fixa registrada</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Diga na Ajuda IA: &ldquo;Lançar conta de energia de 180 reais&rdquo; para acompanhar vencimentos aqui.
                    </p>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}

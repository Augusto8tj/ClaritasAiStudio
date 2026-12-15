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
import { CheckCircle2, Clock } from "lucide-react";
import type { Transaction } from "@/lib/types";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { getTransactions } from "@/services/financial-data-service";
import { useEffect, useState, useCallback } from "react";
import { Skeleton } from "@/components/ui/skeleton";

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

  const fetchBills = useCallback(async () => {
    if (!user) {
      setLoading(false);
      setBills([]);
      return;
    }
    setLoading(true);
    try {
      const transactions = await getTransactions(user.uid);
      setBills(getBills(transactions));
    } catch (error) {
      console.error("Failed to fetch transactions for bills:", error);
      setBills([]);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchBills();
  }, [fetchBills]);

  if (loading) {
    return <Skeleton className="h-56 w-full rounded-xl" />;
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>Contas Recentes</CardTitle>
        <CardDescription>
          Compromissos registrados na categoria &ldquo;Contas&rdquo; para este ciclo.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Beneficiário</TableHead>
              <TableHead>Situação</TableHead>
              <TableHead>Vencimento</TableHead>
              <TableHead className="text-right">Valor</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bills.length > 0 ? (
              bills.map((bill, index) => (
                <TableRow key={index}>
                  <TableCell className="font-medium text-foreground">{bill.recipient}</TableCell>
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
                  <TableCell className="text-muted-foreground tabular-nums">
                    {new Date(bill.dueDate).toLocaleDateString("pt-BR", { timeZone: "UTC" })}
                  </TableCell>
                  <TableCell className="text-right font-mono font-medium tabular-nums">
                    {bill.amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={4} className="text-center py-10 text-sm text-muted-foreground">
                  Nenhuma conta registrada. Adicione despesas na categoria &ldquo;Contas&rdquo; para acompanhá-las aqui.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

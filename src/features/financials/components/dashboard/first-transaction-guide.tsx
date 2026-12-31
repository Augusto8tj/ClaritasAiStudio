// /src/features/financials/components/dashboard/first-transaction-guide.tsx
"use client";

import { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Lightbulb, Mic, Sparkles } from "lucide-react";
import { getTransactions } from "@/services/financial-data-service";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { FINANCIAL_DATA_UPDATED_EVENT, openAjudaIa } from "@/lib/ajudaIaEvents";

export function FirstTransactionGuide() {
    const { user } = useAuth();
    const [hasTransactions, setHasTransactions] = useState<boolean | null>(null);

    useEffect(() => {
        if (!user) {
            setHasTransactions(false);
            return;
        }

        let isMounted = true;

        async function checkTransactions() {
            try {
                if (!user) {
                    if (isMounted) setHasTransactions(false);
                    return;
                }
                const transactions = await getTransactions(user.uid);
                if (isMounted) {
                    setHasTransactions(transactions.length > 0);
                }
            } catch (e) {
                console.error("FirstTransactionGuide: Falha ao buscar transações, o guia pode não ser exibido.", e);
                if (isMounted) {
                    setHasTransactions(true);
                }
            }
        }

        void checkTransactions();
        const onUpdated = () => {
            void checkTransactions();
        };
        window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, onUpdated);

        return () => {
            isMounted = false;
            window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, onUpdated);
        };
    }, [user]);

    if (hasTransactions === null || hasTransactions === true) {
        return null;
    }

    return (
        <Card className="col-span-1 md:col-span-2 lg:col-span-4 bg-primary/5 border-primary/20">
            <CardHeader className="flex flex-row items-center gap-4">
                <Lightbulb className="h-6 w-6 text-primary" />
                <div>
                    <CardTitle className="text-primary font-headline">Bem-vindo ao Claritas!</CardTitle>
                    <CardDescription className="text-primary/90">
                        Para começar, registre suas receitas, despesas e metas por voz ou texto na Ajuda IA unificada.
                    </CardDescription>
                </div>
            </CardHeader>
            <CardContent>
                <p className="text-sm mb-4">
                    Abra a <b>Ajuda IA Claritas</b> e diga ou digite, por exemplo: <b>&ldquo;Gastei R$80 com jantar&rdquo;</b> ou <b>&ldquo;Recebi meu salário de R$5000&rdquo;</b>.
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => openAjudaIa({ tab: "copiloto" })}
                        className="bg-transparent text-primary border-primary/50 hover:bg-primary/10 hover:text-primary"
                    >
                        <Sparkles className="mr-2 h-4 w-4" />
                        Abrir Ajuda IA (Copiloto)
                    </Button>
                    <Button
                        type="button"
                        size="default"
                        onClick={() => openAjudaIa({ tab: "chat", startVoice: true })}
                    >
                        <Mic className="mr-2 h-4 w-4" />
                        Lançar por Voz
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
}

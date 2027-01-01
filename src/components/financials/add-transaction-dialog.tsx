// /src/components/financials/add-transaction-dialog.tsx
"use client";

import * as React from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Loader2,
  Plus,
} from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  addTransaction,
  getExpenseCategories,
} from "@/services/financial-data-service";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import {
  FINANCIAL_DATA_UPDATED_EVENT,
  notifyFinancialDataUpdated,
} from "@/lib/ajudaIaEvents";

const DEFAULT_CATEGORIES = [
  "Alimentação",
  "Moradia",
  "Transporte",
  "Lazer",
  "Compras",
  "Contas",
  "Outros",
];

const formSchema = z.object({
  type: z.enum(["expense", "income"]),
  description: z.string().trim().min(1, "Informe uma descrição para o lançamento."),
  amount: z.coerce.number().positive("Informe um valor maior que zero."),
  category: z.string().trim().min(1, "Escolha uma categoria."),
  date: z.string().min(1, "Informe a data do lançamento."),
});

type FormValues = z.infer<typeof formSchema>;

interface AddTransactionDialogProps {
  defaultType?: "expense" | "income";
  defaultCategory?: string;
  triggerLabel?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  onCreated?: () => void;
}

export function AddTransactionDialog({
  defaultType = "expense",
  defaultCategory,
  triggerLabel = "Novo Lançamento",
  variant = "default",
  size = "sm",
  className,
  onCreated,
}: AddTransactionDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [categories, setCategories] = React.useState<string[]>(DEFAULT_CATEGORIES);

  const todayIso = React.useMemo(() => new Date().toISOString().slice(0, 10), []);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      type: defaultType,
      description: "",
      amount: undefined as unknown as number,
      category: defaultCategory || (defaultType === "income" ? "Receita" : "Alimentação"),
      date: todayIso,
    },
  });

  const watchedType = form.watch("type");

  const loadCategories = React.useCallback(async () => {
    if (!user?.uid) return;
    try {
      const list = await getExpenseCategories(user.uid);
      if (list.length > 0) {
        setCategories(Array.from(new Set([...list, ...DEFAULT_CATEGORIES])));
      }
    } catch {
      // mantém lista padrão
    }
  }, [user?.uid]);

  React.useEffect(() => {
    if (open) {
      void loadCategories();
    }
  }, [open, loadCategories]);

  React.useEffect(() => {
    const onUpdated = () => void loadCategories();
    window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, onUpdated);
  }, [loadCategories]);

  const handleTypeChange = (nextType: "expense" | "income") => {
    form.setValue("type", nextType);
    if (nextType === "income") {
      form.setValue("category", "Receita");
    } else if (form.getValues("category") === "Receita") {
      form.setValue("category", defaultCategory || categories[0] || "Alimentação");
    }
  };

  const onSubmit: SubmitHandler<FormValues> = async (data) => {
    if (!user?.uid) {
      toast({
        variant: "destructive",
        title: "Sessão necessária",
        description: "Faça login na sua conta para salvar lançamentos.",
      });
      return;
    }

    setLoading(true);
    try {
      const message = await addTransaction(user.uid, {
        description: data.description,
        amount: data.amount,
        type: data.type,
        category: data.category,
        date: data.date,
      });

      toast({
        title: data.type === "income" ? "Receita Registrada" : "Despesa Registrada",
        description: message,
      });

      notifyFinancialDataUpdated({
        kind: "transaction",
        summary: message,
      });

      onCreated?.();
      setOpen(false);
      form.reset({
        type: defaultType,
        description: "",
        amount: undefined as unknown as number,
        category: defaultCategory || (defaultType === "income" ? "Receita" : "Alimentação"),
        date: new Date().toISOString().slice(0, 10),
      });
    } catch (error: any) {
      console.error("[AddTransactionDialog] Erro ao salvar lançamento:", error);
      toast({
        variant: "destructive",
        title: "Erro ao Salvar",
        description: error?.message || "Não foi possível salvar o lançamento.",
      });
    } finally {
      setLoading(false);
    }
  };

  const selectableCategories =
    watchedType === "income"
      ? ["Receita", "Salário", "Freelance", "Rendimentos", ...categories]
      : categories;

  const uniqueSelectableCategories = Array.from(new Set(selectableCategories));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={variant}
          size={size}
          className={className}
        >
          <Plus className="h-4 w-4" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[460px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-headline">Novo Lançamento Financeiro</DialogTitle>
          <DialogDescription>
            Registre uma despesa ou receita manualmente. Os gráficos, extrato e orçamento são atualizados na hora.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 pt-1">
            <div
              role="group"
              aria-label="Tipo de lançamento"
              className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/40 p-1"
            >
              <button
                type="button"
                onClick={() => handleTypeChange("expense")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                  watchedType === "expense"
                    ? "bg-background text-rose-600 dark:text-rose-400 shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <ArrowDownLeft className="h-4 w-4" />
                Despesa
              </button>
              <button
                type="button"
                onClick={() => handleTypeChange("income")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                  watchedType === "income"
                    ? "bg-background text-emerald-600 dark:text-emerald-400 shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <ArrowUpRight className="h-4 w-4" />
                Receita
              </button>
            </div>

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Descrição</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={
                        watchedType === "income"
                          ? "Ex: Salário mensal, Freelance..."
                          : "Ex: Supermercado, Farmácia, Conta de luz..."
                      }
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Valor (R$)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder="0,00"
                        value={field.value ?? ""}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="date"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Data</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="category"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Categoria</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione a categoria" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {uniqueSelectableCategories.map((cat) => (
                        <SelectItem key={cat} value={cat}>
                          {cat}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <DialogFooter className="pt-2 gap-2 sm:gap-0">
              <DialogClose asChild>
                <Button type="button" variant="ghost" disabled={loading}>
                  Cancelar
                </Button>
              </DialogClose>
              <Button type="submit" disabled={loading}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Salvar Lançamento
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

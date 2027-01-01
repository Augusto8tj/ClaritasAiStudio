// /src/components/budget/add-budget-category-dialog.tsx
"use client";

import * as React from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { FolderPlus, Loader2 } from "lucide-react";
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
import { updateBudgetLimit } from "@/services/financial-data-service";
import type { BudgetCategory } from "@/lib/types";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { notifyFinancialDataUpdated } from "@/lib/ajudaIaEvents";

const SUGGESTED_CATEGORIES = [
  "Saúde",
  "Educação",
  "Assinaturas",
  "Investimentos",
  "Pets",
  "Viagens",
];

const formSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Informe um nome com pelo menos 2 letras.")
    .max(32, "Use no máximo 32 caracteres."),
  budgeted: z.coerce
    .number()
    .min(1, "Defina um limite mensal maior que R$ 0."),
});

type FormValues = z.infer<typeof formSchema>;

interface AddBudgetCategoryDialogProps {
  onCategoryAdded?: (category: BudgetCategory) => void;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}

export function AddBudgetCategoryDialog({
  onCategoryAdded,
  variant = "default",
  size = "sm",
  className,
}: AddBudgetCategoryDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      budgeted: 500,
    },
  });

  const onSubmit: SubmitHandler<FormValues> = async (data) => {
    const activeUid = user?.uid || user?.id || "";
    if (!activeUid) {
      toast({
        variant: "destructive",
        title: "Sessão necessária",
        description: "Faça login na sua conta para criar categorias de orçamento.",
      });
      return;
    }

    setLoading(true);
    try {
      const created = await updateBudgetLimit(
        activeUid,
        data.name.trim(),
        data.budgeted
      );
      if (!created) {
        throw new Error("Não foi possível salvar a nova categoria.");
      }

      toast({
        title: "Categoria Criada",
        description: `"${created.name}" adicionada com limite mensal de R$ ${created.budgeted.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}.`,
      });

      onCategoryAdded?.(created);
      notifyFinancialDataUpdated({
        kind: "budget",
        summary: `Nova categoria ${created.name} criada`,
      });

      setOpen(false);
      form.reset({ name: "", budgeted: 500 });
    } catch (error: any) {
      console.error("[AddBudgetCategoryDialog] Erro:", error);
      toast({
        variant: "destructive",
        title: "Erro ao Criar Categoria",
        description: error?.message || "Tente novamente em instantes.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={variant}
          size={size}
          className={className}
        >
          <FolderPlus className="h-4 w-4" />
          Nova Categoria
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="font-headline">Nova Categoria de Orçamento</DialogTitle>
          <DialogDescription>
            Crie uma categoria personalizada e defina o teto mensal. Ela também ficará disponível nos lançamentos.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 pt-1">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Nome da Categoria</FormLabel>
                  <FormControl>
                    <Input placeholder="Ex: Saúde, Educação, Assinaturas..." {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Sugestões rápidas:</p>
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTED_CATEGORIES.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => form.setValue("name", suggestion, { shouldValidate: true })}
                    className="rounded-md border border-border bg-muted/40 hover:bg-muted px-2.5 py-1 text-xs font-medium text-foreground transition-colors"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>

            <FormField
              control={form.control}
              name="budgeted"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Limite Mensal (R$)</FormLabel>
                  <FormControl>
                    <Input type="number" step="10" min="1" {...field} />
                  </FormControl>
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
                Criar Categoria
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

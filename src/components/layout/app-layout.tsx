'use client';

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  HelpCircle,
  LayoutDashboard,
  Settings,
  Sparkles,
  Target,
  User,
  PiggyBank,
  CandlestickChart,
  TestTube,
  Layers,
  ChevronDown,
  ChevronRight,
  Activity,
  PanelLeftClose,
  PanelRightClose,
  Archive,
  Wand2,
  Briefcase,
  BarChartHorizontal,
  Calculator,
  Crosshair,
  Zap,
  Globe,
  RefreshCw,
  Terminal,
  Radar,
  Brain,
  ShieldCheck,
  FlaskConical,
  History,
  Moon,
  Sun,
  Gauge,
  Cpu,
  type LucideIcon,
} from "lucide-react";
import {
  Sidebar,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  SidebarInset,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarFooter,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Logo } from "@/components/icons";
import { UserNav } from "@/components/auth/user-nav";
import { SessionSecurityBar } from "@/components/auth/session-security-bar";
import { AuthGuard } from "@/components/auth/auth-guard";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { useTheme } from "@/features/theme/hooks/use-theme";
import { useIsMobile } from "@/hooks/use-mobile";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { SuporteIAWidget } from "@/components/help/SuporteIAWidget";
import { openAjudaIa } from "@/lib/ajudaIaEvents";
import { OfflineIndicator, PWAInstallButton } from "@/components/pwa/pwa-install-controls";

interface NavItem {
  href: string;
  icon: LucideIcon;
  label: string;
  section: string;
  adminOnly?: boolean;
  hidden?: boolean;
}

const primaryNavItems: NavItem[] = [
  { href: "/", icon: LayoutDashboard, label: "Painel", section: "Finanças" },
  { href: "/analysis", icon: BarChart3, label: "Análise", section: "Finanças" },
  { href: "/budget", icon: PiggyBank, label: "Orçamento", section: "Finanças" },
  { href: "/goals", icon: Target, label: "Metas", section: "Finanças" },
  { href: "/portfolio", icon: Briefcase, label: "Portfólio", section: "Finanças" },
];

const quantSuiteNavItems: NavItem[] = [
  { href: "/quant-strike-suite", icon: Zap, label: "Quant Strike Suite", section: "Suíte Quant" },
  { href: "/apex-omni-desk-v10", icon: Radar, label: "Apex Omni-Desk v10", section: "Suíte Quant" },
  { href: "/apex-mt5-omni-desk", icon: Cpu, label: "Apex MT5 Omni-Desk", section: "Suíte Quant" },
  { href: "/apex-hft-lab", icon: Gauge, label: "Apex HFT Desk", section: "Suíte Quant" },
  { href: "/ai-quant-terminal-v4", icon: FlaskConical, label: "Crypto Lab V4", section: "Suíte Quant" },
  { href: "/ai-quant-terminal-v3", icon: TestTube, label: "Quant Radar V3", section: "Suíte Quant" },
];

const derivLabsNavItems: NavItem[] = [
  { href: "/deriv-trader-accumulators", icon: BarChartHorizontal, label: "Deriv Accumulators", section: "Laboratórios Deriv" },
  { href: "/deriv-trader-multipliers", icon: Layers, label: "Deriv Multipliers", section: "Laboratórios Deriv" },
  { href: "/deriv-trader-reset", icon: RefreshCw, label: "Deriv Reset", section: "Laboratórios Deriv" },
  { href: "/deriv-trader-digits", icon: Crosshair, label: "Deriv Digits", section: "Laboratórios Deriv" },
  { href: "/volatility-analysis", icon: Calculator, label: "Análise de Volatilidade", section: "Laboratórios Deriv" },
  { href: "/deriv-trader-v2", icon: Wand2, label: "Deriv Trader 2.5", section: "Laboratórios Deriv" },
];

const legacyNavItems: NavItem[] = [
  { href: "/ai-quant-terminal", icon: Terminal, label: "Terminal Quant V1", section: "Arquivo" },
  { href: "/ai-quant-terminal-v2", icon: Radar, label: "Quant Radar V2", section: "Arquivo" },
  { href: "/deriv-trader", icon: CandlestickChart, label: "Deriv Trader V1", section: "Arquivo" },
  { href: "/deriv-trader-v3", icon: TestTube, label: "Trader 3.0 Lab", section: "Arquivo" },
  { href: "/trader", icon: Layers, label: "Plataformas Futuras", section: "Arquivo" },
];

const systemNavItems: NavItem[] = [
  { href: "/audit-log", icon: Archive, label: "Auditoria", section: "Sistema" },
  { href: "/status", icon: Activity, label: "Status do Sistema", section: "Sistema" },
  { href: "/admin", icon: ShieldCheck, label: "Admin & Planilha", section: "Sistema", adminOnly: true },
  { href: "/profile", icon: User, label: "Perfil", section: "Sistema", hidden: true },
  { href: "/settings", icon: Settings, label: "Configurações", section: "Sistema" },
  { href: "/help", icon: HelpCircle, label: "Ajuda", section: "Sistema" },
];

const allNavItems: NavItem[] = [
  ...primaryNavItems,
  ...quantSuiteNavItems,
  ...derivLabsNavItems,
  ...legacyNavItems,
  ...systemNavItems,
];

function NavGroupSection({
  title,
  items,
  pathname,
  isAdmin,
  onNavigate,
}: {
  title: string;
  items: NavItem[];
  pathname: string;
  isAdmin: boolean;
  onNavigate?: () => void;
}) {
  const visibleItems = items.filter((item) => !item.hidden && (!item.adminOnly || isAdmin));
  if (visibleItems.length === 0) return null;

  return (
    <SidebarGroup className="py-1.5 px-2">
      <SidebarGroupLabel className="px-2.5 text-xs font-medium text-muted-foreground/85 tracking-normal">
        {title}
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.5">
          {visibleItems.map((item) => {
            const active =
              pathname === item.href ||
              (item.href === "/quant-strike-suite" &&
                (pathname === "/backtesting" ||
                  pathname === "/forex-lab" ||
                  pathname === "/hf-strike-zone"));
            return (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  asChild
                  isActive={active}
                  tooltip={item.label}
                  className={cn(
                    "h-9 rounded-lg px-2.5 text-[13.5px] justify-start transition-colors duration-150",
                    active
                      ? "bg-primary/10 text-primary font-medium hover:bg-primary/15 hover:text-primary"
                      : "text-foreground/80 hover:bg-accent hover:text-foreground"
                  )}
                >
                  <Link href={item.href} onClick={onNavigate} className="whitespace-nowrap">
                    <item.icon className={cn("w-4 h-4 shrink-0", active ? "text-primary" : "text-muted-foreground")} />
                    <span className="truncate">{item.label}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function MainNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { isAdmin } = useAuth();
  const isLegacyActive = legacyNavItems.some((item) => pathname === item.href);
  const [legacyOpen, setLegacyOpen] = useState(isLegacyActive);

  return (
    <div className="flex flex-col gap-0.5 pb-4">
      <NavGroupSection
        title="Principal & Finanças"
        items={primaryNavItems}
        pathname={pathname}
        isAdmin={isAdmin}
        onNavigate={onNavigate}
      />

      <SidebarSeparator className="my-1 mx-3 opacity-60" />

      <NavGroupSection
        title="Suíte Quant Oficial"
        items={quantSuiteNavItems}
        pathname={pathname}
        isAdmin={isAdmin}
        onNavigate={onNavigate}
      />

      <SidebarSeparator className="my-1 mx-3 opacity-60" />

      <NavGroupSection
        title="Laboratórios Deriv"
        items={derivLabsNavItems}
        pathname={pathname}
        isAdmin={isAdmin}
        onNavigate={onNavigate}
      />

      <SidebarGroup className="py-1 px-2">
        <SidebarMenu>
          <Collapsible open={legacyOpen || isLegacyActive} onOpenChange={setLegacyOpen}>
            <SidebarMenuItem>
              <CollapsibleTrigger asChild>
                <SidebarMenuButton
                  className="h-9 rounded-lg px-2.5 w-full justify-start text-[13px] text-muted-foreground hover:text-foreground hover:bg-accent"
                  isActive={isLegacyActive}
                  tooltip="Legado & Experimental"
                >
                  <History className="w-4 h-4 shrink-0" />
                  <span className="truncate">Legado & Experimental</span>
                  <ChevronDown
                    className={cn(
                      "ml-auto h-3.5 w-3.5 shrink-0 transition-transform duration-150",
                      (legacyOpen || isLegacyActive) && "rotate-180"
                    )}
                  />
                </SidebarMenuButton>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <SidebarMenuSub className="mt-0.5 ml-3.5 border-l border-border/70 pl-2">
                  {legacyNavItems.map((item) => {
                    const active = pathname === item.href;
                    return (
                      <SidebarMenuSubItem key={item.href}>
                        <SidebarMenuSubButton
                          asChild
                          isActive={active}
                          className={cn(
                            "h-8 rounded-md text-xs",
                            active
                              ? "bg-primary/10 text-primary font-medium"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          <Link href={item.href} onClick={onNavigate} className="whitespace-nowrap">
                            <item.icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </Link>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    );
                  })}
                </SidebarMenuSub>
              </CollapsibleContent>
            </SidebarMenuItem>
          </Collapsible>
        </SidebarMenu>
      </SidebarGroup>

      <SidebarSeparator className="my-1 mx-3 opacity-60" />

      <NavGroupSection
        title="Sistema & Governança"
        items={systemNavItems}
        pathname={pathname}
        isAdmin={isAdmin}
        onNavigate={onNavigate}
      />
    </div>
  );
}

function MobileSidebar() {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
      <SheetContent
        side="left"
        className="w-[min(86vw,18.5rem)] bg-card p-0 text-foreground flex flex-col border-r border-border [&>button]:hidden"
      >
        <SheetHeader className="min-h-14 pt-safe px-4 py-3 flex flex-row items-center justify-between border-b border-border/80 space-y-0">
          <SheetTitle className="sr-only">Menu de Navegação</SheetTitle>
          <Link href="/" onClick={() => setOpenMobile(false)} className="flex items-center gap-2.5">
            <Logo className="w-7 h-7 text-primary shrink-0" />
            <span className="text-base font-semibold tracking-tight font-headline text-foreground whitespace-nowrap">
              Claritas
            </span>
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setOpenMobile(false)}
            className="h-9 px-2.5 text-xs text-muted-foreground"
          >
            Fechar
          </Button>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <MainNav onNavigate={() => setOpenMobile(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

const mobileBottomTabs: {
  href?: string;
  label: string;
  icon: LucideIcon;
  action?: "menu" | "ajuda-ia";
}[] = [
  { href: "/", label: "Painel", icon: LayoutDashboard },
  { href: "/apex-hft-lab", label: "Apex HFT", icon: Gauge },
  { href: "/backtesting", label: "Backtest", icon: FlaskConical },
  { label: "Ajuda IA", icon: Sparkles, action: "ajuda-ia" },
  { label: "Menu", icon: Layers, action: "menu" },
];

function MobileBottomNav() {
  const pathname = usePathname();
  const { setOpenMobile, openMobile } = useSidebar();

  return (
    <nav
      aria-label="Navegação rápida mobile"
      className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-border/80 bg-card/95 backdrop-blur-md pb-safe"
    >
      <div className="grid grid-cols-5 items-center h-[3.75rem] px-1">
        {mobileBottomTabs.map((tab) => {
          const Icon = tab.icon;
          if (tab.action === "ajuda-ia") {
            return (
              <button
                key="mobile-ajuda-ia-trigger"
                type="button"
                onClick={() => openAjudaIa({ tab: "chat" })}
                className="flex flex-col items-center justify-center min-h-[44px] rounded-xl gap-0.5 transition-colors active:scale-95 text-primary hover:text-primary/90"
                aria-label="Abrir Ajuda IA Claritas"
              >
                <Icon className="h-5 w-5" />
                <span className="text-[10px] font-medium leading-none tracking-tight">
                  {tab.label}
                </span>
              </button>
            );
          }
          if (tab.action === "menu") {
            return (
              <button
                key="mobile-menu-trigger"
                type="button"
                onClick={() => setOpenMobile(true)}
                className={cn(
                  "flex flex-col items-center justify-center min-h-[44px] rounded-xl gap-0.5 transition-colors active:scale-95",
                  openMobile ? "text-primary" : "text-muted-foreground hover:text-foreground"
                )}
                aria-label="Abrir menu completo"
              >
                <Icon className="h-5 w-5" />
                <span className="text-[10px] font-medium leading-none tracking-tight">
                  {tab.label}
                </span>
              </button>
            );
          }

          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href!}
              className={cn(
                "relative flex flex-col items-center justify-center min-h-[44px] rounded-xl gap-0.5 transition-colors active:scale-95",
                active ? "text-primary font-semibold" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {active && (
                <span className="absolute top-1 h-1 w-5 rounded-full bg-primary" />
              )}
              <Icon className={cn("h-5 w-5", active && "stroke-[2.3]")} />
              <span className="text-[10px] leading-none tracking-tight truncate max-w-full px-0.5">
                {tab.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

function DesktopSidebar() {
  const { state, toggleSidebar } = useSidebar();
  return (
    <Sidebar data-tip="sidebar-nav" className="border-r border-border/80 bg-card">
      <SidebarHeader className="h-14 px-4 flex flex-row items-center border-b border-border/70">
        <Link href="/" className="flex items-center gap-2.5 min-w-0">
          <Logo className="w-7 h-7 text-primary shrink-0" />
          <span className="text-base font-semibold tracking-tight font-headline text-foreground whitespace-nowrap group-data-[collapsible=icon]:hidden">
            Claritas
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <MainNav />
      </SidebarContent>
      <SidebarFooter className="border-t border-border/70 p-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={toggleSidebar}
          className="w-full justify-start text-muted-foreground hover:text-foreground h-9"
        >
          {state === "expanded" ? (
            <PanelLeftClose className="h-4 w-4 shrink-0" />
          ) : (
            <PanelRightClose className="h-4 w-4 shrink-0" />
          )}
          <span className="group-data-[collapsible=icon]:hidden text-xs">
            {state === "expanded" ? "Recolher menu" : "Expandir menu"}
          </span>
        </Button>
      </SidebarFooter>
    </Sidebar>
  );
}

function SidebarContent({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-sidebar="content"
      className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pt-2 group-data-[collapsible=icon]:overflow-hidden"
    >
      {children}
    </div>
  );
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isMobile = useIsMobile();
  const { theme, toggleDarkMode } = useTheme();
  const isAuthRoute = pathname === "/login" || pathname === "/signup" || pathname === "/verify-email";

  const activeNav = allNavItems.find((item) => item.href === pathname);
  const pageTitle = activeNav?.label || "Claritas";
  const pageSection = activeNav?.section || "Workspace";

  if (isAuthRoute) {
    return (
      <AuthGuard>
        <main className="min-h-[100dvh] bg-background pt-safe pb-safe">{children}</main>
      </AuthGuard>
    );
  }

  return (
    <AuthGuard>
      <SidebarProvider>
        {isMobile ? <MobileSidebar /> : <DesktopSidebar />}
        <SidebarInset className="bg-background min-h-[100dvh] min-w-0 overflow-x-clip">
          <header className="sticky top-0 z-20 pt-safe bg-background/90 backdrop-blur-md border-b border-border/80">
            <div className="flex items-center justify-between h-14 px-3 sm:px-6 gap-2 sm:gap-4">
              <div className="flex items-center gap-2 min-w-0">
                <SidebarTrigger className="md:hidden shrink-0 h-10 w-10" />
                <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
                  <span className="hidden sm:inline text-muted-foreground whitespace-nowrap">
                    {pageSection}
                  </span>
                  <ChevronRight className="hidden sm:inline h-3.5 w-3.5 text-muted-foreground/60 shrink-0" />
                  <span className="font-semibold font-headline text-foreground truncate text-sm sm:text-base">
                    {pageTitle}
                  </span>
                </nav>
              </div>
              <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                <PWAInstallButton />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  data-tip="header-theme-toggle"
                  onClick={toggleDarkMode}
                  className="h-9 w-9 text-muted-foreground hover:text-foreground shrink-0"
                  aria-label={theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
                  title={theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
                >
                  {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </Button>
                <div data-tip="header-security-bar">
                  <SessionSecurityBar />
                </div>
                <UserNav />
              </div>
            </div>
          </header>
          <main className="flex-1 min-w-0 pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
            {children}
          </main>
        </SidebarInset>
        <MobileBottomNav />
        <OfflineIndicator />
        <SuporteIAWidget />
      </SidebarProvider>
    </AuthGuard>
  );
}

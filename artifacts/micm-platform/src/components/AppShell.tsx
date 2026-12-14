import { type ReactNode, useEffect, useState } from "react";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { UserButton } from "@clerk/react";
import { useCurrentUser } from "@/hooks/useAuth";
import { useTheme } from "./ThemeProvider";
import {
  LayoutDashboard,
  ClipboardList,
  Zap,
  Users,
  Building2,
  BarChart3,
  TrendingUp,
  Brain,
  ShieldCheck,
  Info,
  Menu,
  X,
  Sun,
  Moon,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";

const navItems = [
  { label: "Info", icon: Info, href: "/info", roles: ["super_admin", "company_admin", "company_user"] },
  { label: "Dashboard", icon: LayoutDashboard, href: "/", roles: ["super_admin", "company_admin", "company_user"] },
  { label: "Assessments", icon: ClipboardList, href: "/assessments", roles: ["super_admin", "company_admin", "company_user"] },
  { label: "Standard Questions", icon: ClipboardList, href: "/assessment-questions", roles: ["super_admin"] },
  { label: "Actions", icon: Zap, href: "/actions", roles: ["super_admin", "company_admin", "company_user"] },
  { label: "Analytics & Gap Analysis", icon: TrendingUp, href: "/analytics", roles: ["super_admin", "company_admin", "company_user"] },
  { label: "Reports", icon: BarChart3, href: "/reports", roles: ["super_admin", "company_admin"] },
  { label: "Users", icon: Users, href: "/users", roles: ["super_admin", "company_admin"] },
  { label: "Companies", icon: Building2, href: "/companies", roles: ["super_admin"] },
  { label: "Programme", icon: Brain, href: "/programme", roles: ["super_admin"] },
  { label: "Audit Logs", icon: ShieldCheck, href: "/audit-logs", roles: ["super_admin"] },
];

// The role refresh runs in the outer session client. Revoke this membership's
// cache immediately if a read or save detects a freeze before the next refresh.
export function watchMembership(client: QueryClient, onRevoked: () => void, isSuperAdmin: boolean) {
  const check = (error: unknown) => {
    const failure = error as { status?: number; data?: { code?: string } };
    const tenantArchived = !isSuperAdmin && failure?.status === 409 && failure.data?.code === "COMPANY_ARCHIVED";
    if (failure?.status === 401 || failure?.data?.code === "MEMBERSHIP_INACTIVE" || tenantArchived) {
      onRevoked();
      client.clear();
    }
  };
  const queries = client.getQueryCache().subscribe(event => {
    if (event.type === "updated" && event.action.type === "error") check(event.action.error);
  });
  const mutations = client.getMutationCache().subscribe(event => {
    if (event.type === "updated" && event.action.type === "error") check(event.action.error);
  });
  return () => { queries(); mutations(); };
}

export default function AppShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { role, companyName, isSuperAdmin } = useCurrentUser();
  const { theme, setTheme } = useTheme();
  const client = useQueryClient();
  const [revoked, setRevoked] = useState(false);

  useEffect(() => watchMembership(client, () => setRevoked(true), isSuperAdmin), [client, isSuperAdmin]);

  if (!role || revoked) {
    return (
      <div role="alert" className="flex items-center justify-center gap-3 min-h-screen">
        Access unavailable.
        <Button variant="outline" onClick={() => window.location.reload()}>Retry</Button>
        <UserButton />
      </div>
    );
  }

  const visibleNav = navItems.filter(n => n.roles.includes(role));

  const SidebarContent = () => (
    <div className="flex flex-col h-full">
      {/* Brand */}
      <div className="px-5 py-5 border-b border-sidebar-border">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center text-white font-bold text-sm">M</div>
          <div>
            <div className="text-sm font-semibold text-sidebar-foreground leading-tight">MICM</div>
            <div className="text-xs text-sidebar-foreground/60 leading-tight">Elevator UK</div>
          </div>
        </div>
        {companyName && !isSuperAdmin && (
          <div className="mt-3 px-2 py-1.5 rounded-md bg-sidebar-accent text-xs text-sidebar-foreground/80 truncate">
            {companyName}
          </div>
        )}
        {isSuperAdmin && (
          <div className="mt-3 px-2 py-1.5 rounded-md bg-primary/20 text-xs text-primary font-medium">
            Super Admin
          </div>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 space-y-0.5">
        {visibleNav.map((item) => {
          const isActive = item.href === "/" ? location === "/" : location.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all",
                isActive
                  ? "bg-primary text-white shadow-sm"
                  : "text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent"
              )}
            >
              <item.icon className="w-4 h-4 flex-shrink-0" />
              <span>{item.label}</span>
              {isActive && <ChevronRight className="w-3 h-3 ml-auto opacity-60" />}
            </Link>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="px-4 py-4 border-t border-sidebar-border">
        <div className="flex items-center justify-between">
          <UserButton />
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="p-2 rounded-lg text-sidebar-foreground/60 hover:text-sidebar-foreground hover:bg-sidebar-accent transition-colors"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen bg-background overflow-hidden">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex flex-col w-60 bg-sidebar flex-shrink-0">
        <SidebarContent />
      </aside>

      {/* Mobile sidebar overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-60 bg-sidebar flex flex-col">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute top-4 right-4 text-sidebar-foreground/60 hover:text-sidebar-foreground"
            >
              <X className="w-5 h-5" />
            </button>
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile top bar */}
        <header className="lg:hidden flex items-center gap-3 px-4 py-3 bg-card border-b border-border flex-shrink-0">
          <button onClick={() => setMobileOpen(true)} className="text-foreground/70">
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-sm font-semibold">MICM Platform</span>
          <div className="ml-auto">
            <UserButton />
          </div>
        </header>

        <main className="flex-1 overflow-auto p-4 lg:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}

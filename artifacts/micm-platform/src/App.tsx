import { Switch, Route, Router as WouterRouter, useLocation, Redirect } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider, SignIn, SignUp, useAuth, useUser, UserButton } from "@clerk/react";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { RoleContext, useCurrentUser } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { captureInvitation, clearInvitation, readInvitation, returnPath } from "@/lib/invitationFlow";
import { ThemeProvider } from "@/components/ThemeProvider";
import { setBaseUrl, setAuthTokenGetter, useGetMyRole } from "@workspace/api-client-react";

import NotFound from "@/pages/not-found";
import Dashboard from "@/pages/Dashboard";
import CompanyInfoPage from "@/pages/CompanyInfo";
import AssessmentsPage from "@/pages/Assessments";
import AssessmentDetailPage from "@/pages/AssessmentDetail";
import TakeAssessmentPage from "@/pages/TakeAssessment";
import AssessmentQuestionsPage from "@/pages/AssessmentQuestions";
import ActionsPage from "@/pages/Actions";
import UsersPage from "@/pages/Users";
import CompaniesPage from "@/pages/Companies";
import ReportsPage from "@/pages/Reports";
import OnboardingPage from "@/pages/Onboarding";
import AnalyticsPage from "@/pages/Analytics";
import ProgrammePage from "@/pages/Programme";
import AuditLogsPage from "@/pages/AuditLogs";
import AppShell from "@/components/AppShell";
import DemoCredentials from "@/components/DemoCredentials";

const BASE = (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");
// Strip the fragment before mounting Clerk or starting any redirects.
captureInvitation(BASE);

const clerkPubKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string;

// In production, VITE_CLERK_PROXY_URL is set automatically; in dev it's empty (Clerk loads from CDN)
const clerkProxyUrl = (import.meta.env.VITE_CLERK_PROXY_URL as string) || undefined;

// Configure the API client base URL.
// Generated hooks already have /api hardcoded in their paths (from orval baseUrl config),
// so we only pass the sub-path prefix if the app is mounted at a non-root path.
// Passing /api here would double-prefix every request → /api/api/…
setBaseUrl(BASE || null);

const createClient = () => new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error: any) => {
        if (error?.status === 401 || error?.status === 403) return false;
        return failureCount < 2;
      },
      staleTime: 30_000,
    },
  },
});

function stripBase(path: string): string {
  return BASE && path.startsWith(BASE)
    ? path.slice(BASE.length) || "/"
    : path;
}

// Separate clients keep late responses and mutation invalidations attached
// to the session and membership that initiated them.
function CacheBoundary({ children }: { children: ReactNode }) {
  const [client] = useState(createClient);
  useEffect(() => () => client.clear(), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function MembershipRoutes() {
  const { isSignedIn } = useAuth();
  const role = useGetMyRole({
    query: { enabled: !!isSignedIn, staleTime: 0, retry: false, refetchInterval: 30_000 } as any,
    request: { cache: "no-store" },
  });
  const membership = role.isError ? undefined : role.data;
  if (!isSignedIn) return <Redirect to="/sign-in" />;
  if (!membership) {
    if (role.isLoading) return null;
    const missing = (role.error as { status?: number })?.status === 404;
    return (
      <div role="alert" className="flex items-center justify-center gap-3 min-h-screen">
        {missing ? "Open your invitation link to join." : "Account unavailable."}
        <Button variant="outline" onClick={() => role.refetch()}>Retry</Button>
        <UserButton />
      </div>
    );
  }

  return (
    <RoleContext.Provider value={membership}>
      <CacheBoundary key={JSON.stringify([membership?.userId, membership?.role, membership?.companyId])}>
        <ProtectedRoutes />
      </CacheBoundary>
    </RoleContext.Provider>
  );
}

function SessionRoutes() {
  const { getToken, userId, sessionId, isLoaded } = useAuth();
  const [historyVersion, setHistoryVersion] = useState(0);
  useLayoutEffect(() => {
    setAuthTokenGetter(() => getToken());
    return () => setAuthTokenGetter(null);
  }, [getToken]);

  useEffect(() => {
    const reset = () => setHistoryVersion(value => value + 1);
    const restore = (event: PageTransitionEvent) => { if (event.persisted) reset(); };
    window.addEventListener("popstate", reset);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("popstate", reset);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  if (!isLoaded) return null;
  // Sign-in and invitation acceptance must work before a membership exists.
  // Onboarding clears this client on success, including any previous role.
  return (
    <CacheBoundary key={JSON.stringify([userId, sessionId, historyVersion])}>
      <AppRoutes />
      <Toaster />
    </CacheBoundary>
  );
}

type AuthPageProps = { destination?: string; cancel: () => void };

function SignInPage({ destination, cancel }: AuthPageProps) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background gap-0">
      <SignIn routing="path" path={`${BASE}/sign-in`} signUpUrl={`${BASE}/sign-up`} forceRedirectUrl={destination} />
      {destination ? <Button variant="ghost" onClick={cancel}>Cancel invitation setup</Button> : <DemoCredentials />}
    </div>
  );
}

function SignUpPage({ destination, cancel }: AuthPageProps) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background">
      <SignUp routing="path" path={`${BASE}/sign-up`} signInUrl={`${BASE}/sign-in`} forceRedirectUrl={destination} />
      {destination && <Button variant="ghost" onClick={cancel}>Cancel invitation setup</Button>}
    </div>
  );
}

function ProtectedRoutes() {
  const { isSignedIn, isLoaded } = useUser();
  const { isSuperAdmin, isCompanyAdmin } = useCurrentUser();
  const canManage = isSuperAdmin || isCompanyAdmin;

  if (!isLoaded) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!isSignedIn) {
    return <Redirect to="/sign-in" />;
  }

  return (
    <AppShell>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/info" component={CompanyInfoPage} />
        <Route path="/dashboard" component={Dashboard} />
        <Route path="/assessments" component={AssessmentsPage} />
        <Route path="/assessments/:id/take" component={TakeAssessmentPage} />
        <Route path="/assessment-questions" component={AssessmentQuestionsPage} />
        <Route path="/assessments/:id/questions"><Redirect to="/assessment-questions" /></Route>
        <Route path="/assessments/:id" component={AssessmentDetailPage} />
        <Route path="/actions" component={ActionsPage} />
        <Route path="/users">{canManage ? <UsersPage /> : <Redirect to="/" />}</Route>
        <Route path="/companies" component={CompaniesPage} />
        <Route path="/reports">{canManage ? <ReportsPage /> : <Redirect to="/" />}</Route>
        <Route path="/analytics" component={AnalyticsPage} />
        <Route path="/programme" component={ProgrammePage} />
        <Route path="/audit-logs" component={AuditLogsPage} />
        <Route component={NotFound} />
      </Switch>
    </AppShell>
  );
}

function AppRoutes() {
  const [path] = useLocation();
  const { isLoaded, isSignedIn, user } = useUser();
  const [invitation, setInvitation] = useState(readInvitation);
  const owner = useRef<string | undefined>(undefined);
  const cancel = useCallback(() => {
    clearInvitation();
    setInvitation(null);
  }, []);

  useEffect(() => {
    if (!invitation) return;
    const timer = window.setTimeout(cancel, invitation.expiresAt - Date.now());
    return () => window.clearTimeout(timer);
  }, [invitation, cancel]);

  useEffect(() => {
    if (!invitation || !isLoaded) return;
    if ((owner.current && owner.current !== user?.id) ||
        (path !== "/onboarding" && !/^\/sign-(in|up)(\/|$)/.test(path))) {
      cancel();
    } else if (isSignedIn && path === "/onboarding") {
      owner.current = user.id;
      clearInvitation(); // Only retain in memory after the sign-in round trip.
    }
  }, [invitation, path, isLoaded, isSignedIn, user, cancel]);

  const destination = returnPath(BASE, invitation);
  return (
    <Switch>
      <Route path="/sign-in/*?"><SignInPage destination={destination} cancel={cancel} /></Route>
      <Route path="/sign-up/*?"><SignUpPage destination={destination} cancel={cancel} /></Route>
      <Route path="/onboarding">
        {isLoaded && (isSignedIn
          ? <OnboardingPage invitation={invitation} clear={cancel} />
          : <Redirect to="/sign-in" replace />)}
      </Route>
      <Route component={MembershipRoutes} />
    </Switch>
  );
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      signInUrl={`${BASE}/sign-in`}
      signUpUrl={`${BASE}/sign-up`}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <ThemeProvider>
        <TooltipProvider>
          <SessionRoutes />
        </TooltipProvider>
      </ThemeProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={BASE}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}

export default App;

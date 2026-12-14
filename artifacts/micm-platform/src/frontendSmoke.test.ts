import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type SmokeRole = "super_admin" | "company_admin" | "company_user";

const smokeState = vi.hoisted(() => ({
  path: "/",
  assessmentId: "101",
  inactiveRespondent: false,
  outsideRespondent: false,
  readiness: undefined as { assignedUserIds: number[]; hasHiddenRespondents: boolean; hiddenRespondentsReady?: boolean } | undefined,
  currentUser: {
    isLoaded: true,
    isSignedIn: true,
    role: "company_admin" as SmokeRole | undefined,
    companyId: 1,
    companyName: "Acme Precision",
    userId: 2,
    isSuperAdmin: false,
    isCompanyAdmin: true,
    isCompanyUser: false,
    getToken: async () => "frontend-smoke-token",
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useCurrentUser: () => smokeState.currentUser,
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: () => undefined }),
}));

vi.mock("@/lib/queryClient", () => ({
  getApiUrl: (path: string) => `/api${path}`,
}));

vi.mock("@/components/ThemeProvider", () => ({
  useTheme: () => ({ theme: "light", setTheme: () => undefined }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

vi.mock("@clerk/react", () => ({
  useUser: () => ({ user: { id: "test-user" }, isLoaded: true, isSignedIn: true }),
  UserButton: () => React.createElement("span", null, "User menu"),
}));

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) => React.createElement("a", { href, ...props }, children),
  useLocation: () => [smokeState.path, (path: string) => { smokeState.path = path; }],
  useRoute: () => [true, { id: smokeState.assessmentId }],
}));

vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-query")>("@tanstack/react-query");
  return {
    ...actual,
    useQueryClient: () => ({ invalidateQueries: () => undefined }),
  };
});

vi.mock("recharts", () => {
  function Chart({ children }: { children?: React.ReactNode }) {
    return React.createElement("div", { "data-chart": true }, children);
  }
  function ChartPart() {
    return React.createElement("span", { "data-chart-part": true });
  }
  return {
    BarChart: Chart,
    Bar: Chart,
    Cell: ChartPart,
    CartesianGrid: ChartPart,
    Legend: ChartPart,
    Line: Chart,
    LineChart: Chart,
    Pie: Chart,
    PieChart: Chart,
    PolarAngleAxis: ChartPart,
    PolarGrid: ChartPart,
    PolarRadiusAxis: ChartPart,
    Radar: Chart,
    RadarChart: Chart,
    ResponsiveContainer: Chart,
    Tooltip: ChartPart,
    XAxis: ChartPart,
    YAxis: ChartPart,
  };
});

vi.mock("@/components/RadarOverlay", () => ({
  AssessmentMultiSelect: () => React.createElement("div", null, "Assessment selector"),
  CHART_COLORS: ["#6b8ef5", "#f5a97c", "#9cf5a4"],
  CompanyMultiSelect: () => React.createElement("div", null, "Company selector"),
  OverlayRadarAndTable: ({ emptyMessage, radarData }: { emptyMessage?: string; radarData?: { series: { scores: (number | null)[] }[] } }) =>
    React.createElement("div", null, emptyMessage ?? "Radar overlay", " Score: " + (radarData?.series[0]?.scores[0] ?? "none")),
  ScoreBandText: ({ score }: { score: number }) => React.createElement("span", null, score.toFixed(1)),
}));

vi.mock("@/components/ScoreGuide", () => ({
  ScoreGuide: () => React.createElement("div", null, "Score guide"),
}));

vi.mock("@/components/TargetSetter", () => ({
  TargetSetter: () => React.createElement("div", null, "Target setter"),
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children),
  SelectContent: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children),
  SelectItem: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children),
  SelectTrigger: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => React.createElement("button", { type: "button", ...props }, children),
  SelectValue: ({ placeholder }: { placeholder?: string }) => React.createElement("span", null, placeholder ?? ""),
}));

vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children),
  TabsContent: ({ children }: { children?: React.ReactNode }) => React.createElement("section", null, children),
  TabsList: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children),
  TabsTrigger: ({ children }: { children?: React.ReactNode }) => React.createElement("button", { type: "button" }, children),
}));

const companies = [
  {
    id: 1,
    name: "Acme Precision",
    sector: "Manufacturing",
    size: "51-200",
    contactEmail: "admin@acme.test",
    currentStatusDescription: "Scaling output with pressure on cash and delivery.",
    currentChallenges: ["Cash flow pressure", "Production under-utilisation"],
    stakeholderEngagement: [
      {
        stakeholder: "QA board sponsor",
        engagementTopic: "Pilot readiness",
        contact: "Operations lead",
        dateOfContact: "2026-01-02",
      },
      { stakeholder: "", engagementTopic: "", contact: "", dateOfContact: "" },
      { stakeholder: "", engagementTopic: "", contact: "", dateOfContact: "" },
      { stakeholder: "", engagementTopic: "", contact: "", dateOfContact: "" },
      { stakeholder: "", engagementTopic: "", contact: "", dateOfContact: "" },
    ],
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: 2,
    name: "Beta Fabrication",
    sector: "Manufacturing",
    size: "11-50",
    contactEmail: "admin@beta.test",
    currentStatusDescription: "Stabilising workforce capacity and shop-floor flow.",
    currentChallenges: ["Labour and skills shortages", "Production under-utilisation"],
    stakeholderEngagement: [],
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const companyChallenges = vi.hoisted(() => ({
  Labour_and_skills_shortages: "Labour and skills shortages",
  High_employee_turnover: "High employee turnover",
  High_absenteeism: "High absenteeism",
  Quality_issues_or_rework: "Quality issues or rework",
  Supply_chain_disruption: "Supply chain disruption",
  Production_capacity_constraints: "Production capacity constraints",
  Delivery_performance_challenges: "Delivery performance challenges",
  Long_lead_times: "Long lead times",
  "Production_under-utilisation": "Production under-utilisation",
  Cash_flow_pressure: "Cash flow pressure",
  Low_Profitability: "Low Profitability",
  Equipment_reliability_and_downtime: "Equipment reliability and downtime",
  No_capital_to_invest: "No capital to invest",
  Rising_material_costs: "Rising material costs",
  Ageing_Product_Range: "Ageing Product Range",
  Lack_of_process_standardisation: "Lack of process standardisation",
  Limited_management_information_or_data_visibility: "Limited management information or data visibility",
  Low_digital_maturity: "Low digital maturity",
  Energy_costs_and_sustainability_pressure: "Energy costs and sustainability pressure",
  Leadership_bandwidth_constraints: "Leadership bandwidth constraints",
  Growth_planning_and_market_uncertainty: "Growth planning and market uncertainty",
  Poor_forecast_accuracy: "Poor forecast accuracy",
  Inefficient_factory_layout_or_material_flow: "Inefficient factory layout or material flow",
  Low_sales_pipeline_visibility: "Low sales pipeline visibility",
  Customer_concentration_risk: "Customer concentration risk",
  Difficulty_funding_capital_investment: "Difficulty funding capital investment",
  Weak_supplier_performance_management: "Weak supplier performance management",
  Limited_continuous_improvement_capability: "Limited continuous improvement capability",
  "High_work-in-progress_levels": "High work-in-progress levels",
  Recruitment_and_retention: "Recruitment and retention",
} as const));

const assessments = [
  {
    id: 101,
    companyId: 1,
    name: "Active shop-floor assessment",
    description: "Review cycle",
    status: "active",
    startDate: null,
    endDate: null,
    assignedUserIds: [3],
    completedUserIds: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
  {
    id: 102,
    companyId: 1,
    name: "Completed baseline",
    description: "Completed cycle",
    status: "completed",
    startDate: null,
    endDate: null,
    assignedUserIds: [3],
    completedUserIds: [3],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-03T00:00:00.000Z",
  },
];

const domains = [
  {
    id: 1,
    name: "Strategy",
    description: "Strategy domain",
    orderIndex: 1,
    categories: [
      {
        id: 1,
        domainId: 1,
        name: "Leadership",
        description: "Leadership category",
        orderIndex: 1,
        criteria: [
          {
            id: 1,
            categoryId: 1,
            name: "Daily management",
            description: "Daily management criterion",
            baselineDescription: "No standard routine",
            excellenceDescription: "Consistent routine",
            orderIndex: 1,
          },
        ],
      },
    ],
  },
];

const criterionNotes = [
  {
    id: 1,
    companyId: 1,
    assessmentId: 101,
    criterionId: 1,
    authorUserId: 2,
    authorName: "Admin A",
    note: "Evidence note from shop-floor review",
    createdAt: "2026-01-04T00:00:00.000Z",
    updatedAt: "2026-01-04T00:00:00.000Z",
  },
];

const companyReport = {
  latestAssessmentId: 102 as number | null,
  latestCompletedAt: "2026-01-03T00:00:00.000Z" as string | null,
  completionDateNeedsReview: false,
  company: companies[0],
  assessmentCycles: assessments,
  latestResults: {
    assessmentId: 102,
    assessmentName: "Completed baseline",
    userScores: [
      {
        userId: 3,
        userName: "User A",
        domainScores: [{ domainId: 1, domainName: "Strategy", score: 3, band: "Developing" }],
        overallScore: 3,
        completedAt: "2026-01-03T00:00:00.000Z",
      },
    ],
    aggregateScores: [{ domainId: 1, domainName: "Strategy", score: 3, band: "Developing" }],
    criterionNotes,
  },
  progressData: {
    cycles: [
      {
        assessmentId: 102,
        assessmentName: "Completed baseline",
        completedAt: "2026-01-03T00:00:00.000Z",
        domainScores: [{ domainId: 1, domainName: "Strategy", score: 3, band: "Developing" }],
        overallScore: 3,
      },
    ],
  },
  actions: [
    {
      id: 1,
      companyId: 1,
      assessmentId: 101,
      domainId: 1,
      title: "Improve daily review cadence",
      description: "Action",
      status: "in_progress",
      priority: "high",
      assignedUserId: 3,
      dueDate: "2026-06-01T00:00:00.000Z",
      completedDate: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  criterionNotes,
};

const radarData = {
  domains: ["Strategy"],
  series: [{ label: "Completed baseline", scores: [3], color: "#6b8ef5" }],
};

const programmeData = {
  kpis: {
    participatingCompanies: 2,
    companiesWithCompletedAssessments: 2,
    averageMaturity: 2.4,
    actionCompletionRate: 40,
    assessmentCompletionRate: 80,
    weakestDomain: "Strategy",
    strongestDomain: "Operations",
  },
  heatmap: [
    {
      companyId: 1,
      companyName: "Acme Precision",
      sector: "Manufacturing",
      size: "51-200",
      latestCompletedAt: "2026-01-03T00:00:00.000Z",
      overallScore: 3,
      domainScores: [{ domainId: 1, domainName: "Strategy", score: 3, band: "Developing" }],
    },
  ],
  domainBenchmarks: [{ domainId: 1, domainName: "Strategy", averageScore: 3, minScore: 3, maxScore: 3, companiesScored: 1 }],
  riskCompanies: [{ companyId: 2, companyName: "Beta Fabrication", riskType: "low_action_completion", detail: "10% of actions completed" }],
  domains: ["Strategy"],
};

const auditLogs = [
  {
    id: 1,
    actorUserId: 1,
    actorClerkUserId: "clerk-super",
    actorRole: "super_admin",
    companyId: 1,
    eventType: "report.exported",
    targetType: "company_report",
    targetId: "1",
    metadata: { format: "pdf", template: "board_ready" },
    createdAt: "2026-01-04T00:00:00.000Z",
  },
];

vi.mock("@workspace/api-client-react", () => {
  const result = (data: unknown, extra: Record<string, unknown> = {}) => ({
    data,
    error: null,
    isLoading: false,
    isPending: false,
    mutateAsync: async () => undefined,
    ...extra,
  });

  return {
    CompanyChallenge: companyChallenges,
    GetCompanyReportExportFormat: { csv: "csv", pdf: "pdf", xlsx: "xlsx" },
    GetCompanyReportExportTemplate: {
      board_ready: "board_ready",
      operational_detail: "operational_detail",
      executive_summary: "executive_summary",
    },
    useAssignAssessment: () => result(undefined),
    useCreateAssessmentRevision: () => result(undefined),
    useCreateCompany: () => result(undefined),
    useCreateCriterionNote: () => result(undefined),
    useGetAssessment: (id: number) => {
      if (smokeState.readiness) return result({ ...assessments[0], ...smokeState.readiness });
      if (smokeState.outsideRespondent) return result({ ...assessments[0], assignedUserIds: [1, 3] });
      return result(assessments.find(a => a.id === id));
    },
    useGetAssessmentQuestions: () => result({ assessmentId: 101, companyId: 1, version: 1, signature: "fixture", customised: false, canEdit: false, includedCount: 1, questions: domains.flatMap(d => d.categories.flatMap(c => c.criteria.map(q => ({ ...q, assessmentId: 101, sourceCriterionId: q.id, domainId: d.id, domainName: d.name, domainOrder: d.orderIndex, categoryName: c.name, categoryOrder: c.orderIndex, isIncluded: true })))) }),
    useGetStandardAssessmentQuestions: () => result({ version: "a".repeat(64), includedCount: 1, questions: domains.flatMap(d => d.categories.flatMap(c => c.criteria.map(q => ({ ...q, categoryId: c.id, isIncluded: true })))) }),
    useSaveStandardAssessmentQuestions: () => result(undefined),
    useGetAssessmentResults: () => result(companyReport.latestResults),
    useGetCompanyDashboard: () => result({
      latestAssessmentId: companyReport.latestAssessmentId,
      latestCompletedAt: companyReport.latestCompletedAt,
      domainSummaries: [{ domainId: 1, domainName: "Strategy", averageScore: 3 }],
      completionDateNeedsReview: companyReport.completionDateNeedsReview,
      companyId: 1,
      totalUsers: 3,
      totalAssessments: 2,
      completedAssessments: 1,
      activeActions: 1,
    }),
    useGetCompany: () => result(companies[0]),
    useGetCompanyReport: vi.fn(() => result(companyReport)),
    useGetActionsSummary: () => result({ companyId: 1, total: 8, notStarted: 0, inProgress: 1, onHold: 7, completed: 0 }),
    useListUsers: vi.fn(() => result([{ id: 2, email: "admin@acme.test", role: "company_admin", isActive: true }])),
    useListActions: vi.fn(() => result(companyReport.actions)),
    useCreateAction: () => result(undefined),
    useUpdateAction: () => result(undefined),
    useDeleteAction: () => result(undefined),
    useCreateAssessment: () => result(undefined),
    useGetCrossCompanyRadar: () => result(radarData),
    useGetProgrammeIntelligence: () => result(programmeData),
    useGetProgressOverTime: () => result(companyReport.progressData),
    useGetRadarData: () => result(radarData),
    useGetSuperAdminReport: () => result({
      totalCompanies: 2,
      totalAssessments: 4,
      completedAssessments: 2,
      activeActions: 3,
      companySummaries: [
        {
          companyId: 1,
          companyName: "Acme Precision",
          latestOverallScore: 3,
          completedAssessments: 1,
          activeActions: 1,
          currentStatusDescription: "Scaling output with pressure on cash and delivery.",
          currentChallenges: ["Cash flow pressure", "Production under-utilisation"],
          stakeholderEngagement: companies[0].stakeholderEngagement,
          challengeCount: 2,
          domainScores: [{ domainId: 1, domainName: "Strategy", score: 3, band: "Developing" }],
        },
      ],
      companyInfo: [
        {
          companyId: 1,
          companyName: "Acme Precision",
          currentStatusDescription: "Scaling output with pressure on cash and delivery.",
          currentChallenges: ["Cash flow pressure", "Production under-utilisation"],
          stakeholderEngagement: companies[0].stakeholderEngagement,
          challengeCount: 2,
        },
      ],
      mostCommonChallenges: [{ challenge: "Production under-utilisation", companyCount: 2 }],
      companiesByChallenge: [
        {
          challenge: "Production under-utilisation",
          companies: [
            {
              companyId: 1,
              companyName: "Acme Precision",
              currentStatusDescription: "Scaling output with pressure on cash and delivery.",
              currentChallenges: ["Cash flow pressure", "Production under-utilisation"],
              stakeholderEngagement: companies[0].stakeholderEngagement,
              challengeCount: 2,
            },
          ],
        },
      ],
    }),
    useListAuditLogs: () => result(auditLogs),
    useListAssessments: () => result(assessments),
    useListCompanies: () => result(companies),
    useListInvitations: () => result([]),
    useCreateInvitation: () => result(undefined),
    useCancelInvitation: () => result(undefined),
    useUpdateUser: () => result(undefined),
    useListCompanyUsers: vi.fn(() => result([
      { id: 2, firstName: "Admin", lastName: "A", email: "admin@acme.test", role: "company_admin" },
      { id: 3, firstName: "User", lastName: "A", email: "user@acme.test", role: "company_user", isActive: !smokeState.inactiveRespondent },
    ])),
    useListCriterionNotes: () => result(criterionNotes),
    useListDomains: () => result(domains),
    useListScores: () => result([{ id: 1, assessmentId: 101, userId: 3, criterionId: 1, score: 3, notes: "", createdAt: "", updatedAt: "" }]),
    useListTargets: () => result([
      { id: 1, companyId: 1, domainId: 1, domainName: "Strategy", targetScore: 4, targetDate: "2026-12-31", notes: "Stretch target" },
    ]),
    useUpdateAssessment: () => result(undefined),
    useUpdateCompany: () => result(undefined),
  };
});

import AppShell, { watchMembership } from "./components/AppShell";
import { QueryClient } from "@tanstack/react-query";
import { useListUsers, useListCompanyUsers, useListActions, useGetCompanyReport } from "@workspace/api-client-react";
import ActionsPage from "./pages/Actions";
import AssessmentsPage from "./pages/Assessments";
import AnalyticsPage from "./pages/Analytics";
import AssessmentDetailPage, { getAssignableAssessmentUsers } from "./pages/AssessmentDetail";
import AssessmentQuestionsPage from "./pages/AssessmentQuestions";
import AuditLogsPage from "./pages/AuditLogs";
import CompanyInfoPage from "./pages/CompanyInfo";
import CompaniesPage, { companyArchiveConfirmationMatches } from "./pages/Companies";
import Dashboard from "./pages/Dashboard";
import ProgrammePage from "./pages/Programme";
import ReportsPage from "./pages/Reports";
import UsersPage from "./pages/Users";

function setRole(role: SmokeRole, userId = role === "company_user" ? 3 : 2) {
  smokeState.currentUser = {
    isLoaded: true,
    isSignedIn: true,
    role,
    companyId: role === "super_admin" ? null : 1,
    companyName: role === "super_admin" ? null : "Acme Precision",
    userId,
    isSuperAdmin: role === "super_admin",
    isCompanyAdmin: role === "company_admin",
    isCompanyUser: role === "company_user",
    getToken: async () => "frontend-smoke-token",
  };
}

function render(element: React.ReactElement) {
  return renderToStaticMarkup(element);
}

describe("frontend smoke coverage", () => {
  beforeEach(() => {
    smokeState.path = "/";
    smokeState.assessmentId = "101";
    smokeState.inactiveRespondent = false;
    smokeState.outsideRespondent = false;
    smokeState.readiness = undefined;
    setRole("company_admin");
  });

  it("separates new invitations from account recovery and hides self-archive", () => {
    const users = render(React.createElement(UsersPage));
    expect(users).toContain("admin@acme.test");
    expect(users).toContain("Invite new user");
    expect(users).toContain("Recover existing account");
    expect(users).not.toContain(">Archive<");
  });

  it("shows role-appropriate navigation for Super Admin, Company Admin, and Company User", () => {
    setRole("super_admin", 1);
    const superAdminShell = render(React.createElement(AppShell, null, React.createElement("main", null, "Content")));
    expect(superAdminShell).toContain("Dashboard");
    expect(superAdminShell).toContain("Info");
    expect(superAdminShell.indexOf(">Info<")).toBeLessThan(superAdminShell.indexOf(">Dashboard<"));
    expect(superAdminShell).toContain("Reports");
    expect(superAdminShell).toContain("Companies");
    expect(superAdminShell).toContain("Programme");
    expect(superAdminShell).toContain("Audit Logs");
    expect(superAdminShell).toContain("Standard Questions");

    setRole("company_admin", 2);
    const companyAdminShell = render(React.createElement(AppShell, null, React.createElement("main", null, "Content")));
    expect(companyAdminShell).toContain("Info");
    expect(companyAdminShell).toContain("Reports");
    expect(companyAdminShell).toContain("Users");
    expect(companyAdminShell).not.toContain("Companies");
    expect(companyAdminShell).not.toContain("Programme");
    expect(companyAdminShell).not.toContain("Audit Logs");
    expect(companyAdminShell).not.toContain("Standard Questions");

    setRole("company_user", 3);
    const companyUserShell = render(React.createElement(AppShell, null, React.createElement("main", null, "Content")));
    expect(companyUserShell).toContain("Info");
    expect(companyUserShell).toContain("Assessments");
    expect(companyUserShell).toContain("Analytics");
    expect(companyUserShell).not.toContain("Reports");
    expect(companyUserShell).not.toContain("Users");
    expect(companyUserShell).not.toContain("Programme");
    expect(companyUserShell).not.toContain("Audit Logs");
    expect(companyUserShell).not.toContain("Standard Questions");
  });

  it("shows a global standard question editor without an assessment or company picker only to Super Admins", () => {
    setRole("super_admin", 1);
    const editor = render(React.createElement(AssessmentQuestionsPage));
    expect(editor).toContain("Standard Assessment Questions");
    expect(editor).toContain("new assessments across all companies");
    expect(editor).toContain("Existing assessments, answers and reports stay unchanged.");
    expect(editor).toContain("Question text");
    expect(editor).toContain("Supporting description");
    expect(editor).toContain("Baseline guidance");
    expect(editor).toContain("Excellence guidance");
    expect(editor).toContain("Add question");
    expect(editor).toContain("Show removed");
    expect(editor).toContain("Save standard questions");
    expect(editor).not.toMatch(/Company selector|Assessment selector|Create revised assessment|Acme Precision/);
    for (const role of ["company_admin", "company_user"] as const) {
      setRole(role);
      const denied = render(React.createElement(AssessmentQuestionsPage));
      expect(denied).toContain("Super Admin access is required");
      expect(denied).not.toContain("Save standard questions");
      expect(denied).not.toContain("Question text");
    }
  });

  it("smoke-renders company info with all controlled challenges and read-only Company User access", () => {
    setRole("company_admin", 2);
    const adminInfo = render(React.createElement(CompanyInfoPage));
    expect(adminInfo).toContain("Current Status Description");
    expect(adminInfo).toContain("Stakeholder Engagement");
    expect(adminInfo).toContain("Engagement Topic");
    expect(adminInfo).toContain("Date of Contact");
    expect(adminInfo).toContain("Current Challenges");
    expect(adminInfo).toContain("Save Info");
    for (const challenge of Object.values(companyChallenges).filter((challenge) => challenge !== "Recruitment and retention")) {
      expect(adminInfo).toContain(challenge);
    }
    expect(adminInfo).toContain("Production under-utilisation");

    setRole("company_user", 3);
    const userInfo = render(React.createElement(CompanyInfoPage));
    expect(userInfo).toContain("Read-only");
    expect(userInfo).toContain("Company Users can view company info but cannot edit it.");
    expect(userInfo).not.toContain("Save Info");
  });

  it("smoke-renders dashboard views for company users and Super Admins", () => {
    setRole("company_user", 3);
    const companyDashboard = render(React.createElement(Dashboard));
    expect(companyDashboard).toContain("Your manufacturing maturity overview");
    expect(companyDashboard).not.toContain("Team Members");
    expect(companyDashboard).not.toContain("View Reports");
    expect(companyDashboard).toContain("Assigned Assessments");
    expect(companyDashboard).toContain("View Assessments");

    setRole("company_admin");
    const adminDashboard = render(React.createElement(Dashboard));
    expect(adminDashboard).toContain("Team Members");
    expect(adminDashboard).toContain("View Reports");

    setRole("super_admin", 1);
    const superAdminDashboard = render(React.createElement(Dashboard));
    expect(superAdminDashboard).toContain("Super Admin Dashboard");
    expect(superAdminDashboard).toContain("Company Performance");
    expect(superAdminDashboard).toContain("Acme Precision");
  });

  it("smoke-renders reports and keeps export controls role-scoped", () => {
    setRole("company_admin", 2);
    const adminReports = render(React.createElement(ReportsPage));
    expect(adminReports).toContain("Reports");
    expect(adminReports).toContain("Export Report");
    expect(adminReports).toContain("Board-ready report");
    expect(adminReports).toContain("CSV");
    expect(adminReports).toContain("PDF");
    expect(adminReports).toContain("Excel");
    expect(adminReports).toContain("Company info");
    expect(adminReports).toContain("Production under-utilisation");
    expect(adminReports).toContain("Evidence Notes");
    expect(adminReports).toMatch(/>7<\/p><p[^>]*>On Hold</);

    setRole("company_user", 3);
    const userReports = render(React.createElement(ReportsPage));
    expect(userReports).toContain("Reports");
    expect(userReports).not.toContain("Export Report");
    expect(userReports).not.toContain("Download");
  });

  it("does not reuse a provisional radar cached under the same assessment ID", () => {
    setRole("company_admin", 2);
    const original = radarData.series[0].scores;
    try {
      radarData.series[0].scores = [4];
      for (const page of [Dashboard, ReportsPage, AnalyticsPage]) {
        expect(render(React.createElement(page))).toContain("Score: 3");
      }
    } finally {
      radarData.series[0].scores = original;
    }
  });

  it("flags uncertain completions instead of displaying historical scores as latest", () => {
    setRole("company_admin", 2);
    const before = { ...companyReport };
    try {
      Object.assign(companyReport, { completionDateNeedsReview: true, latestAssessmentId: null, latestCompletedAt: null, latestResults: undefined });
      for (const page of [Dashboard, ReportsPage, AnalyticsPage]) {
        const markup = render(React.createElement(page));
        expect(markup).toContain("Completion date needs review");
        expect(markup).not.toContain("Latest Maturity Profile");
      }
    } finally {
      Object.assign(companyReport, before);
    }
  });

  it("smoke-renders analytics and Super Admin programme entry points", () => {
    setRole("company_admin", 2);
    const adminAnalytics = render(React.createElement(AnalyticsPage));
    expect(adminAnalytics).toContain("Analytics");
    expect(adminAnalytics).toContain("Current vs Target Scores");
    expect(adminAnalytics).toContain("Gap to Target");
    expect(adminAnalytics).toContain("Target setter");

    setRole("super_admin", 1);
    const superAdminAnalytics = render(React.createElement(AnalyticsPage));
    expect(superAdminAnalytics).toContain("Programme Intelligence Dashboard");
    expect(superAdminAnalytics).toContain("Open Programme Intelligence");
  });

  it("keeps Programme Intelligence UI restricted to Super Admins", () => {
    setRole("super_admin", 1);
    const superAdminProgramme = render(React.createElement(ProgrammePage));
    expect(superAdminProgramme).toContain("Programme Intelligence");
    expect(superAdminProgramme).toContain("Programme Filters");
    expect(superAdminProgramme).toContain("Maturity Heatmap");
    expect(superAdminProgramme).toContain("Systemic Programme Risks");

    setRole("company_admin", 2);
    const companyAdminProgramme = render(React.createElement(ProgrammePage));
    expect(companyAdminProgramme).toContain("Access Restricted");
    expect(companyAdminProgramme).not.toContain("Programme Filters");

    setRole("company_user", 3);
    const companyUserProgramme = render(React.createElement(ProgrammePage));
    expect(companyUserProgramme).toContain("Access Restricted");
    expect(companyUserProgramme).not.toContain("Maturity Heatmap");
  });

  it("smoke-renders audit logs for Super Admins only", () => {
    setRole("super_admin", 1);
    const superAdminAuditLogs = render(React.createElement(AuditLogsPage));
    expect(superAdminAuditLogs).toContain("Audit Logs");
    expect(superAdminAuditLogs).toContain("report.exported");
    expect(superAdminAuditLogs).toContain("company_report");

    setRole("company_admin", 2);
    const companyAdminAuditLogs = render(React.createElement(AuditLogsPage));
    expect(companyAdminAuditLogs).toContain("Access Restricted");
    expect(companyAdminAuditLogs).not.toContain("report.exported");
  });

  it("smoke-renders assessment review and evidence notes for permitted users only", () => {
    setRole("company_user", 3);
    const assignedUserAssessment = render(React.createElement(AssessmentDetailPage));
    expect(assignedUserAssessment).toContain("Active shop-floor assessment");
    expect(assignedUserAssessment).toContain("Evidence notes");
    expect(assignedUserAssessment).toContain("Evidence note from shop-floor review");
    expect(assignedUserAssessment).toContain("Strategy / Leadership / Daily management");
    expect(assignedUserAssessment).toContain("Add note");

    setRole("company_user", 99);
    const unassignedUserAssessment = render(React.createElement(AssessmentDetailPage));
    expect(unassignedUserAssessment).not.toContain("Active shop-floor assessment");
    expect(unassignedUserAssessment).toContain("Assessment unavailable");
    expect(unassignedUserAssessment).not.toContain("Evidence notes");
    expect(unassignedUserAssessment).not.toContain("Add note");
  });

  it.each(["read", "save"])("clears tenant data on a revoked %s but not a normal permission denial", async operation => {
    const client = new QueryClient();
    const revoked = vi.fn();
    const stop = watchMembership(client, revoked, false);
    const key = ["tenant"];
    client.setQueryData(key, "Cached data");
    const fail = async (code: string) => {
      const request = async () => { throw { status: 403, data: { code } }; };
      const result = operation === "read"
        ? client.fetchQuery({ queryKey: key, queryFn: request, retry: false })
        : client.getMutationCache().build(client, { mutationFn: request }).execute(undefined);
      await expect(result).rejects.toMatchObject({ status: 403 });
    };
    try {
      await fail("FORBIDDEN");
      expect(client.getQueryData(key)).toBe("Cached data");
      await fail("MEMBERSHIP_INACTIVE");
      expect(revoked).toHaveBeenCalledTimes(1);
      expect(client.getQueryData(key)).toBeUndefined();
      expect(client.getMutationCache().getAll()).toHaveLength(0);
    } finally {
      stop();
      client.clear();
    }
  });

  it.each([false, true])("handles queued archive saves without revoking global history (super admin: %s)", async isSuperAdmin => {
    const client = new QueryClient();
    const revoked = vi.fn();
    const stop = watchMembership(client, revoked, isSuperAdmin);
    const key = ["assessment", 102];
    client.setQueryData(key, "Saved assessment");
    const conflict = async (code: string) => {
      const mutation = client.getMutationCache().build(client, {
        mutationFn: async () => { throw { status: 409, data: { code } }; },
      });
      await expect(mutation.execute(undefined)).rejects.toMatchObject({ status: 409 });
    };
    try {
      await conflict("QUESTION_VERSION_CONFLICT");
      expect(revoked).not.toHaveBeenCalled();
      expect(client.getQueryData(key)).toBe("Saved assessment");
      await conflict("COMPANY_ARCHIVED");
      expect(revoked).toHaveBeenCalledTimes(isSuperAdmin ? 0 : 1);
      expect(client.getQueryData(key)).toBe(isSuperAdmin ? "Saved assessment" : undefined);
      if (!isSuperAdmin) expect(client.getMutationCache().getAll()).toHaveLength(0);
    } finally {
      stop();
      client.clear();
    }
  });

  it("hides cached tenant content on a failed membership refresh even with a previous company", () => {
    setRole("company_user");
    const previous = smokeState.currentUser.role;
    smokeState.currentUser.role = undefined;
    try {
      const html = render(React.createElement(AppShell, null, "Cached assessment"));
      expect(html).not.toMatch(/Cached assessment|Acme Precision|Dashboard/);
      expect(html).toContain("Access unavailable");
    } finally {
      smokeState.currentUser.role = previous;
    }
  });

  it("shows only assigned work and a status control without requesting directories or reports", () => {
    setRole("company_user");
    const actions = render(React.createElement(ActionsPage));
    expect(actions).toContain("Update status for Improve daily review cadence");
    expect(actions).not.toContain("Filter assignee");
    expect(actions).not.toContain("New Action");
    expect(useListUsers).toHaveBeenLastCalledWith(expect.anything(), { query: { enabled: false } });
    const detail = render(React.createElement(AssessmentDetailPage));
    expect(detail).not.toContain("Participants");
    expect(useListCompanyUsers).toHaveBeenLastCalledWith(1, { query: { enabled: false } });
    vi.mocked(useGetCompanyReport).mockClear();
    render(React.createElement(AnalyticsPage));
    expect(useGetCompanyReport).not.toHaveBeenCalled();
    expect(useListActions).toHaveBeenLastCalledWith({ companyId: 1 }, { query: { enabled: true } });

    setRole("company_user", 99);
    expect(render(React.createElement(ActionsPage))).toContain("No actions assigned to you");
    expect(render(React.createElement(AssessmentsPage))).toContain("No assessments assigned to you");
  });

  it("guards company archive actions with company-specific confirmation", () => {
    setRole("super_admin", 1);
    const companiesPage = render(React.createElement(CompaniesPage));

    expect(companiesPage).toContain("aria-label=\"Archive company Acme Precision\"");
    expect(companyArchiveConfirmationMatches("Acme Precision", "Acme Precision")).toBe(true);
    expect(companyArchiveConfirmationMatches("Acme Precision", "Beta Fabrication")).toBe(false);
    expect(companyArchiveConfirmationMatches("Acme Precision", " Acme Precision ")).toBe(true);
  });

  it("allows completion when only anonymous respondents are assigned and ready", () => {
    smokeState.readiness = { assignedUserIds: [], hasHiddenRespondents: true, hiddenRespondentsReady: true };
    const page = render(React.createElement(AssessmentDetailPage));
    expect(page).toContain("Mark Completed");
    expect(page).not.toMatch(/disabled=""[^>]*>Mark Completed|No assigned users|No users assigned yet|Incomplete sections/);
  });

  it("blocks completion with anonymous guidance when hidden answers are missing", () => {
    smokeState.readiness = { assignedUserIds: [], hasHiddenRespondents: true, hiddenRespondentsReady: false };
    const page = render(React.createElement(AssessmentDetailPage));
    expect(page).toMatch(/disabled=""[^>]*>Mark Completed/);
    expect(page).toContain("Ask a Super Admin");
    expect(page).not.toMatch(/No assigned users|No users assigned yet/);
  });

  it("still requires a respondent and all visible answers", () => {
    smokeState.readiness = { assignedUserIds: [], hasHiddenRespondents: false };
    const empty = render(React.createElement(AssessmentDetailPage));
    expect(empty).toContain("No assigned users");
    expect(empty).toMatch(/disabled=""[^>]*>Mark Completed/);
    smokeState.readiness = { assignedUserIds: [3], hasHiddenRespondents: true, hiddenRespondentsReady: true };
    expect(render(React.createElement(AssessmentDetailPage))).toMatch(/disabled=""[^>]*>Mark Completed/);
  });

  it("blocks incomplete inactive respondents and reserves revisions for Super Admins", () => {
    smokeState.inactiveRespondent = true;
    const admin = render(React.createElement(AssessmentDetailPage));
    expect(admin).toContain("User A");
    expect(admin).toContain("Ask a Super Admin");
    expect(admin).toMatch(/disabled=""[^>]*>Mark Completed/);
    expect(admin).not.toContain("Create revised draft");
    setRole("super_admin", 1);
    expect(render(React.createElement(AssessmentDetailPage))).toContain("Create revised draft");
  });

  it("offers revision guidance for missing outside respondents without assuming inactivity", () => {
    smokeState.outsideRespondent = true;
    const admin = render(React.createElement(AssessmentDetailPage));
    expect(admin).toContain("outside the company");
    expect(admin).toContain("Ask a Super Admin");
    expect(admin).not.toContain("inactive participants");
    setRole("super_admin", 1);
    expect(render(React.createElement(AssessmentDetailPage))).not.toContain("Create revised draft");
  });

  it("links a completed assessment to its company's gap analysis without assignment controls", () => {
    smokeState.assessmentId = "102";
    setRole("super_admin", 1);
    const completed = render(React.createElement(AssessmentDetailPage));
    expect(completed).toContain('href="/analytics?companyId=1"');
    expect(completed).toContain("View Gap Analysis");
    expect(completed).not.toContain("Assign Users");
  });

  it("limits assessment assignment options to active company users", () => {
    const assignableUsers = getAssignableAssessmentUsers([
      { id: 2, email: "admin@acme.test", isActive: true },
      { id: 3, email: "inactive@acme.test", isActive: false },
      { id: 4, email: "legacy-active-without-flag@acme.test" },
      { id: 5, role: "super_admin", isActive: true },
      { id: 6, role: "company_user", isActive: true },
    ], new Set([6]));

    expect(assignableUsers.map((user) => user.id)).toEqual([2, 4]);
  });
});

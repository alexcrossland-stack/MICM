const staging = "https://staging.micm-mm.com";
export const macOrigin = "http://127.0.0.1:43170";

export function mayForward(url: string, method: string, target = staging) {
  const { origin, pathname, username, password } = new URL(url);
  return (target === staging || target === macOrigin) && origin === target && !username && !password && (
    method === "GET" || method === "HEAD" || pathname.startsWith("/api/__clerk/")
  );
}

export function stagingTarget(env: Record<string, string | undefined>) {
  const origin = env.MICM_PILOT_ORIGIN;
  const namespace = env.MICM_PILOT_NAMESPACE;
  if (
    env.NODE_ENV === "production" ||
    env.MICM_PILOT_RUN !== "true" ||
    !(origin === staging || (origin === macOrigin && env.MICM_MAC_STAGING === "true")) ||
    !namespace ||
    !/^q1-disposable-[a-f0-9]{8}$/.test(namespace)
  ) {
    throw new Error("Refusing pilot run: explicit staging origin, opt-in and disposable namespace required.");
  }
  return { origin, namespace };
}

export function assertFixtures(namespace: string, tenants: string[], questions: string[]) {
  if (
    tenants.length !== 2 ||
    !tenants.includes(namespace + "-a") ||
    !tenants.includes(namespace + "-b") ||
    questions.length !== 2 ||
    questions[0] !== namespace + "-one" ||
    questions[1] !== namespace + "-two"
  ) {
    throw new Error("Refusing run outside a dedicated Q1 fixture.");
  }
}

// Playwright invokes globalSetup before launching browsers, but not during --list.
export default function checkEnvironment() {
  stagingTarget(process.env);
}

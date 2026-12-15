import { expect, type Browser, type Page } from "@playwright/test";
import { mayForward, stagingTarget } from "./staging";

declare global {
  interface Window {
    Clerk: {
      publishableKey: string;
      user: { id: string } | null;
      session: { getToken(): Promise<string | null> } | null;
    };
  }
}

export async function signIn(browser: Browser, account: string) {
  const { origin } = stagingTarget(process.env);
  const context = await browser.newContext({
    baseURL: origin,
    serviceWorkers: "block",
    viewport: { width: 1280, height: 900 },
  });
  try {
    // Staging must proxy Clerk. Never follow a redirect to another deployment.
    await context.route("**/*", async (route) => {
      const request = route.request();
      if (!mayForward(request.url(), request.method(), origin)) return route.abort();
      const response = await route.fetch({ maxRedirects: 0 });
      const location = response.headers().location;
      if (location && !mayForward(new URL(location, request.url()).href, request.method(), origin)) return route.abort();
      await route.fulfill({ response });
    });
    const page = await context.newPage();
    await page.goto("/assessments");
    await expect(page).toHaveURL(/\/sign-in/);
    await page.waitForFunction(() => window.Clerk?.publishableKey, null, { timeout: 30_000 });
    expect(await page.evaluate(() => window.Clerk.publishableKey.startsWith("pk_test_"))).toBe(true);
    process.stdout.write("Complete staging Clerk sign-in for " + account + "\n");
    await page.waitForFunction(() => window.Clerk?.session, null, { timeout: 120_000 });
    if (account === "inactive") {
      await expect(page.getByRole("alert")).toContainText("Account unavailable.");
      await expect(page.locator("main")).toHaveCount(0);
    } else {
      await expect(page.locator("main")).toBeVisible();
    }
    return page;
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function signOut(page: Page) {
  await page.bringToFront();
  await page.locator(".cl-userButtonTrigger:visible").click();
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.goBack();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.locator("main")).toHaveCount(0);
}

// Use the live Clerk session inside the browser. No bearer value crosses into the runner.
export async function api<T = unknown>(
  page: Page,
  path: string,
  expected = [200],
): Promise<T> {
  const { origin } = stagingTarget(process.env);
  const result = await page.evaluate(async ({ path, origin }) => {
    if (location.origin !== origin) throw new Error("Wrong origin");
    const token = await window.Clerk.session?.getToken();
    if (!token) throw new Error("Missing staging session");
    const response = await fetch("/api/" + path, {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
    });
    return {
      status: response.status,
      data: response.ok && response.headers.get("content-type")?.includes("application/json")
        ? await response.json() : null,
    };
  }, { path, origin });
  expect(expected, "GET " + path + " returned " + result.status).toContain(result.status);
  return result.data;
}

export async function denied(page: Page, path: string) {
  await api(page, path, [403, 404]);
}

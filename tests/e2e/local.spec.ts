import { expect, test, type Page } from "@playwright/test";
import { retainedAssignments, simulate } from "./simulate";
import { checkDownloads } from "./downloads";

test("offline: real CSV, PDF and Excel renderer through browser downloads", async ({ page }) => {
  await simulate(page);
  await page.goto("https://pilot.invalid/reports?companyId=1");
  await checkDownloads(page, "synthetic", "cycle-1234abcd", "evidence-1234abcd", "unrelated-company");
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("offline: an existing global scorer survives either assignment payload", () => {
  expect(retainedAssignments([1], [2])).toEqual([1, 2]);
  expect(retainedAssignments([1], [1, 2])).toEqual([1, 2]);
});

test("offline: create, activate, partially score zero, assign, record evidence and complete", async ({ page, browser }) => {
  const respondent = await browser.newPage({ serviceWorkers: "block" });
  const fixture = await simulate(page, respondent);
  await page.goto("https://pilot.invalid/assessments?companyId=1");
  await button(page, "New Assessment").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Create")).toBeDisabled();
  const input = page.getByPlaceholder("e.g. Q1 2026 Maturity Review");
  await expect(input).toBeFocused();
  await page.keyboard.type("Synthetic cycle");
  await button(page, "Create").press("Enter");
  await expect(page.getByRole("heading", { name: "Synthetic cycle" })).toBeVisible();
  expect(fixture.created).toMatchObject({ companyId: 1, name: "Synthetic cycle" });

  await page.goto("https://pilot.invalid/assessments/7");
  await button(page, "Activate").click();
  await button(page, "Take Assessment").click();
  await button(page, "0").first().click();
  await button(page, "Save progress").click();
  await expect(page.getByText("1 of 2 criteria scored")).toBeVisible();
  expect(fixture.scores).toEqual([{ assessmentQuestionId: 11, score: 0 }]);
  await page.reload();
  await expect(page.getByText("1 of 2 criteria scored")).toBeVisible();
  await button(page, "Back").click();
  await expect(button(page, "Mark Completed")).toBeDisabled();
  await expect(page.getByText("Incomplete sections", { exact: true })).toBeVisible();
  await button(page, "Assign Users").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /Test Respondent/ }).check();
  await expect(dialog.getByText(/Inactive/)).toHaveCount(0);
  await button(page, "Save").click();
  await expect(dialog).toBeHidden();
  expect(fixture.assigned).toContain(2);
  expect(fixture.assigned).toContain(1);

  await respondent.goto("https://pilot.invalid/assessments/7/take");
  await button(respondent, "2").first().click();
  await button(respondent, "4").last().click();
  await button(respondent, "Submit Assessment").click();
  await expect(respondent).toHaveURL("https://pilot.invalid/assessments/7");
  const visible = await respondent.evaluate(async () => (await fetch("/api/assessments/7")).json());
  expect(visible).toMatchObject({ assignedUserIds: [2], completedUserIds: [2] });
  expect(fixture.respondentScores).toEqual([{ assessmentQuestionId: 11, score: 2 }, { assessmentQuestionId: 12, score: 4 }]);
  expect(fixture.status).toBe("active");

  await page.getByTestId("evidence-note-criterion-select").selectOption("11");
  await page.getByPlaceholder("Add an evidence note or improvement note").fill("Fixture note");
  await button(page, "Add note").click();
  await expect(page.getByText("Fixture note", { exact: true })).toBeVisible();
  expect(fixture.note).toMatchObject({ assessmentQuestionId: 11, note: "Fixture note" });
  await button(page, "Take Assessment").click();
  await expect(page.getByText("1 of 2 criteria scored")).toBeVisible();
  await button(page, "2").last().click();
  await button(page, "Submit Assessment").click();
  await expect(page).toHaveURL("https://pilot.invalid/analytics?companyId=1");
  expect(fixture.status).toBe("completed");
  await respondent.close();
  expect(fixture.scores).toEqual([{ assessmentQuestionId: 11, score: 0 }, { assessmentQuestionId: 12, score: 2 }]);
});

test("offline: assessment list fits phone, tablet and desktop", async ({ page }) => {
  await simulate(page);
  await page.goto("https://pilot.invalid/assessments?companyId=1");
  await expect(button(page, "New Assessment")).toBeVisible();
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.locator("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
});

test("offline: labelled catalogue editor retains a rejected change and submits a versioned retry", async ({ page }) => {
  const fixture = await simulate(page);
  await page.goto("https://pilot.invalid/assessment-questions");
  const field = page.getByLabel("Question text 11");
  await field.fill("Revised fixture question");
  const save = button(page, "Save standard questions");
  await save.click();
  await button(page, "Confirm").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(field).toHaveValue("Revised fixture question");
  await save.click();
  await button(page, "Confirm").click();
  await expect(page.getByText(/Standard questions saved for new assessments/)).toBeVisible();
  expect(fixture.change).toMatchObject({
    expectedVersion: "a".repeat(64),
    questions: [expect.objectContaining({ id: 11, name: "Revised fixture question" }), expect.objectContaining({ id: 12, name: "Criterion 12" })],
  });
});

test("offline: admin closes and reopens an action", async ({ page }) => {
  const fixture = await simulate(page);
  await page.goto("https://pilot.invalid/actions?companyId=1");
  const card = page.locator("main").filter({ hasText: "Synthetic task" });
  for (const [label, status] of [["Completed", "completed"], ["Not Started", "not_started"]]) {
    await card.locator("button:has(.lucide-pencil)").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox").filter({ hasText: /Completed|Not Started/ }).click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await button(page, "Save").click();
    await expect(dialog).toBeHidden();
    expect(fixture.action.status).toBe(status);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Synthetic task" }).locator("..")).toContainText(label);
  }
});

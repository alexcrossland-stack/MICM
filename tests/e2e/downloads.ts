import { expect, type Page } from "@playwright/test";

export async function checkDownloads(page: Page, company: string, cycle: string, note: string, foreign: string) {
  const format = page.getByRole("combobox").filter({ hasText: /^(CSV|PDF|Excel)$/ });
  for (const [ext, label] of [["csv", "CSV"], ["pdf", "PDF"], ["xlsx", "Excel"]]) {
    await format.click();
    await page.getByRole("option", { name: label, exact: true }).click();
    const started = Date.now();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download" }).click();
    const file = await pending;
    expect(file.suggestedFilename()).toBe(company + "-board-ready-report." + ext);
    const chunks: Buffer[] = [];
    for await (const part of await file.createReadStream()) chunks.push(part);
    await file.delete();
    process.stdout.write(ext + " download (ms): " + (Date.now() - started) + "\n");
    // MICM currently emits uncompressed PDF streams and stored OOXML entries.
    const text = Buffer.concat(chunks).toString("utf8");
    const checks = ext === "pdf" ? ["%PDF-", "%%EOF"]
      : ext === "xlsx" ? ["PK\x03\x04", "xl/worksheets/sheet1.xml", ">Overall score</t></is></c>"]
      : ["template,section,company_id", "board_ready,domain_findings,", ",2,Weak,2"];
    expect(text.startsWith(checks[0])).toBe(true);
    if (ext === "pdf") expect(text).toMatch(/\b2\.00? \/ 4\b/);
    if (ext === "xlsx") {
      // The score moves when new rows are added to the summary. Check its labelled row.
      expect(text).toMatch(/<c r="A(\d+)" t="inlineStr"><is><t>Overall score<\/t><\/is><\/c><c r="B\1"><v>2<\/v><\/c>/);
    }
    for (const marker of [...checks, company, cycle, note]) {
      expect(text.includes(marker), ext + " missing " + marker).toBe(true);
    }
    expect(text.includes(foreign)).toBe(false);
  }
}

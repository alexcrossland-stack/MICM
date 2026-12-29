# Challenge diagnostic trial

## Try a short case

Open the standalone **MICM Challenge Diagnostic.html** file in Chrome. Use fictional organisations and contacts. The file works offline, stores cases in this browser's local storage and never synchronises them. Keep the file in the same location, use the same browser profile and avoid private browsing. Clearing site data can erase the trial records. Print a copy of a plan before clearing a trial.

1. Enter a company and MICM lead. If a direct handover is enough, record the next step under business priorities, select referral and save.
2. For the 15–30 minute pre-diagnostic call, try **CH-02**. Save to resume later or choose **Start diagnostic**. This example has just one question.
3. Choose level 2 and a target of 4, add a short observation and record the baseline. Use **Save draft** if the decision is still open.
4. Add an action, for example a trials project to test shift cover. Set the owner, deadline and next review. Choose **Save plan**.
5. Open **Cases** and select the same case. Start a review, choose level 3 and record it. The plan should show baseline 2, latest 3, improvement +1 and remaining gap 1. Expand **Score history** to check both sets of evidence.
6. Check **Trends**. This review counts towards improvement and leaves the number of cases at one. Try a second case with CH-10 and CH-13 to see how two challenges narrow the rubric to eight questions.

## Design choices

The integrated route at `/challenge-diagnostics` is for Super Admins acting as MICM facilitators. It uses the existing active-company list. The named lead is recorded manually. The action log records MICM training, trials project or consultancy decisions per challenge. It sends no invitations, work orders or notifications. No score thresholds were supplied. The existing 0–4 assessments, assignments and reports continue unchanged.

The catalogue is frozen as MICM-2026-1812. Challenge Summary A5:E32 links to Maturity Rubric (1-4) A5:J138. The edition contains 28 challenges and 106 unique questions. Workbook sample selections and example inapplicability flags are excluded from the defaults. Use the rubric descriptions and mark individual exclusions during the baseline. A selected challenge needs at least one scored item.

Scores are whole numbers from 1 to 4. Each challenge uses the arithmetic mean of applicable questions. Targets are optional. A challenge target and gap require a target for every applicable question. The gap equals target minus latest score. Change equals latest minus baseline. All comparisons use unrounded means, with two decimals for display. Reviews retain the original selection, exclusions, targets and recorded evidence. Start a separate case if priorities change. Trends count saved cases including pre-diagnostics with a selection. Each reviewed case contributes one change value per selected challenge. These are self-selected priorities and should not be interpreted as whole-company maturity.

## Engineering and release notes

The offline trial and authenticated page use the same React workspace, edition and scoring rules. The repository contains identifiers only. Supply the private JSON edition from restricted storage at `.local/challenge-rubric.json` for local builds. Set `MICM_CHALLENGE_RUBRIC_FILE` on the API server to the absolute path of a read-only copy outside the static web root. The authenticated endpoint checks the pinned content digest and question mapping. Never publish that JSON, the source workbook or standalone trial in public assets or Git. From the repository root after a frozen install, run `node artifacts/micm-platform/trial/build.mjs` to build the standalone HTML in `artifacts/micm-platform/dist`. This file is separate from the deployed site. Production data must stay out of the offline trial.

The integrated API stores one versioned JSON document per case in a separate PostgreSQL table. It checks the active company, rejects stale writes, validates the frozen scope and compares recorded rounds under a row lock. It records the save in the audit log within the same transaction. Keep the existing edition unchanged when introducing a future rubric. Introduce a new version and route historical reads to the original one.

The branch starts at main f6ed1ba. Migration 0009 adds only challenge_diagnostics. The pending completion-date branch also contains a 0009 migration. When bringing these changes together, regenerate the later migration from the merged schema against the preceding journal before applying it. Never replace applied migration history. Test the combined migration and recovery in isolation. Run the authenticated staging journey with the separate Clerk tenant and check role visibility, access denial and printed results before a live release. No changes to deployment controls are included.

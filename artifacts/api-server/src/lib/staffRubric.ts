import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { GetChallengeRubricResponse } from "@workspace/api-zod";
import { edition, groups } from "../../../../lib/diagnostic/src";
import { QuestionError } from "./assessmentQuestions";

let loaded: ReturnType<typeof GetChallengeRubricResponse.parse> | undefined;

export function staffRubric() {
  if (loaded) return loaded;
  try {
    const path = process.env.MICM_CHALLENGE_RUBRIC_FILE;
    if (!path) throw new Error();
    const raw = readFileSync(path);
    // Bind historical scores to the exact descriptors used in this edition.
    if (
      createHash("sha256").update(raw).digest("hex") !==
      "006fbc0bc8857f5ec93ce03ce0b58fe63f9859549eff8b6078f719653bf28544"
    )
      throw new Error();
    const rubric = GetChallengeRubricResponse.parse(
      JSON.parse(raw.toString("utf8")),
    );
    const mapping = rubric.catalogue.map(({ id, questions }) => ({
      id,
      questions: questions.map(({ id }) => ({ id })),
    }));
    if (
      rubric.edition !== edition ||
      JSON.stringify(mapping) !== JSON.stringify(groups)
    )
      throw new Error();
    loaded = rubric;
    return loaded;
  } catch {
    throw new QuestionError(
      503,
      "The challenge rubric is unavailable. Contact the MICM administrator.",
    );
  }
}

import { execFileSync } from "node:child_process";

export function buildSha() {
  const expected = process.env.MICM_EXPECTED_SHA;
  let head;
  try {
    head = execFileSync("git", ["rev-parse", "--verify", "HEAD^{commit}"], {
      cwd: import.meta.dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // Source archives may have no Git metadata. Never infer identity from the environment.
    if (!expected) return null;
  }
  if (!head || !/^[a-f0-9]{40}$/.test(head) || (expected && expected !== head)) {
    throw new Error("Build checkout does not match the requested release");
  }
  return head;
}

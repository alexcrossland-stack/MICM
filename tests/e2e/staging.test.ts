import { describe, expect, it } from "vitest";
import { assertFixtures, macOrigin, mayForward, stagingTarget } from "./staging";

const approved = {
  MICM_PILOT_ORIGIN: "https://staging.micm-mm.com",
  MICM_PILOT_NAMESPACE: "q1-disposable-1234abcd",
  MICM_PILOT_RUN: "true",
};

describe("pilot browser safety", () => {
  it("isolates the explicitly enabled Mac browser run from every other origin", () => {
    const local = { ...approved, MICM_PILOT_ORIGIN: macOrigin };
    expect(() => stagingTarget(local)).toThrow();
    expect(stagingTarget({ ...local, MICM_MAC_STAGING: "true" }).origin).toBe(macOrigin);
    expect(() => stagingTarget({ ...local, MICM_MAC_STAGING: "true", NODE_ENV: "production" })).toThrow();
    expect(mayForward(macOrigin, "GET")).toBe(false);
    expect(mayForward(macOrigin + "/api/healthz", "GET", macOrigin)).toBe(true);
    expect(mayForward(macOrigin + "/api/__clerk/v1/client", "POST", macOrigin)).toBe(true);
    expect(mayForward(macOrigin + "/api/users", "POST", macOrigin)).toBe(false);
    for (const other of [approved.MICM_PILOT_ORIGIN, "http://127.0.0.1:43171", "https://app.micm-mm.com"]) {
      expect(mayForward(other, "GET", macOrigin)).toBe(false);
    }
    expect(mayForward("https://app.micm-mm.com", "GET", "https://app.micm-mm.com")).toBe(false);
  });

  it("refuses mixed tenants or a shared catalogue before writes", () => {
    const ns = approved.MICM_PILOT_NAMESPACE;
    const tenants = [ns + "-a", ns + "-b"];
    const questions = [ns + "-one", ns + "-two"];
    expect(() => assertFixtures(ns, tenants, questions)).not.toThrow();
    expect(() => assertFixtures(ns, [...tenants, "other"], questions)).toThrow(/Refusing/);
    expect(() => assertFixtures(ns, [tenants[0], tenants[0]], questions)).toThrow(/Refusing/);
    expect(() => assertFixtures(ns, tenants, ["one", "two"])).toThrow(/Refusing/);
    expect(() => assertFixtures(ns, tenants, [...questions, "other"])).toThrow(/Refusing/);
  });

  it("blocks MICM mutations and off-origin requests, including redirected requests", () => {
    const origin = approved.MICM_PILOT_ORIGIN;
    expect(mayForward(origin + "/api/users/me", "GET")).toBe(true);
    expect(mayForward(origin + "/api/__clerk/v1/client/sign_ins", "POST")).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(mayForward(origin + "/api/assessments", method)).toBe(false);
      expect(mayForward(origin + "/api/__clerk/../scores", method)).toBe(false);
      expect(mayForward(origin + "/api/__clerk-other", method)).toBe(false);
    }
    expect(mayForward("https://app.micm-mm.com/api/companies", "GET")).toBe(false);
  });

  it("only permits runs with explicit consent and a disposable namespace", () => {
    expect(stagingTarget(approved)).toEqual({
      origin: approved.MICM_PILOT_ORIGIN,
      namespace: approved.MICM_PILOT_NAMESPACE,
    });
    for (const override of [
      { NODE_ENV: "production" },
      { MICM_PILOT_RUN: undefined },
      { MICM_PILOT_RUN: "1" },
      { MICM_PILOT_NAMESPACE: undefined },
      { MICM_PILOT_NAMESPACE: "q1-disposable-1234abcd/../prod" },
      { MICM_PILOT_NAMESPACE: "customer" },
    ]) {
      expect(() => stagingTarget({ ...approved, ...override })).toThrow(/Refusing/);
    }
  });

  it.each([
    undefined,
    "https://app.micm-mm.com",
    "http://staging.micm-mm.com",
    "https://staging.micm-mm.com.other.test",
    "https://staging.micm-mm.com@app.micm-mm.com",
    "https://staging.micm-mm.com:3000",
    "https://staging.micm-mm.com/?redirect=foo",
  ])("rejects unapproved origin %s", (MICM_PILOT_ORIGIN) => {
    expect(() => stagingTarget({ ...approved, MICM_PILOT_ORIGIN })).toThrow(/Refusing/);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureInvitation, clearInvitation, invitationLink, readInvitation, returnPath } from "./invitationFlow";

describe("tab-local invitation handoff", () => {
  const token = "a".repeat(64);
  const storage = new Map<string, string>();
  const replaceState = vi.fn();

  beforeEach(() => {
    storage.clear();
    replaceState.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal("window", {
      location: new URL("https://micm.test/pilot/users"),
      history: { replaceState },
      sessionStorage: {
        getItem: (key: string) => storage.get(key),
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("scrubs the fragment before sign-in and redirects only to clean onboarding", () => {
    const link = invitationLink("/pilot", token);
    expect(link).toBe("https://micm.test/pilot/onboarding#token=" + token);
    window.location.href = link;
    captureInvitation("/pilot");
    expect(replaceState).toHaveBeenCalledWith(null, "", "/pilot/onboarding");
    window.location.href = "https://micm.test/pilot/sign-in";
    expect(returnPath("/pilot", readInvitation())).toBe("/pilot/onboarding");
    expect(readInvitation()?.token).toBe(token);
    clearInvitation();
    expect(storage.size).toBe(0);
    expect(returnPath("/pilot", readInvitation())).toBeUndefined();
  });

  it("expires after ten minutes without extending on reload, and discards legacy queries", () => {
    window.location.href = invitationLink("", token);
    captureInvitation("");
    vi.advanceTimersByTime(9 * 60_000);
    expect(readInvitation()?.token).toBe(token);
    vi.advanceTimersByTime(60_000);
    expect(readInvitation()).toBeNull();
    expect(storage.size).toBe(0);
    window.location.href = "https://micm.test/onboarding?token=" + token;
    captureInvitation("");
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/onboarding");
    expect(readInvitation()).toBeNull();
  });
});

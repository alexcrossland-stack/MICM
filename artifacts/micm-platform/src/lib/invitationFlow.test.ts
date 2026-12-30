import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureInvitation, clearInvitation, invitationLink, readInvitation, returnPath, watchInvitation } from "./invitationFlow";

describe("tab-local invitation handoff", () => {
  const token = "a".repeat(64);
  const storage = new Map<string, string>();
  const replaceState = vi.fn();

  beforeEach(() => {
    storage.clear();
    replaceState.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal("window", Object.assign(new EventTarget(), {
      location: new URL("https://micm.test/pilot/users"),
      history: { replaceState },
      sessionStorage: {
        getItem: (key: string) => storage.get(key),
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    }));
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

  it("replaces in-memory invitations on hashchange and clears invalid replacements", () => {
    window.location.href = invitationLink("/pilot", token);
    captureInvitation("/pilot");
    let current = readInvitation();
    clearInvitation(); // The signed-in page has already removed the stored copy.
    const stop = watchInvitation("/pilot", next => { current = next; });
    const replacement = "b".repeat(64);
    window.location.hash = "#token=" + replacement;
    window.dispatchEvent(new Event("hashchange"));
    expect(current?.token).toBe(replacement);
    expect(replaceState).toHaveBeenCalledTimes(2);
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/pilot/onboarding");
    window.location.hash = "#token=invalid";
    window.dispatchEvent(new Event("hashchange"));
    expect(current).toBeNull();
    expect(storage.size).toBe(0);
    expect(replaceState).toHaveBeenCalledTimes(3);
    stop();
    window.location.hash = "#token=" + token;
    window.dispatchEvent(new Event("hashchange"));
    expect(current).toBeNull();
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

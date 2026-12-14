const key = "micm.pendingInvitation";
const lifetime = 10 * 60_000;
const validToken = /^[a-f0-9]{64}$/;

export type PendingInvitation = { token: string; expiresAt: number };

export function invitationLink(base: string, token: string) {
  return window.location.origin + base + "/onboarding#token=" + encodeURIComponent(token);
}

export function clearInvitation() {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

// Undefined means unrelated navigation; null explicitly discards the previous invitation.
export function captureInvitation(base: string): PendingInvitation | null | undefined {
  const { pathname, search, hash } = window.location;
  if (pathname !== base + "/onboarding") return;
  const token = new URLSearchParams(hash.slice(1)).get("token");
  if (token === null && !new URLSearchParams(search).has("token")) return;
  window.history.replaceState(null, "", pathname);
  clearInvitation();
  if (!token || !validToken.test(token)) return null;
  const invitation = { token, expiresAt: Date.now() + lifetime };
  try {
    window.sessionStorage.setItem(key, JSON.stringify(invitation));
    return invitation;
  } catch {
    // Fail closed; never fall back to a token-bearing redirect.
    return null;
  }
}

export function watchInvitation(base: string, replace: (next: PendingInvitation | null) => void) {
  const onHashChange = () => {
    const next = captureInvitation(base);
    if (next !== undefined) replace(next);
  };
  window.addEventListener("hashchange", onHashChange);
  return () => window.removeEventListener("hashchange", onHashChange);
}

export function readInvitation(): PendingInvitation | null {
  try {
    const item = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
    if (typeof item?.token === "string" && validToken.test(item.token) &&
        Number.isFinite(item.expiresAt) && item.expiresAt > Date.now() && item.expiresAt <= Date.now() + lifetime) {
      return item;
    }
  } catch {
    // Ignore unreadable session state.
  }
  clearInvitation();
  return null;
}

export function returnPath(base: string, invitation: PendingInvitation | null) {
  return invitation ? base + "/onboarding" : undefined;
}

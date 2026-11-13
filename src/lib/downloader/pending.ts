/** The landing page and suggestion links hand a pasted link to a tool page through this sessionStorage key. */
export const PENDING_URL_KEY = "todosaver:pending-url";

export function rememberPendingUrl(url: string): void {
  try {
    sessionStorage.setItem(PENDING_URL_KEY, url);
  } catch {
    // storage blocked: the person pastes the link again
  }
}

export function takePendingUrl(): string | null {
  try {
    const url = sessionStorage.getItem(PENDING_URL_KEY);
    sessionStorage.removeItem(PENDING_URL_KEY);
    return url;
  } catch {
    return null;
  }
}

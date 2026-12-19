/* safe-url.ts — the one gate for links that come from the server or GitHub. */

/** Returns the normalized URL when it is an absolute http(s) URL, otherwise null (render plain text instead). */
export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

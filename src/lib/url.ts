/** Same rule as Rust (`validate_web_url`): http/https with a host, surrounding spaces ignored. */
export function isHttpUrl(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const u = new URL(raw.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "";
  } catch {
    return false;
  }
}

/** Whether a web address embeds a user name or a password (`https://user:pw@host`). */
export function hasCredentials(raw: string | null): boolean {
  if (!isHttpUrl(raw)) return false;
  const u = new URL((raw ?? "").trim());
  return u.username !== "" || u.password !== "";
}

export type Platform = "macos" | "windows" | "linux";

export function detectPlatform(userAgent: string): Platform {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "macos";
  return "linux";
}

export function currentPlatform(): Platform {
  return detectPlatform(typeof navigator === "undefined" ? "" : navigator.userAgent);
}

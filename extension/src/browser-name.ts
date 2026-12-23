interface Browser {
  userAgent: string;
  brave?: unknown;
  userAgentData?: { brands: { brand: string }[] };
}

/** Shown in Cipher when linking, and in its list. */
export function browserName(navigator: Browser): string {
  const brands = navigator.userAgentData?.brands.map((b) => b.brand).join(" ") ?? "";
  if (/Opera GX/.test(brands)) return "Opera GX";
  if (/\bOPR\//.test(navigator.userAgent)) return "Opera";
  if (/\bEdg\//.test(navigator.userAgent)) return "Edge";
  if (/\bFirefox\//.test(navigator.userAgent)) return "Firefox";
  if (navigator.brave !== undefined || /Brave/.test(brands)) return "Brave";
  return "Chrome";
}

/** Expands an IPv6 address to its eight groups, or null when it is not one. */
function ipv6Groups(ip: string): string[] | null {
  if (!ip.includes(":")) return null;
  const [head, tail, ...rest] = ip.toLowerCase().split("::");
  if (rest.length > 0) return null;
  const left = head ? head.split(":") : [];
  const right = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 0) return null;
  const groups = [...left, ...Array(Math.max(missing, 0)).fill("0"), ...right];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.replace(/^0+(?=.)/, ""));
}

/**
 * The bucket a client is counted in: an IPv4 address as it is, an IPv6
 * address by its /64 (one household or phone gets a whole /64, so counting
 * single addresses would not limit anyone).
 */
export function rateLimitKey(ip: string): string {
  const value = ip.trim();
  if (!value) return "unknown";
  const mapped = value.toLowerCase().match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1];
  const groups = ipv6Groups(value);
  if (!groups) return value;
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** The visitor's address: Caddy replaces X-Forwarded-For, so its first value is the real client. */
export function clientIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip") ||
    "unknown"
  );
}

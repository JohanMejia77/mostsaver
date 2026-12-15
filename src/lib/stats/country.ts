import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { type CountryResponse, Reader } from "mmdb-lib";

const COUNTRY_CODE = /^[A-Z]{2}$/;
const DEFAULT_DB_PATH = join(process.cwd(), "node_modules", "geolite2-country", "GeoLite2-Country.mmdb.gz");

export type CountryLookup = (ip: string) => string | undefined;

function normalizeIp(ip: string): string | undefined {
  const value = ip.trim();
  return value && !value.includes("%") && isIP(value) !== 0 ? value : undefined;
}

/**
 * Opens a gzipped GeoLite2-Country MMDB database and returns a synchronous
 * IP-to-country lookup (ISO 3166-1 alpha-2, e.g. "MX", "CO", "ES"). Handles
 * IPv4, IPv6 and IPv4-mapped IPv6 addresses locally without leaving the server.
 */
export function createCountryLookup(dbPath: string = DEFAULT_DB_PATH): CountryLookup {
  // The bundled database is traced explicitly via outputFileTracingIncludes in next.config.ts.
  const reader = new Reader<CountryResponse>(gunzipSync(readFileSync(/*turbopackIgnore: true*/ dbPath)));
  return (ip) => {
    const value = normalizeIp(ip);
    if (!value) return undefined;
    const record = reader.get(value);
    const code = record?.country?.iso_code ?? record?.registered_country?.iso_code;
    return code && COUNTRY_CODE.test(code) ? code : undefined;
  };
}

/**
 * Lazily opens the bundled GeoLite2-Country database on the first valid IP.
 * If opening fails, notifies once and degrades to returning undefined so
 * statistics still reach Umami without the country property.
 */
export function createLazyCountryLookup(options?: {
  dbPath?: string;
  onFailure?: () => void;
}): CountryLookup {
  let lookup: CountryLookup | null | undefined;
  return (ip) => {
    if (!normalizeIp(ip)) return undefined;
    if (lookup === undefined) {
      try {
        lookup = createCountryLookup(options?.dbPath);
      } catch {
        lookup = null;
        options?.onFailure?.();
      }
    }
    return lookup?.(ip);
  };
}

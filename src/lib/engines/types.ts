/** Stable error codes the UI translates. Order is irrelevant. */
export const RESOLVE_ERROR_CODES = [
  "invalid_url",
  "wrong_network",
  "private_or_gone",
  "rate_limited",
  "engine_down",
  "tool_disabled",
  "unsupported",
] as const;

export type ResolveErrorCode = (typeof RESOLVE_ERROR_CODES)[number];

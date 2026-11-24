import type en from "./dictionaries/en.json";

/** Shape of every dictionary; each translation must match it (enforced in get-dictionary). */
export type Dictionary = typeof en;

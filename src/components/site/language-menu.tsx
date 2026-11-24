import { LOCALE_INFO } from "@/lib/i18n/locales";
import { LOCALES, type Locale } from "@/lib/tools/types";

/**
 * The language picker: a button that opens a native popover with every
 * language, each linking to the same page in that language. The browser
 * handles opening, Escape, light dismiss and focus; no script runs.
 */
export function LanguageMenu({
  id,
  locale,
  paths,
  label,
  closeLabel,
  compact = false,
}: {
  /** Unique per page: the header and the footer each render one. */
  id: string;
  locale: Locale;
  /** The current page in every language. */
  paths: Record<Locale, string>;
  label: string;
  closeLabel: string;
  /** Only the globe below md (the header on a phone). */
  compact?: boolean;
}) {
  const current = LOCALE_INFO[locale].name;
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-label={`${label}: ${current}`}
        className={
          compact
            ? "m-link m-link--bare flex min-h-11 min-w-11 items-center justify-center gap-2 px-2 text-[15px] font-medium text-ink-soft"
            : "m-link m-link--bare flex min-h-11 items-center gap-2 text-sm text-ink-soft"
        }
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" />
        </svg>
        <span className={compact ? "hidden md:inline" : undefined}>{current}</span>
      </button>
      <div id={id} popover="auto" aria-label={label} className="lang-menu">
        <div className="mb-3 flex items-center justify-between gap-4">
          <p className="text-sm font-medium text-ink">{label}</p>
          <button
            type="button"
            popoverTarget={id}
            popoverTargetAction="hide"
            aria-label={closeLabel}
            className="btn btn-glass inline-flex size-11 items-center justify-center rounded-full"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <ul className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
          {LOCALES.map((l) => (
            <li key={l}>
              <a
                href={paths[l]}
                hrefLang={l}
                lang={l}
                dir={LOCALE_INFO[l].dir}
                aria-current={l === locale ? "true" : undefined}
                className="flex min-h-11 items-center rounded-xl px-3 text-[15px] text-ink-soft hover:bg-surface-container aria-[current=true]:font-medium aria-[current=true]:text-ink"
              >
                {LOCALE_INFO[l].name}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

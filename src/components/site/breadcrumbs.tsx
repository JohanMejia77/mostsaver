export interface Crumb {
  name: string;
  /** Omitted for the current page and for a level without a page of its own. */
  href?: string;
}

/** One 14px line above the h1. The last crumb is the current page. */
export function Breadcrumbs({ items, label }: { items: Crumb[]; label: string }) {
  return (
    <nav aria-label={label}>
      <ol className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-ink">
        {items.map((item, index) => {
          const current = index === items.length - 1;
          return (
            <li key={item.name} className="flex items-center gap-1.5">
              {index > 0 ? <span aria-hidden="true">›</span> : null}
              {item.href && !current ? (
                <a href={item.href} className="m-link m-link--bare inline-flex min-h-11 items-center text-ink-soft">
                  {item.name}
                </a>
              ) : (
                <span aria-current={current ? "page" : undefined} className="inline-flex min-h-11 items-center text-ink">
                  {item.name}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

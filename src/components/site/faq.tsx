/** Every answer open: no accordion (the kit's rule, and search engines read it all). */
export function FaqList({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="grid">
      {items.map((item) => (
        <div key={item.q} className="grid gap-2.5 border-b border-[var(--line)] py-6 first:pt-0 last:border-b-0 last:pb-0 lg:py-7">
          <h3 className="t-h3">{item.q}</h3>
          <p className="text-base leading-[1.65] text-ink-soft">{item.a}</p>
        </div>
      ))}
    </div>
  );
}

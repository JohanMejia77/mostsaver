"use client";

import { useRef, useState } from "react";
import type { NavNetwork } from "@/lib/site/nav";
import { InstallPwaMenuRow } from "./install-pwa";

/**
 * The phone menu: a modal <dialog> that fills the screen with 56px rows and
 * closes on any tap. The browser handles Escape, focus and inertness.
 */
export function MobileMenu({
  networks,
  labels,
}: {
  networks: NavNetwork[];
  labels: { open: string; close: string; nav: string; install: string };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="btn btn-glass inline-flex size-11 items-center justify-center rounded-full md:hidden"
        aria-label={labels.open}
        aria-expanded={open}
        aria-controls="site-menu"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>
      <dialog
        ref={dialog}
        id="site-menu"
        aria-label={labels.nav}
        className="m-0 h-svh max-h-none w-full max-w-none bg-surface p-0 text-ink backdrop:bg-[var(--scrim)]"
        onClose={() => setOpen(false)}
        onClick={() => dialog.current?.close()}
      >
        <div className="wrap flex h-[var(--nav)] items-center justify-end">
          <button
            type="button"
            autoFocus
            className="btn btn-glass inline-flex size-11 items-center justify-center rounded-full"
            aria-label={labels.close}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <nav aria-label={labels.nav} className="wrap pb-8">
          {networks.map((network) => (
            <div key={network.id} className="border-b border-[var(--line)] py-2">
              <a href={network.href} className="flex min-h-14 items-center text-xl font-medium">
                {network.name}
              </a>
              {network.tools.length > 1 ? (
                <ul>
                  {network.tools.map((tool) => (
                    <li key={tool.id}>
                      <a href={tool.href} className="flex min-h-14 items-center ps-4 text-ink-soft">
                        {tool.name}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
          <InstallPwaMenuRow label={labels.install} onSelect={() => dialog.current?.close()} />
        </nav>
      </dialog>
    </>
  );
}

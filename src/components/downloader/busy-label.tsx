import type { ReactNode } from "react";

/**
 * A button's two labels, one shown at a time: its own, and a turning ring with
 * what it is doing while `busy`. The shown one fades in as the button's width
 * follows its words (`.swap` in globals.css), so the button never jumps. The
 * other is hidden from assistive technology too, so the button's name is
 * always the label on screen. Both stay on one line: for a button with room
 * for its longer label.
 */
export function BusyLabel({ busy, busyLabel, children }: { busy: boolean; busyLabel: string; children: ReactNode }) {
  return (
    <>
      <span className="swap" aria-hidden={busy}>
        <span>{children}</span>
      </span>
      <span className="swap" aria-hidden={!busy}>
        <span>
          <span aria-hidden="true" className="spinner" />
          {busyLabel}
        </span>
      </span>
    </>
  );
}

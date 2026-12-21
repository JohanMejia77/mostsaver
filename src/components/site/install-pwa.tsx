"use client";

import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import type { Dictionary } from "@/lib/i18n/types";
import {
  getInstallCapability,
  getOnlineSnapshot,
  getServerInstallCapability,
  getServerOnlineSnapshot,
  requestPwaInstall,
  subscribeInstallCapability,
  subscribeIosGuide,
  subscribeOnline,
} from "@/lib/pwa/install";

type PwaLabels = Dictionary["pwa"];

function InstallGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <path d="M12 3v11m0 0-4-4m4 4 4-4" />
      <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

/**
 * Header trigger for installing MostSaver as a PWA, paired with the single
 * native modal `<dialog>` that explains iOS "Add to Home Screen" steps.
 *
 * Stays unrendered until the browser exposes `beforeinstallprompt` or identifies
 * as an iOS/iPadOS browser outside standalone mode, so visitors never see a
 * dead control or get prompted once already installed.
 */
export function InstallPwaButton({
  labels,
  closeLabel,
}: {
  labels: PwaLabels;
  closeLabel: string;
}) {
  const capability = useSyncExternalStore(
    subscribeInstallCapability,
    getInstallCapability,
    getServerInstallCapability,
  );
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    return subscribeIosGuide(() => {
      const dialog = dialogRef.current;
      if (dialog && !dialog.open) dialog.showModal();
    });
  }, []);

  // Light-dismiss fallback for browsers without native `<dialog closedby="any">`
  // (e.g. Safari): require both pointerdown and pointerup outside the dialog box
  // so text-selection drags or clicks on inner padding never dismiss it.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const outside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = outside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && outside(event)) dialog.close();
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [capability]);

  if (capability === "hidden") return null;

  return (
    <>
      <button
        type="button"
        onClick={requestPwaInstall}
        aria-label={labels.install}
        title={labels.install}
        className="fade-in inline-flex size-11 items-center justify-center rounded-full text-ink-soft transition-colors hover:bg-surface-container hover:text-ink"
      >
        <InstallGlyph />
      </button>

      {capability === "ios" ? (
        <dialog
          ref={dialogRef}
          aria-labelledby={titleId}
          className="pwa-dialog"
          {...({ closedby: "any" } as Record<string, string>)}
        >
          <div className="mb-4 flex items-center justify-between gap-4">
            <h1 id={titleId} className="text-lg font-medium tracking-[-0.015em] text-ink">
              {labels.iosTitle}
            </h1>
            <form method="dialog">
              <button
                type="submit"
                aria-label={closeLabel}
                className="btn btn-glass inline-flex size-11 items-center justify-center rounded-full"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </form>
          </div>

          <p className="mb-5 text-[15px] leading-6 text-ink-soft">{labels.iosIntro}</p>

          <ol className="mb-6 grid gap-3">
            {labels.iosSteps.map((step, index) => (
              <li
                key={step}
                className="flex items-start gap-3 rounded-2xl bg-surface-container px-4 py-3 text-sm leading-6 text-ink"
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-surface text-xs font-semibold text-accent-fg"
                >
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>

          <form method="dialog" className="flex justify-end">
            <button
              type="submit"
              autoFocus
              className="btn btn-accent inline-flex min-h-11 items-center justify-center rounded-full px-6 text-sm font-medium"
            >
              {labels.close}
            </button>
          </form>
        </dialog>
      ) : null}
    </>
  );
}

/** Full-width install row shown inside the phone navigation drawer when installable. */
export function InstallPwaMenuRow({
  label,
  onSelect,
}: {
  label: string;
  onSelect: () => void;
}) {
  const capability = useSyncExternalStore(
    subscribeInstallCapability,
    getInstallCapability,
    getServerInstallCapability,
  );

  if (capability === "hidden") return null;

  return (
    <div className="pt-2">
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
          requestPwaInstall();
        }}
        className="flex min-h-14 w-full items-center gap-3 text-start text-lg font-medium text-accent-fg"
      >
        <InstallGlyph size={20} />
        <span>{label}</span>
      </button>
    </div>
  );
}

/** Subtle floating status pill shown only when the device loses network connectivity. */
export function OfflineBanner({ label }: { label: string }) {
  const online = useSyncExternalStore(
    subscribeOnline,
    getOnlineSnapshot,
    getServerOnlineSnapshot,
  );

  if (online) return null;

  return (
    <div
      role="status"
      className="glass-2 fade-in fixed inset-x-4 bottom-4 z-20 mx-auto flex w-fit max-w-[calc(100vw-2rem)] items-center gap-2.5 rounded-full px-5 py-3 text-sm font-medium text-ink"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="shrink-0 text-accent-fg"
      >
        <path d="M2 2l20 20" />
        <path d="M8.5 16.5a5 5 0 0 1 7 0" />
        <path d="M5 12.55a11 11 0 0 1 5.17-2.39" />
        <path d="M10.71 5.05A16 16 0 0 1 22.58 9" />
        <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
        <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
        <line x1="12" y1="20" x2="12.01" y2="20" />
      </svg>
      <span>{label}</span>
    </div>
  );
}

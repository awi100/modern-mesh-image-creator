"use client";

import React, { useEffect, useRef, useState } from "react";

// The one wrapper every dialog uses. It does what a dialog is expected to do
// and none of ours did: Escape closes it, focus moves in and comes back, Tab
// stays inside, and a screen reader announces it by its heading.
//
// It also keeps keys away from the page behind. The editor's shortcuts listen
// on `window`, so Delete or Cmd+Z in a dialog used to edit the canvas under it.

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

interface OpenModal {
  root: HTMLElement;
  close: () => void;
}

// Open dialogs, topmost last: one can open over another (Add Text > color).
const open: OpenModal[] = [];

// The phone's drawers stay mounted but unseen when the window is widened, and
// one nobody can see must not hold the keyboard.
const topmost = () => open.findLast((m) => m.root.checkVisibility?.() ?? true);

function onKeyDownCapture(e: KeyboardEvent) {
  const top = topmost();
  if (!top) return;
  if (e.key === "Escape") {
    // Mid-composition, Escape belongs to the input method.
    if (e.isComposing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    top.close();
  } else if (e.key === "Tab") {
    const items = [...top.root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    const inside = top.root.contains(at) && at !== top.root;
    if (e.shiftKey ? at === first || !inside : at === last || !inside) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  }
}

// React hears keys at the document, the editor's shortcuts at the window, so
// stopping here reaches the dialog's own handlers and nothing behind it.
function stopAtDocument(e: KeyboardEvent) {
  if (topmost()) e.stopPropagation();
}

interface ModalProps {
  /** Called on Escape. Leave out for a dialog that has to be answered. */
  onClose?: () => void;
  className?: string;
  children: React.ReactNode;
}

export function Modal({
  onClose,
  className = "fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4",
  children,
}: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  // Read while rendering: by the time effects run, autoFocus has moved it.
  const [opener] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));

  useEffect(() => {
    const root = ref.current!;
    const entry: OpenModal = { root, close: () => closeRef.current?.() };
    if (open.length === 0) {
      window.addEventListener("keydown", onKeyDownCapture, true);
      document.addEventListener("keydown", stopAtDocument);
    }
    open.push(entry);

    const heading = root.querySelector("h1,h2,h3,h4");
    if (heading) root.setAttribute("aria-label", heading.textContent ?? "");
    if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });

    return () => {
      open.splice(open.indexOf(entry), 1);
      if (open.length === 0) {
        window.removeEventListener("keydown", onKeyDownCapture, true);
        document.removeEventListener("keydown", stopAtDocument);
      }
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  return (
    <div ref={ref} role="dialog" aria-modal="true" tabIndex={-1} className={`${className} outline-none`}>
      {children}
    </div>
  );
}

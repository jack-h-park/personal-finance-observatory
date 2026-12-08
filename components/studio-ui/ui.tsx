// Canonical source: workspace-governance/docs/ux/kit/react/ui.tsx
// The Studio kit's small UI primitives (D22), styled by docs/ux/kit/jhp-ui.css.
// Imports React only: labels come from the caller's copy catalog, icons are
// inline SVG. Started from WiseFrame's src/components/studio-ui/ui.tsx.
//
// ui-version: 2 (2026-12-05)
// Copies are compared byte for byte, so any change here makes every copy
// outdated; this line and the list below say what changed.
//   2  Dialog's Tab trap treats a radio group as one Tab stop (its checked
//      radio, else its first) and skips tabindex="-1", hidden and inert controls.
//   1  First release with D22.
"use client";

import React, { useEffect, useId, useRef, useState } from "react";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

// --- Icons: 16-unit viewBox, drawn in currentColor, hidden from assistive technology.

function Icon({ size, children }: { size: number; children: React.ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

const InfoIcon = ({ size }: { size: number }) => (
  <Icon size={size}>
    <circle cx="8" cy="8" r="6.25" />
    <path d="M8 7.25v4M8 4.75v.01" />
  </Icon>
);

const CheckCircleIcon = ({ size }: { size: number }) => (
  <Icon size={size}>
    <circle cx="8" cy="8" r="6.25" />
    <path d="m5.25 8.25 1.9 1.9 3.6-4" />
  </Icon>
);

const WarningIcon = ({ size }: { size: number }) => (
  <Icon size={size}>
    <path d="M7.13 2.5a1 1 0 0 1 1.74 0l5.5 9.75a1 1 0 0 1-.87 1.5H2.5a1 1 0 0 1-.87-1.5Z" />
    <path d="M8 6.5v3M8 11.75v.01" />
  </Icon>
);

const WarningCircleIcon = ({ size }: { size: number }) => (
  <Icon size={size}>
    <circle cx="8" cy="8" r="6.25" />
    <path d="M8 4.75v3.75M8 11.25v.01" />
  </Icon>
);

const XIcon = ({ size }: { size: number }) => (
  <Icon size={size}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Icon>
);

// --- Focus helpers

const TABBABLE =
  'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

// A closed <details> hides everything inside it except its own summary.
const hiddenByClosedDetails = (el: Element, root: Element) => {
  for (let node = el.parentElement; node && node !== root; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement && !node.open) {
      const ownSummary = el.tagName === "SUMMARY" && el.parentElement === node;
      if (!ownSummary) return true;
    }
  }
  return false;
};

// A named radio belongs to one group per name and form owner (or root, outside
// a form); an unnamed radio is a group of its own.
const isGroupedRadio = (el: Element): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === "radio" && el.name !== "";
const sameRadioGroup = (a: HTMLInputElement, b: HTMLInputElement) =>
  a.name === b.name && a.form === b.form;

// The elements Tab can reach inside root, in document order. As in the browser,
// a radio group is one Tab stop: its checked radio, or its first one when none
// is checked.
export function tabbables(root: Element): HTMLElement[] {
  const reachable = Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (el) =>
      !el.matches(':disabled, [tabindex^="-"]') &&
      !el.closest("[hidden], [inert]") &&
      !hiddenByClosedDetails(el, root),
  );
  return reachable.filter((el) => {
    if (!isGroupedRadio(el)) return true;
    const group = reachable.filter(
      (other): other is HTMLInputElement => isGroupedRadio(other) && sameRadioGroup(el, other),
    );
    return el === (group.find((radio) => radio.checked) ?? group[0]);
  });
}

// Where focus sits in nodes: a radio that is not its group's Tab stop (arrow
// keys moved focus within the group) counts as the group's stop.
const focusIndex = (nodes: HTMLElement[], active: Element | null) => {
  const i = nodes.indexOf(active as HTMLElement);
  if (i !== -1 || !active || !isGroupedRadio(active)) return i;
  return nodes.findIndex((node) => isGroupedRadio(node) && sameRadioGroup(node, active));
};

// --- Dialog

export function Dialog({
  label,
  labelledBy,
  onClose,
  initialFocus,
  className,
  backdropClassName,
  children,
}: {
  label?: string;
  labelledBy?: string;
  onClose: () => void;
  initialFocus?: React.RefObject<HTMLElement | null>;
  className?: string;
  backdropClassName?: string;
  children: React.ReactNode;
}) {
  if (process.env.NODE_ENV !== "production" && !label === !labelledBy) {
    throw new Error("Dialog needs exactly one of label or labelledBy.");
  }
  const dialog = useRef<HTMLDivElement>(null);
  // Read during the first render, before a child's autoFocus can move focus.
  const [opener] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );

  useEffect(() => {
    const root = dialog.current;
    if (root) (initialFocus?.current ?? tabbables(root)[0] ?? root).focus();
    return () => {
      if (
        opener instanceof HTMLElement &&
        opener !== document.body &&
        opener.isConnected &&
        !opener.matches(":disabled")
      ) {
        opener.focus();
      }
    };
    // Mount and unmount only: initial focus is not re-applied on re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // A nested dialog has already handled this key; do not move focus twice.
    if (e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const nodes = tabbables(e.currentTarget);
    if (nodes.length === 0) {
      e.preventDefault();
      e.currentTarget.focus();
      return;
    }
    const active = document.activeElement;
    const i = focusIndex(nodes, active);
    const onDialog = active === e.currentTarget;
    if (e.shiftKey && (i === 0 || onDialog)) {
      e.preventDefault();
      nodes[nodes.length - 1].focus();
    } else if (!e.shiftKey && (i === nodes.length - 1 || onDialog)) {
      e.preventDefault();
      nodes[0].focus();
    } else {
      // The trap moves focus itself on every Tab, so the order is always
      // tabbables() and never reaches a control the list leaves out.
      if (i === -1) return;
      e.preventDefault();
      nodes[i + (e.shiftKey ? -1 : 1)].focus();
    }
  };

  return (
    <div className={cx("jhp-dialog__backdrop", backdropClassName)}>
      <div
        ref={dialog}
        className={cx("jhp-dialog", className)}
        role="dialog"
        aria-modal="true"
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}

// --- ConfirmButton

// A button that asks once, in place, before it acts. The first click arms it;
// the armed group shows the question with confirm and cancel controls.
export function ConfirmButton({
  children,
  question,
  confirmLabel,
  cancelLabel,
  onConfirm,
  tone = "danger",
  disabled,
  className,
}: {
  children: React.ReactNode;
  question: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  tone?: Tone;
  disabled?: boolean;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  const resting = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const questionId = useId();

  // Becoming disabled while armed disarms.
  if (armed && disabled) setArmed(false);

  useEffect(() => {
    if (armed) confirm.current?.focus();
    else if (returnFocus.current) resting.current?.focus();
    returnFocus.current = false;
  }, [armed]);

  const disarm = () => {
    returnFocus.current = true;
    setArmed(false);
  };

  if (!armed) {
    return (
      <button
        ref={resting}
        type="button"
        className={cx("jhp-btn", className)}
        disabled={disabled}
        onClick={() => setArmed(true)}
      >
        {children}
      </button>
    );
  }
  return (
    <span
      className={cx("jhp-confirm", className)}
      role="group"
      aria-labelledby={questionId}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // Stop here so an enclosing Dialog stays open.
        e.stopPropagation();
        disarm();
      }}
    >
      <span id={questionId} className="jhp-confirm__question">
        {question}
      </span>
      <button
        ref={confirm}
        type="button"
        className={cx("jhp-btn", tone === "danger" ? "jhp-btn--danger" : "jhp-btn--primary")}
        onClick={() => {
          disarm();
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="jhp-btn jhp-btn--ghost" onClick={disarm}>
        {cancelLabel}
      </button>
    </span>
  );
}

// --- StatusLine

export type Notice = {
  id: string;
  tone: Tone;
  text: string;
  // A second, quieter line kept apart from the headline text.
  detail?: string;
  action?: { label: string; onClick: () => void };
} & (
  | { onDismiss: () => void; dismissLabel: string }
  | { onDismiss?: undefined; dismissLabel?: undefined }
);

const TONE_ICON: Record<Tone, (props: { size: number }) => React.ReactElement> = {
  neutral: InfoIcon,
  info: InfoIcon,
  success: CheckCircleIcon,
  warning: WarningIcon,
  danger: WarningCircleIcon,
};

// One notice: icon, text, optional action, optional dismiss. Danger
// interrupts as an alert; every other tone is a polite status.
export function StatusLine({
  tone,
  text,
  detail,
  action,
  onDismiss,
  dismissLabel,
  className,
}: Notice & { className?: string }) {
  const ToneIcon = TONE_ICON[tone];
  return (
    <div
      className={cx("jhp-status", className)}
      data-tone={tone}
      role={tone === "danger" ? "alert" : "status"}
    >
      <ToneIcon size={18} />
      <span className="jhp-status__body">
        <span className="jhp-status__text">{text}</span>
        {detail && <span className="jhp-status__detail">{detail}</span>}
      </span>
      {action && (
        <button type="button" className="jhp-btn jhp-status__action" onClick={action.onClick}>
          {action.label}
        </button>
      )}
      {onDismiss && (
        <button
          type="button"
          className="jhp-status__dismiss"
          aria-label={dismissLabel}
          onClick={onDismiss}
        >
          <XIcon size={16} />
        </button>
      )}
    </div>
  );
}

export function StatusLines({ notices, className }: { notices: Notice[]; className?: string }) {
  if (notices.length === 0) return null;
  return (
    <div className={cx("jhp-status-list", className)}>
      {notices.map((notice) => (
        <StatusLine key={notice.id} {...notice} />
      ))}
    </div>
  );
}

// --- Buttons

export function Button({
  variant = "default",
  type = "button",
  className,
  ...props
}: {
  variant?: "default" | "primary" | "ghost" | "danger";
  className?: string;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      type={type}
      className={cx("jhp-btn", variant !== "default" && `jhp-btn--${variant}`, className)}
    />
  );
}

// An icon-only button. The label is its accessible name; the icon is decoration.
export function IconButton({
  label,
  children,
  type = "button",
  className,
  ...props
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children">) {
  return (
    <button
      {...props}
      type={type}
      aria-label={label}
      className={cx("jhp-btn jhp-btn--icon", className)}
    >
      {children}
    </button>
  );
}

// --- Field

// A labelled form control. The caller renders the control and spreads the
// props it is given, so the label, hint and error stay tied to it.
export function Field({
  label,
  hint,
  error,
  className,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  className?: string;
  children: (control: {
    id: string;
    "aria-describedby"?: string;
    "aria-invalid"?: true;
  }) => React.ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = cx(hint != null && hintId, error != null && errorId) || undefined;
  return (
    <div className={cx("jhp-field", className)}>
      <label className="jhp-field__label" htmlFor={id}>
        {label}
      </label>
      {hint != null && (
        <span className="jhp-field__hint" id={hintId}>
          {hint}
        </span>
      )}
      {children({
        id,
        "aria-describedby": describedBy,
        "aria-invalid": error != null ? true : undefined,
      })}
      {error != null && (
        <span className="jhp-field__error" id={errorId}>
          {error}
        </span>
      )}
    </div>
  );
}

// --- Badge

export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cx("jhp-badge", className)} data-tone={tone}>
      {children}
    </span>
  );
}

// --- Skeleton

// A loading placeholder: one status named by label, with shimmer lines that
// the theme's reduced-motion rule stops.
export function Skeleton({
  label,
  lines = 3,
  className,
}: {
  label: string;
  lines?: number;
  className?: string;
}) {
  return (
    <div className={cx("jhp-skeleton", className)} role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="jhp-skeleton__line" aria-hidden="true" />
      ))}
    </div>
  );
}

// --- Disclosure

export function Disclosure({
  summary,
  children,
  defaultOpen,
  className,
}: {
  summary: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  return (
    // defaultOpen sets the initial open attribute; a parent changing it re-applies it.
    <details className={cx("jhp-disclosure", className)} open={defaultOpen}>
      <summary className="jhp-disclosure__summary">{summary}</summary>
      {children}
    </details>
  );
}

// --- SegmentedControl

// A small set of mutually exclusive choices, built on native radios so the
// browser supplies arrow-key movement and form behaviour.
export function SegmentedControl<T extends string>({
  label,
  name,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  name: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div className={cx("jhp-segmented", className)} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label key={option.value} className="jhp-segmented__option">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

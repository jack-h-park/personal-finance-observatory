// Canonical source: workspace-governance/docs/ux/kit/react/ui.tsx
// The Studio kit's small UI primitives (D22), styled by docs/ux/kit/jhp-ui.css.
// Imports React only: labels come from the caller's copy catalog, icons are
// inline SVG. Started from WiseFrame's src/components/studio-ui/ui.tsx.
//
// ui-version: 5 (2026-12-26)
// Copies are compared byte for byte, so any change here makes every copy
// outdated; this line and the list below say what changed. jhp-ui.css carries
// the same version, and the two files move together.
//   5  No change here: jhp-ui.css sets the status line in the UI size (D32).
//   4  No change here: jhp-ui.css draws the drop-down select's chevron itself.
//   3  Compact size, ghost icon button, form-submit confirmation, rich status
//      text, disclosure id and variants, element children for Field,
//      standalone controls (D27).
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

// The compact size (D27): 32px, for secondary controls in dense rows and toolbars.
export type Size = "md" | "sm";

// A press on the confirm button this soon after arming is ignored, so a double
// click cannot arm and confirm at once.
const CONFIRM_GUARD_MS = 400;

// A held Enter or Space repeats its keydown, and each repeat would activate
// whichever button has focus: the confirm button right after arming, or the
// resting button again after a confirm. Cancelling the repeat stops that.
const ignoreKeyRepeat = (e: React.KeyboardEvent) => {
  if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
};

type ConfirmButtonProps = {
  children: React.ReactNode;
  question: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: Tone;
  disabled?: boolean;
  size?: Size;
  // While the action runs: the confirm button ignores presses but keeps focus
  // (aria-disabled), cancel and the resting button are disabled, and the
  // confirm button shows pendingLabel (when given), which a hidden status
  // inside the group announces.
  pending?: boolean;
  pendingLabel?: string;
  className?: string;
} & (
  | { submit?: false; onConfirm: () => void }
  // The armed confirm button is type="submit" and submits its form as the
  // submitter. pending is required: pass the form's pending state (React's
  // useFormStatus, or the app's own). From the form's submit event until
  // pending has risen and fallen, the confirm button ignores presses, so the
  // form cannot be submitted twice; then the group returns to rest. A
  // submission the browser blocks (constraint validation) fires no submit
  // event, so the person can fix the form and confirm again.
  | { submit: true; pending: boolean; onConfirm?: () => void }
);

// A button that asks once, in place, before it acts. The first click arms it;
// the armed group shows the question with confirm and cancel controls. It has
// no timer: it stays armed until the person confirms or cancels (guidelines §5).
// For every caller, a confirm press within 400 ms of arming, a multi-click and
// a repeated key are ignored.
export function ConfirmButton({
  children,
  question,
  confirmLabel,
  cancelLabel,
  onConfirm,
  submit = false,
  pending = false,
  pendingLabel,
  tone = "danger",
  disabled,
  size = "md",
  className,
}: ConfirmButtonProps) {
  const [armed, setArmed] = useState(false);
  // The form was submitted by this confirm button and has not finished.
  const [submitted, setSubmitted] = useState(false);
  const resting = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const armedAt = useRef(0);
  const wasPending = useRef(pending);
  const questionId = useId();
  const sm = size === "sm" && "jhp-btn--sm";
  const busy = pending || submitted;

  // Becoming disabled while armed disarms, and clears the submit latch so the
  // next arming does not come up busy.
  if (armed && disabled) {
    setArmed(false);
    setSubmitted(false);
  }

  useEffect(() => {
    if (armed) confirm.current?.focus();
    else if (returnFocus.current) resting.current?.focus();
    returnFocus.current = false;
  }, [armed]);

  const disarm = () => {
    returnFocus.current = true;
    setSubmitted(false);
    setArmed(false);
  };

  // Submit mode: latch on the form's submit event. It fires only once the
  // browser has accepted the submission, with the submitter already recorded.
  useEffect(() => {
    const form = armed && submit ? confirm.current?.form : null;
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => {
      if (e.submitter === confirm.current) setSubmitted(true);
    };
    form.addEventListener("submit", onSubmit);
    return () => form.removeEventListener("submit", onSubmit);
  }, [armed, submit]);

  // The action finished: back to rest, with focus on the resting button.
  useEffect(() => {
    if (wasPending.current && !pending && armed) disarm();
    wasPending.current = pending;
    // Runs on pending changes only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  if (!armed) {
    return (
      <button
        ref={resting}
        type="button"
        className={cx("jhp-btn", sm, className)}
        disabled={disabled || pending}
        onKeyDown={ignoreKeyRepeat}
        onClick={() => {
          armedAt.current = Date.now();
          // A fresh arming is never busy from an earlier submission.
          setSubmitted(false);
          setArmed(true);
        }}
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
        ignoreKeyRepeat(e);
        if (e.key !== "Escape") return;
        // Stop here so an enclosing Dialog stays open.
        e.stopPropagation();
        if (!pending) disarm();
      }}
    >
      <span id={questionId} className="jhp-confirm__question">
        {question}
      </span>
      <button
        ref={confirm}
        type={submit ? "submit" : "button"}
        className={cx("jhp-btn", tone === "danger" ? "jhp-btn--danger" : "jhp-btn--primary", sm)}
        // aria-disabled rather than disabled, so focus stays on the button.
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        onClick={(e) => {
          if (busy || e.detail > 1 || Date.now() - armedAt.current < CONFIRM_GUARD_MS) {
            // Also keeps a submit button from submitting.
            e.preventDefault();
            return;
          }
          if (!submit) disarm();
          onConfirm?.();
        }}
      >
        {busy && pendingLabel ? pendingLabel : confirmLabel}
      </button>
      <button type="button" className={cx("jhp-btn jhp-btn--ghost", sm)} disabled={pending} onClick={disarm}>
        {cancelLabel}
      </button>
      {/* Present from arming, so the switch to pendingLabel is announced. */}
      <span className="jhp-confirm__status" role="status">
        {busy && pendingLabel ? pendingLabel : null}
      </span>
    </span>
  );
}

// --- StatusLine

export type Notice = {
  id: string;
  tone: Tone;
  // Text or rich content: a list of form errors, a link inside the notice.
  text: React.ReactNode;
  // A second, quieter line kept apart from the headline text.
  detail?: React.ReactNode;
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
        {detail != null && detail !== false && detail !== "" && (
          <span className="jhp-status__detail">{detail}</span>
        )}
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

// size="sm" adds the 32px compact modifier; the 44px default is unchanged.
export function Button({
  variant = "default",
  size = "md",
  type = "button",
  className,
  ...props
}: {
  variant?: "default" | "primary" | "ghost" | "danger";
  size?: Size;
  className?: string;
  ref?: React.Ref<HTMLButtonElement>;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      type={type}
      className={cx(
        "jhp-btn",
        variant !== "default" && `jhp-btn--${variant}`,
        size === "sm" && "jhp-btn--sm",
        className,
      )}
    />
  );
}

// An icon-only button. The label is its accessible name; the icon is decoration.
export function IconButton({
  label,
  children,
  variant = "default",
  size = "md",
  type = "button",
  className,
  ...props
}: {
  label: string;
  children: React.ReactNode;
  variant?: "default" | "ghost";
  size?: Size;
  className?: string;
  ref?: React.Ref<HTMLButtonElement>;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children">) {
  return (
    <button
      {...props}
      type={type}
      aria-label={label}
      className={cx(
        "jhp-btn jhp-btn--icon",
        variant === "ghost" && "jhp-btn--ghost",
        size === "sm" && "jhp-btn--sm",
        className,
      )}
    >
      {children}
    </button>
  );
}

// --- Field

export type FieldControl = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
};

// A labelled form control, so the label, hint and error stay tied to it. The
// children are either a render prop that spreads the props it is given, or a
// single control element, which Field clones with them. The element form works
// from a server component, which cannot pass a function to this client module.
// An element that has its own id keeps it, and the label points at it; its own
// aria-describedby is kept ahead of the hint and error.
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
  children:
    | ((control: FieldControl) => React.ReactNode)
    | React.ReactElement<{ id?: string; "aria-describedby"?: string }>;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = cx(hint != null && hintId, error != null && errorId) || undefined;
  const invalid = error != null ? true : undefined;
  let controlId = id;
  let control: React.ReactNode;
  if (typeof children === "function") {
    control = children({ id, "aria-describedby": describedBy, "aria-invalid": invalid });
  } else {
    const own = children.props;
    controlId = own.id ?? id;
    control = React.cloneElement(children, {
      id: controlId,
      "aria-describedby": cx(own["aria-describedby"], describedBy) || undefined,
      ...(invalid ? { "aria-invalid": invalid } : {}),
    } as Partial<FieldControl>);
  }
  return (
    <div className={cx("jhp-field", className)}>
      <label className="jhp-field__label" htmlFor={controlId}>
        {label}
      </label>
      {hint != null && (
        <span className="jhp-field__hint" id={hintId}>
          {hint}
        </span>
      )}
      {control}
      {error != null && (
        <span className="jhp-field__error" id={errorId}>
          {error}
        </span>
      )}
    </div>
  );
}

// --- Standalone controls

// A text input, select or textarea outside a Field, or inside one as its
// element child. Each renders .jhp-input (plus .jhp-input--sm for the compact
// size) and forwards every native attribute except the native size, which the
// kit's size replaces (set a width in CSS instead). Input is for text-like
// types; a checkbox is a Check.
export function Input({
  size = "md",
  className,
  ...props
}: {
  size?: Size;
  className?: string;
  ref?: React.Ref<HTMLInputElement>;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "size">) {
  return (
    <input {...props} className={cx("jhp-input", size === "sm" && "jhp-input--sm", className)} />
  );
}

export function Select({
  size = "md",
  className,
  ...props
}: {
  size?: Size;
  className?: string;
  ref?: React.Ref<HTMLSelectElement>;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size">) {
  return (
    <select {...props} className={cx("jhp-input", size === "sm" && "jhp-input--sm", className)} />
  );
}

export function Textarea({
  size = "md",
  className,
  ...props
}: {
  size?: Size;
  className?: string;
  ref?: React.Ref<HTMLTextAreaElement>;
} & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cx("jhp-input", size === "sm" && "jhp-input--sm", className)}
    />
  );
}

// A checkbox with its label: the label wraps the input, so a click on the text
// toggles it. className goes on the label; every other prop on the input.
export function Check({
  label,
  className,
  ...props
}: {
  label: React.ReactNode;
  className?: string;
  ref?: React.Ref<HTMLInputElement>;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "children">) {
  return (
    <label className={cx("jhp-check", className)}>
      <input {...props} type="checkbox" />
      {label}
    </label>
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

// variant "boxed" is a bordered panel with no rule above; "inline" sits inside
// text or a card body, with no rule and a 24px summary in the surrounding type.
// id goes on the <details>, for a hash target.
export function Disclosure({
  summary,
  children,
  defaultOpen,
  id,
  variant = "default",
  className,
}: {
  summary: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
  id?: string;
  variant?: "default" | "boxed" | "inline";
  className?: string;
}) {
  return (
    // defaultOpen sets the initial open attribute; a parent changing it re-applies it.
    <details
      id={id}
      className={cx(
        "jhp-disclosure",
        variant !== "default" && `jhp-disclosure--${variant}`,
        className,
      )}
      open={defaultOpen}
    >
      <summary className="jhp-disclosure__summary">{summary}</summary>
      {children}
    </details>
  );
}

// --- SegmentedControl

// A small set of mutually exclusive choices, built on native radios so the
// browser supplies arrow-key movement and form behaviour. A choice that lives
// in the URL uses the link form instead: .jhp-segmented__link in jhp-ui.css,
// on the router's own link element.
export function SegmentedControl<T extends string>({
  label,
  name,
  options,
  value,
  onChange,
  size = "md",
  className,
}: {
  label: string;
  name: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  size?: Size;
  className?: string;
}) {
  return (
    <div
      className={cx("jhp-segmented", size === "sm" && "jhp-segmented--sm", className)}
      role="radiogroup"
      aria-label={label}
    >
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

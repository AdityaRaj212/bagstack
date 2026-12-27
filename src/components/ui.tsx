'use client';

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, MoreHorizontal, X } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { formatIndianNumberString } from '@/lib/amount-evaluator';
import { formatMonthYear, toMonthKey } from '@/lib/date';
import { RollContext, useSlider } from './motion';

/* ---------- Escape ---------- */

/** Open layers, oldest first. Escape closes only the newest, so a menu inside a dialog never takes the dialog with it. */
const layers: Array<{ current: () => void }> = [];

export function useEscape(active: boolean, onEscape: () => void) {
  const latest = useRef(onEscape);
  useEffect(() => { latest.current = onEscape; });
  useEffect(() => {
    if (!active) return;
    layers.push(latest);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || layers[layers.length - 1] !== latest) return;
      event.preventDefault();
      // The other open layers listen on window as well
      event.stopImmediatePropagation();
      latest.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      layers.splice(layers.lastIndexOf(latest), 1);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [active]);
}

/** Calls `onOutside` on a press outside every given element. */
export function useOutsidePress(active: boolean, refs: Array<React.RefObject<HTMLElement | null>>, onOutside: () => void) {
  const latest = useRef({ refs, onOutside });
  useEffect(() => { latest.current = { refs, onOutside }; });
  useEffect(() => {
    if (!active) return;
    const onPress = (event: PointerEvent) => {
      const { refs: inside, onOutside: close } = latest.current;
      if (!inside.some(ref => ref.current?.contains(event.target as Node))) close();
    };
    document.addEventListener('pointerdown', onPress);
    return () => document.removeEventListener('pointerdown', onPress);
  }, [active]);
}

/* ---------- Page structure ---------- */

export const PageHeader: React.FC<{ title: string; description?: React.ReactNode; children?: React.ReactNode }> = ({ title, description, children }) => (
  <header className="page-header">
    <div>
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
    {children && <div className="cluster">{children}</div>}
  </header>
);

export const Panel: React.FC<{
  title?: React.ReactNode;
  note?: React.ReactNode;
  action?: React.ReactNode;
  /** Rows and tables run edge to edge; other content gets padding. */
  flush?: boolean;
  className?: string;
  children?: React.ReactNode;
}> = ({ title, note, action, flush = false, className = '', children }) => (
  <section className={`panel ${className}`}>
    {(title || action) && (
      <div className="panel-head">
        <div>
          {title && <h2>{title}</h2>}
          {note && <div className="panel-note">{note}</div>}
        </div>
        {action}
      </div>
    )}
    {flush ? children : <div className="panel-body" style={title || action ? undefined : { paddingTop: '1.125rem' }}>{children}</div>}
  </section>
);

export const Figures: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <RollContext value={true}><dl className="figures">{children}</dl></RollContext>
);

export const Figure: React.FC<{ label: React.ReactNode; note?: React.ReactNode; children: React.ReactNode }> = ({ label, note, children }) => (
  <div className="figure">
    <dt>{label}</dt>
    <dd className="num">
      {children}
      {note && <RollContext value={false}><div className="figure-note">{note}</div></RollContext>}
    </dd>
  </div>
);

export const EmptyState: React.FC<{ title: string; children?: React.ReactNode; action?: React.ReactNode }> = ({ title, children, action }) => (
  <div className="empty">
    <h3>{title}</h3>
    {children && <p>{children}</p>}
    {action && <div className="cluster">{action}</div>}
  </div>
);

export const Skeleton: React.FC<{ height?: number | string; width?: number | string }> = ({ height = 14, width = '100%' }) => (
  <div className="skeleton" style={{ height, width }} />
);

/** Holds a page's shape while its data loads. `label` is what a screen reader announces. */
export const PageSkeleton: React.FC<{ label: string; rows?: number }> = ({ label, rows = 6 }) => (
  <div role="status" className="stack">
    <span className="sr-only">{label}</span>
    <Skeleton height={26} width={180} />
    <Skeleton height={86} />
    <div className="panel" style={{ padding: '1.125rem' }}>
      <div className="stack">
        {Array.from({ length: rows }, (_, index) => <Skeleton key={index} width={`${92 - (index % 3) * 14}%`} />)}
      </div>
    </div>
  </div>
);

/** A whole page that could not load. `what` starts the sentence, e.g. "Your budgets". */
export const LoadFailed: React.FC<{ what: string }> = ({ what }) => {
  const { triggerRefresh } = useApp();
  return (
    <Panel flush>
      <EmptyState title={`${what} didn’t load`} action={<button type="button" className="btn-secondary" onClick={triggerRefresh}>Try again</button>}>
        Check your connection. Your records are not affected.
      </EmptyState>
    </Panel>
  );
};

const NOTICE_ICONS = { info: Info, warning: AlertTriangle, danger: AlertTriangle, success: CheckCircle2, plain: Info };

export const Notice: React.FC<{ tone?: keyof typeof NOTICE_ICONS; title?: React.ReactNode; children?: React.ReactNode; role?: string }> = ({ tone = 'plain', title, children, role }) => {
  const Icon = NOTICE_ICONS[tone];
  return (
    <div className={`notice notice-${tone}`} role={role}>
      <Icon size={16} aria-hidden />
      <div>
        {title && <strong>{title}</strong>}
        {title && children ? <div>{children}</div> : children}
      </div>
    </div>
  );
};

/** The colour a user gave a category or an account. It only ever appears as a small mark, never as text. */
export const Dot: React.FC<{ color?: string | null }> = ({ color }) => (
  <span className="dot" aria-hidden style={color ? ({ '--dot': color } as React.CSSProperties) : undefined} />
);

/** A day drawn like a tear-off calendar leaf. The text beside it says the same in words. `date` is YYYY-MM-DD. */
export const DateTile: React.FC<{ date?: string | null; due?: boolean }> = ({ date, due = false }) => {
  const [, month, day] = (date || '').split('-').map(Number);
  return (
    <span className={`date-tile ${due ? 'date-tile-due' : ''}`} aria-hidden>
      <span>{month ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1] : '–'}</span>
      <b>{day || '–'}</b>
    </span>
  );
};

/* ---------- Controls ---------- */

export function Segmented<T extends string>({ label, value, options, onChange, block = false }: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: React.ReactNode }>;
  onChange: (value: T) => void;
  block?: boolean;
}) {
  const { box, style } = useSlider<HTMLDivElement>('button[aria-pressed="true"]', value);
  return (
    <div ref={box} role="group" aria-label={label} className={`segmented ${block ? 'segmented-block' : ''} ${style ? 'has-thumb' : ''}`}>
      {style && <span className="thumb" aria-hidden style={style} />}
      {options.map(option => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Steps through months given as YYYY-MM. An empty value is all time. */
export const MonthStepper: React.FC<{ value: string; onChange: (month: string) => void; label?: string }> = ({ value, onChange, label = 'Month' }) => {
  const thisMonth = toMonthKey(new Date());
  const step = (by: number) => {
    const [year, month] = (value || thisMonth).split('-').map(Number);
    onChange(toMonthKey(new Date(year, month - 1 + by, 1)));
  };
  return (
    <div role="group" aria-label={label} className="cluster" style={{ gap: '0.125rem', flexWrap: 'nowrap' }}>
      <button type="button" className="btn-icon" onClick={() => step(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button>
      <span className="strong num" aria-live="polite" style={{ minWidth: '5.25rem', textAlign: 'center' }}>{value ? formatMonthYear(value) : 'All time'}</span>
      <button type="button" className="btn-icon" onClick={() => step(1)} aria-label="Next month"><ChevronRight size={18} /></button>
      {value !== thisMonth && <button type="button" className="btn-ghost btn-sm" onClick={() => onChange(thisMonth)}>This month</button>}
    </div>
  );
};

/** A label tied to its control. The child gets the id unless it already has one. */
export const Field: React.FC<{
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactElement<{ id?: string }>;
}> = ({ label, hint, error, action, children }) => {
  const generated = useId();
  const id = children.props.id ?? generated;
  return (
    <div className="form-group">
      <div className="spread">
        <label className="form-label" htmlFor={id}>{label}</label>
        {action}
      </div>
      {React.cloneElement(children, { id })}
      {error ? <div className="form-error" role="alert">{error}</div> : hint ? <div className="form-hint">{hint}</div> : null}
    </div>
  );
};

/** An amount typed in major units, e.g. rupees, grouped the Indian way while typing. */
export const MoneyInput: React.FC<Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size' | 'onChange' | 'value'> & {
  value: string;
  onValue: (value: string) => void;
  symbol?: string;
  large?: boolean;
}> = ({ value, onValue, symbol = '₹', large = false, ...props }) => (
  <div className={`input-money ${large ? 'input-money-lg' : ''}`}>
    <span aria-hidden>{symbol}</span>
    <input type="text" inputMode="decimal" autoComplete="off" placeholder="0" value={value} onChange={event => onValue(formatIndianNumberString(event.target.value))} {...props} />
  </div>
);

export const Meter: React.FC<{ percent: number; tone?: 'default' | 'good' | 'warning' | 'danger'; label: string; /** A tick to compare against, in percent. */ marker?: number; /** A category's own colour, when bars stand for categories. */ color?: string }> = ({ percent, tone = 'default', label, marker, color }) => {
  const safe = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const bar = (
    <div className={`meter meter-${tone}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(safe)}>
      <span style={{ width: `${safe}%`, ...(color ? { background: `color-mix(in oklab, ${color} 86%, var(--text-muted))` } : {}) }} />
    </div>
  );
  return marker === undefined ? bar : <div className="meter-marked">{bar}<i aria-hidden style={{ left: `${marker}%` }} /></div>;
};

/**
 * A panel tied to `anchor`, drawn above everything so that a scrolling dialog can't cut it off.
 * Render it only while it is open. Focus is left to the caller.
 */
export const Popover: React.FC<{
  anchor: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  align?: 'start' | 'end';
  /** At least as wide as the anchor. */
  matchWidth?: boolean;
  className?: string;
  children: React.ReactNode;
} & Pick<React.HTMLAttributes<HTMLDivElement>, 'role' | 'aria-label' | 'onKeyDown' | 'id'>> = ({ anchor, onClose, align = 'start', matchWidth = false, className = '', children, ...rest }) => {
  const panel = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ top: 0, left: 0, visibility: 'hidden' });

  useEscape(true, onClose);
  useOutsidePress(true, [anchor, panel], onClose);

  useLayoutEffect(() => {
    const place = () => {
      if (!anchor.current || !panel.current) return;
      const box = anchor.current.getBoundingClientRect();
      const { clientWidth: width, clientHeight: height } = document.documentElement;
      const below = height - box.bottom - 12;
      const above = box.top - 12;
      const up = below < Math.min(panel.current.scrollHeight, 320) && above > below;
      const wide = Math.max(panel.current.offsetWidth, matchWidth ? box.width : 0);
      const left = align === 'end' ? box.right - wide : box.left;
      setStyle({
        left: Math.max(8, Math.min(left, width - wide - 8)),
        minWidth: matchWidth ? box.width : undefined,
        maxHeight: up ? above : below,
        ...(up ? { bottom: height - box.top + 4 } : { top: box.bottom + 4 }),
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [anchor, align, matchWidth]);

  return createPortal(
    <div ref={panel} className={`popover ${className}`} style={style} {...rest}>{children}</div>,
    document.body
  );
};

export interface MenuItem {
  label: string;
  icon?: React.ComponentType<{ size?: number }>;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** The secondary actions of a row, behind one button. */
export const RowMenu: React.FC<{ label: string; items: MenuItem[] }> = ({ label, items }) => {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') return close();
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) % buttons.length]?.focus();
  };

  return (
    <>
      <button ref={button} type="button" className="btn-icon" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <Popover anchor={button} onClose={close} align="end" className="menu" role="menu" aria-label={label} onKeyDown={onKeyDown}>
          <MenuItems items={items} onChosen={close} />
        </Popover>
      )}
    </>
  );
};

const MenuItems: React.FC<{ items: MenuItem[]; onChosen: () => void }> = ({ items, onChosen }) => {
  const list = useRef<HTMLDivElement>(null);
  // A frame later: the popover is hidden until it is placed, and a hidden button can't take focus
  useEffect(() => {
    const frame = requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div ref={list}>
      {items.map(({ label, icon: Icon, onSelect, danger, disabled }) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          disabled={disabled}
          className={`menu-item ${danger ? 'menu-item-danger' : ''}`}
          onClick={() => { onChosen(); onSelect(); }}
        >
          {Icon && <Icon size={16} />}
          {label}
        </button>
      ))}
    </div>
  );
};

/* ---------- Dialog ---------- */

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

let openDialogs = 0;

/** Render it only while it is open. Focus stays inside and goes back to where it was on closing. */
export const Modal: React.FC<{
  title: React.ReactNode;
  description?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** While true it can't be closed: a request is on its way. */
  busy?: boolean;
  role?: 'dialog' | 'alertdialog';
  onClose: () => void;
  footer?: React.ReactNode;
  /** When given, the whole dialog is a form, so Enter submits and the footer's submit button works. */
  onSubmit?: (event: React.FormEvent<HTMLFormElement>) => void;
  /** Replaces the title bar, e.g. with a search field. `title` is still announced. */
  header?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ title, description, size = 'md', busy = false, role = 'dialog', onClose, footer, onSubmit, header, children }) => {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const pressedOutside = useRef(false);

  useEscape(true, () => { if (!busy) onClose(); });

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // A field with autoFocus already has it
    if (!dialog.current?.contains(before)) dialog.current?.focus({ preventScroll: true });
    openDialogs += 1;
    document.body.style.overflow = 'hidden';
    return () => {
      openDialogs -= 1;
      if (openDialogs === 0) document.body.style.overflow = '';
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const keepFocusInside = (event: React.KeyboardEvent) => {
    if (event.key !== 'Tab' || !dialog.current) return;
    const items = Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(item => item.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  if (typeof document === 'undefined') return null;

  const content = (
    <>
      {header ?? (
        <div className="modal-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button type="button" className="btn-icon" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={18} />
          </button>
        </div>
      )}
      <div className="modal-body" style={header ? { padding: 0 } : undefined}>{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </>
  );

  return createPortal(
    <div
      className="modal-overlay"
      // Closing needs the press and the release outside, so selecting text past the edge doesn't lose a form
      onPointerDown={event => { pressedOutside.current = event.target === event.currentTarget; }}
      onClick={event => { if (event.target === event.currentTarget && pressedOutside.current && !busy) onClose(); }}
    >
      <div
        ref={dialog}
        role={role}
        aria-modal="true"
        aria-labelledby={header ? undefined : titleId}
        aria-label={header && typeof title === 'string' ? title : undefined}
        tabIndex={-1}
        className={`modal-content modal-${size}`}
        onKeyDown={keepFocusInside}
      >
        {onSubmit ? <form onSubmit={onSubmit} style={{ display: 'contents' }}>{content}</form> : content}
      </div>
    </div>,
    document.body
  );
};

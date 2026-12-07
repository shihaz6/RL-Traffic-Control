import React, { useEffect, useId, useRef, useState } from 'react';
import { APP_COLORS, APP_NAMES, C } from './tokens';

/* ============================== Icons ============================== */
export const ICONS: Record<string, string> = {
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8 5h3v14H8zM13 5h3v14h-3z',
  reset: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  compare: 'M9 4H5v16h4M15 4h4v16h-4M12 3v18',
  clock: 'M12 7v5l3 2M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  alert: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  info: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 11v5M12 8v.5',
  chevron: 'M6 9l6 6 6-6',
  down: 'M12 5v14M6 13l6 6 6-6',
  up: 'M12 19V5M6 11l6-6 6 6',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 5v4M7 15v4',
  close: 'M6 6l12 12M18 6L6 18',
  hand: 'M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 10V5a1.5 1.5 0 0 1 3 0v6M14 10V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-1a5 5 0 0 1-4-2l-3-4.5a1.5 1.5 0 0 1 2.4-1.8L8 15',
  signal: 'M8 3h8v18H8zM12 7.5v.01M12 12v.01M12 16.5v.01',
  gauge: 'M4 18a8 8 0 1 1 16 0M12 18l4-6',
  layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5',
  users: 'M3 19v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1M9 3.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M17 4a3 3 0 0 1 0 6M21 18a4 4 0 0 0-3-3.9',
  flag: 'M5 21V4M5 4h12l-2 4 2 4H5',
  cpu: 'M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
  table: 'M4 5h16v14H4zM4 10h16M10 5v14',
  palette: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2s0-2.5 1.5-2.5H17a4 4 0 0 0 4-4C21 6.5 17 3 12 3',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5H5V6h5',
};
export function Icon({ name, size = 20, className = '', strokeWidth = 1.75 }: { name: string; size?: number; className?: string; strokeWidth?: number }) {
  const filled = name === 'play' || name === 'pause';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={filled ? 0 : strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

/* ============================== Logo ============================== */
/** Four-way crossing; the centre node is the "smart" part. `accent` colours the node, `color` the arms. */
export function LogoMark({ size = 32, color = C.ink, accent = C.accent, tile = false }: { size?: number; color?: string; accent?: string; tile?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-label="CrossWise mark" role="img">
      {tile && <rect width="32" height="32" rx="8" fill="#0B1220" />}
      <g fill={color}>
        <rect x="12.5" y="3.5" width="7" height="8" rx="2" />
        <rect x="12.5" y="20.5" width="7" height="8" rx="2" />
        <rect x="3.5" y="12.5" width="8" height="7" rx="2" />
        <rect x="20.5" y="12.5" width="8" height="7" rx="2" />
      </g>
      <circle cx="16" cy="16" r="3.4" fill={accent} />
    </svg>
  );
}
export function Wordmark({ color = C.ink, size = 22, weight2 = 700 }: { color?: string; size?: number; weight2?: number }) {
  return (
    <span style={{ color, fontSize: size, lineHeight: 1, letterSpacing: '-0.035em', fontWeight: 500 }}>
      Cross<span style={{ fontWeight: weight2 }}>Wise</span>
    </span>
  );
}
export function Logo({ size = 32, tagline = false, color = C.ink, accent = C.accent, taglineColor = C.muted }: { size?: number; tagline?: boolean; color?: string; accent?: string; taglineColor?: string }) {
  return (
    <div className="flex items-center gap-3">
      <LogoMark size={size} color={color} accent={accent} />
      <div className="flex flex-col gap-[3px]">
        <Wordmark size={size * 0.72} color={color} />
        {tagline && <span style={{ color: taglineColor, fontSize: Math.max(11, size * 0.34), lineHeight: 1.1 }}>Traffic lights that learn.</span>}
      </div>
    </div>
  );
}

/* ============================== Buttons ============================== */
type FS = 'hover' | 'focus' | 'active' | undefined;
const fs = (s: FS) => (s ? ` is-${s}` : '');
export function Button({ variant = 'secondary', size, icon, force, children, className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'icon'; size?: 'sm'; icon?: string; force?: FS }) {
  const iconOnly = variant === 'icon';
  return (
    <button {...p} className={`btn ${iconOnly ? 'btn-secondary btn-icon' : 'btn-' + variant} ${size === 'sm' ? 'btn-sm' : ''}${fs(force)} ${className}`}>
      {icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}
      {children}
    </button>
  );
}

export function Segmented<T extends string | number>({ options, value, onChange, label, force, className = '' }: { options: { value: T; label: React.ReactNode; disabled?: boolean }[]; value: T; onChange?: (v: T) => void; label: string; force?: FS; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={`seg ${className}`}>
      {options.map((o, i) => (
        <button key={String(o.value)} role="radio" aria-checked={o.value === value} disabled={o.disabled} onClick={() => onChange?.(o.value)} className={force && o.value !== value && i === 1 ? `is-${force}` : ''}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, className = '', right }: { label?: string; children: React.ReactNode; className?: string; right?: React.ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      {label && (
        <div className="flex items-center justify-between">
          <span className="lbl">{label}</span>
          {right}
        </div>
      )}
      {children}
    </div>
  );
}

export interface Opt { value: string; label: string; hint?: string; disabled?: boolean; disabledReason?: string }
export function Select({ label, options, value, onChange, disabled, force, className = '' }: { label: string; options: Opt[]; value: string; onChange?: (v: string) => void; disabled?: boolean; force?: FS; className?: string }) {
  const [open, setOpen] = useState(false);
  const [act, setAct] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const cur = options.find((o) => o.value === value);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const pick = (o: Opt) => { if (o.disabled) return; onChange?.(o.value); setOpen(false); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) { setOpen(true); setAct(options.findIndex((o) => o.value === value)); } else setAct((a) => (a + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); pick(options[act]); }
    else if (e.key === 'Escape') setOpen(false);
  };
  return (
    <div ref={ref} className={`relative flex min-w-0 flex-col gap-1.5 ${className}`}>
      <span className="lbl" id={id}>{label}</span>
      <button type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-labelledby={id} onClick={() => setOpen(!open)} onKeyDown={onKey} className={`field${fs(force)}`}>
        <span className="min-w-0 flex-1 truncate">{cur?.label}</span>
        {cur?.hint && <span className="num hidden text-small text-muted xl:inline">{cur.hint}</span>}
        <Icon name="chevron" size={16} className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul role="listbox" className="listbox" aria-labelledby={id} style={{ top: 'calc(100% + 6px)', marginTop: 0 }}>
          {options.map((o, i) => (
            <li key={o.value} role="option" aria-selected={o.value === value} aria-disabled={o.disabled} data-active={i === act} onMouseEnter={() => setAct(i)} onClick={() => pick(o)} className="opt" title={o.disabled ? o.disabledReason : undefined}>
              <span className="flex flex-col">
                <span>{o.label}</span>
                {o.disabled && o.disabledReason && <span className="text-small text-muted">{o.disabledReason}</span>}
              </span>
              {o.hint && <span className="num text-small text-muted">{o.hint}</span>}
              {o.value === value && <Icon name="check" size={16} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Slider({ label, min, max, step = 1, value, onChange, format, force, disabled, className = '' }: { label: string; min: number; max: number; step?: number; value: number; onChange?: (v: number) => void; format?: (v: number) => string; force?: FS; disabled?: boolean; className?: string }) {
  const p = ((value - min) / (max - min)) * 100;
  return (
    <Field label={label} className={className} right={<span className="num text-body font-semibold text-ink">{format ? format(value) : value}</span>}>
      <input type="range" aria-label={label} className={`slider${fs(force)}`} min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange?.(+e.target.value)} style={{ ['--p' as string]: p + '%' }} />
    </Field>
  );
}

export function Toggle({ checked, onChange, label, sub, disabled, force }: { checked: boolean; onChange?: (v: boolean) => void; label: string; sub?: string; disabled?: boolean; force?: FS }) {
  return (
    <label className={`flex min-h-11 cursor-pointer items-center gap-3 ${disabled ? 'opacity-50' : ''}`}>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange?.(!checked)} className={`toggle${fs(force)}`} />
      <span className="flex flex-col">
        <span className="text-body font-semibold text-ink">{label}</span>
        {sub && <span className="text-small text-muted">{sub}</span>}
      </span>
    </label>
  );
}

export function TextField({ label, value, onChange, force, disabled, className = '', suffix, ...rest }: { label: string; value: string | number; onChange?: (v: string) => void; force?: FS; disabled?: boolean; className?: string; suffix?: React.ReactNode } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  return (
    <Field label={label} className={className}>
      <div className={`field${fs(force)} ${disabled ? 'is-disabled' : ''}`}>
        <input aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange?.(e.target.value)} {...rest} />
        {suffix}
      </div>
    </Field>
  );
}

export function Chip({ tone = 'default', icon, dot, children }: { tone?: 'default' | 'success' | 'danger' | 'warning' | 'accent' | 'muted'; icon?: string; dot?: boolean; children: React.ReactNode }) {
  return (
    <span className={`chip ${tone === 'default' ? '' : 'chip-' + tone}`}>
      {dot && <span className="size-2 rounded-full bg-current" />}
      {icon && <Icon name={icon} size={16} />}
      {children}
    </span>
  );
}

/* ============================== Signal head / queue badge ============================== */
export type Sig = 'red' | 'amber' | 'green' | 'off';
export function SignalHead({ state, size = 1, label, color }: { state: Sig; size?: number; label?: string; color?: string }) {
  const lamps: [Sig, string][] = [['red', C.sigRed], ['amber', C.sigAmber], ['green', C.sigGreen]];
  return (
    <div className="inline-flex flex-col items-center gap-1.5" role="img" aria-label={`Signal ${label ?? ''} ${state}`}>
      <div className="flex flex-col gap-[5px] rounded-[6px] border border-line-strong bg-[#0A0F1C] p-[5px]" style={{ transform: `scale(${size})`, transformOrigin: 'top center', marginBottom: (size - 1) * 52 }}>
        {lamps.map(([k, col]) => (
          <span key={k} className="size-[12px] rounded-full" style={{ background: state === k ? col : C.sigOff, boxShadow: state === k ? `0 0 0 3px ${col}33` : undefined }} />
        ))}
      </div>
      {label && <span className="grid size-5 place-items-center rounded-full text-[11px] font-bold text-[#06101f]" style={{ background: color }}>{label}</span>}
    </div>
  );
}

export function QueueBadge({ ap, count, state, secs, overload, size = 'md' }: { ap: number; count: number; state: Sig; secs?: string; overload?: boolean; size?: 'sm' | 'md' | 'lg' }) {
  const col = APP_COLORS[ap];
  const sigCol = state === 'green' ? C.sigGreen : state === 'amber' ? C.sigAmber : C.sigRed;
  const big = size === 'lg';
  return (
    <div className={`inline-flex items-center gap-3 rounded-xl border bg-surface/95 ${big ? 'p-3 pr-4' : 'p-2.5 pr-3'}`} style={{ borderColor: overload ? C.warning : col, boxShadow: overload ? `0 0 0 3px ${C.warning}22` : undefined }}>
      <span className={`grid place-items-center rounded-lg font-bold text-[#06101f] ${big ? 'size-11 text-panel' : 'size-9 text-body'}`} style={{ background: col }}>{APP_NAMES[ap]}</span>
      <div className="flex flex-col">
        <div className="flex items-baseline gap-1.5">
          <span className={`num font-bold leading-none ${big ? 'text-stat' : 'text-[26px]'}`} style={{ color: col }}>{count}</span>
          <span className="text-small text-muted">waiting</span>
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-small font-semibold text-ink-2">
          <span className="size-2 rounded-full" style={{ background: sigCol }} />
          <span className="uppercase tracking-wider">{state}</span>
          {secs && <span className="num text-ink">{secs}</span>}
          {overload && <span className="ml-1 flex items-center gap-1 text-warning"><Icon name="alert" size={13} />Queue growing</span>}
        </div>
      </div>
    </div>
  );
}

export function LegendItem({ color, label, value, shape = 'line', muted }: { color: string; label: string; value?: React.ReactNode; shape?: 'line' | 'dash' | 'dot' | 'square'; muted?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 text-small">
      {shape === 'line' && <span className="h-[3px] w-4 rounded" style={{ background: color }} />}
      {shape === 'dash' && <span className="h-[3px] w-4" style={{ background: `repeating-linear-gradient(90deg,${color} 0 4px,transparent 4px 7px)` }} />}
      {shape === 'dot' && <span className="size-2.5 rounded-full" style={{ background: color }} />}
      {shape === 'square' && <span className="size-2.5 rounded-[3px]" style={{ background: color }} />}
      <span className={muted ? 'text-muted' : 'text-ink-2'}>{label}</span>
      {value !== undefined && <span className="num font-semibold text-ink">{value}</span>}
    </span>
  );
}

/* ============================== Cards ============================== */
export function StatCard({ label, value, unit, sub, tone = 'default', size = 'md', icon, className = '' }: { label: string; value: React.ReactNode; unit?: string; sub?: React.ReactNode; tone?: 'default' | 'accent' | 'danger' | 'success'; size?: 'sm' | 'md' | 'lg'; icon?: string; className?: string }) {
  const col = tone === 'accent' ? '#9dbcff' : tone === 'danger' ? C.danger : tone === 'success' ? C.success : C.ink;
  return (
    <div className={`panel flex min-w-0 flex-col justify-between gap-2 ${size === 'sm' ? 'p-3' : 'p-4'} ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="lbl truncate">{label}</span>
        {icon && <Icon name={icon} size={16} className="shrink-0 text-muted" />}
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className={`num font-semibold ${size === 'lg' ? 'text-hero' : size === 'sm' ? 'text-[24px] leading-7' : 'text-stat'}`} style={{ color: col }}>{value}</span>
        {unit && <span className="num text-body text-muted">{unit}</span>}
      </div>
      {sub !== undefined && <div className="min-h-4 truncate text-small text-muted">{sub}</div>}
    </div>
  );
}

export function ChartCard({ title, unit, legend, children }: { title: string; unit?: string; legend?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="panel flex min-w-0 flex-col gap-3 p-4">
      <header className="flex items-baseline justify-between gap-2">
        <h3 className="text-panel font-semibold text-ink">{title}</h3>
        {unit && <span className="lbl">{unit}</span>}
      </header>
      {legend && <div className="flex flex-wrap gap-x-4 gap-y-1.5">{legend}</div>}
      {children}
    </section>
  );
}

export function ErrorBanner({ tone = 'danger', title, children, action }: { tone?: 'danger' | 'warning' | 'info'; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  const col = tone === 'danger' ? C.danger : tone === 'warning' ? C.warning : C.accent;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-xl border p-4" style={{ borderColor: col + '66', background: col + '14' }}>
      <Icon name={tone === 'info' ? 'info' : 'alert'} size={20} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1" style={{ color: col }}>
        <div className="text-body font-semibold">{title}</div>
        {children && <div className="mt-0.5 text-body text-ink-2">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Tooltip({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <span className="tip">
      {children}
      <span role="tooltip" className="tip-bubble">{text}</span>
    </span>
  );
}

export function TabBar({ tabs, value, onChange }: { tabs: { id: string; label: string; icon?: string }[]; value: string; onChange?: (id: string) => void }) {
  return (
    <div role="tablist" className="flex items-stretch">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} className="tab flex items-center gap-2" onClick={() => onChange?.(t.id)}>
          {t.icon && <Icon name={t.icon} size={16} />}
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function BottomSheet({ open, onClose, title, children, inline }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; inline?: boolean }) {
  if (!open) return null;
  return (
    <div className={inline ? 'relative' : 'fixed inset-0 z-50'} role="dialog" aria-modal={!inline} aria-label={title}>
      {!inline && <div className="absolute inset-0 bg-black/60" onClick={onClose} />}
      <div className={`${inline ? '' : 'absolute inset-x-0 bottom-0'} max-h-[85vh] overflow-y-auto rounded-t-[20px] border border-b-0 border-line-strong bg-surface-2 px-4 pb-6 pt-2 shadow-pop`}>
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line-strong" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-panel font-semibold">{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close controls"><Icon name="close" size={18} /></Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ComparisonBanner({ fixed, ai, ready, label = 'AI' }: { fixed: number; ai: number; ready: boolean; label?: string }) {
  const pct = fixed > 0 ? Math.round(((fixed - ai) / fixed) * 100) : 0;
  const better = pct >= 0;
  const max = Math.max(fixed, ai, 1);
  return (
    <section className="relative overflow-hidden rounded-[20px] border border-accent/40 bg-surface p-5 shadow-glow lg:p-6" aria-live="polite">
      <div className="pointer-events-none absolute inset-y-0 left-0 w-1.5 bg-accent" />
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-4 lg:gap-5">
          <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-accent/15 text-[#9dbcff] lg:size-[72px]">
            <Icon name={better ? 'down' : 'up'} size={36} strokeWidth={2.25} />
          </div>
          <div className="min-w-0">
            <div className="lbl mb-1">Headline result · average delay</div>
            {ready ? (
              <h2 className="text-[22px] font-semibold leading-8 tracking-tight text-ink lg:text-[34px] lg:leading-[40px]">
                {label} {better ? 'cuts' : 'adds'} average delay by <span className="num font-bold text-[#9dbcff]">{Math.abs(pct)}%</span>
              </h2>
            ) : (
              <h2 className="text-[22px] font-semibold leading-8 text-ink-2 lg:text-[30px]">Gathering first 30 s of traffic…</h2>
            )}
            <p className="mt-1 text-body text-ink-2">
              Same traffic, same seed. <span className="num font-semibold text-ink">{ai.toFixed(0)} s</span> with {label} vs <span className="num font-semibold text-ink">{fixed.toFixed(0)} s</span> with the fixed timer.
            </p>
          </div>
        </div>
        <div className="flex w-full flex-col gap-2 lg:w-[360px]">
          {[['Fixed timer', fixed, '#8C98B8'], [label, ai, C.accent]].map(([n, v, c]) => (
            <div key={n as string} className="flex items-center gap-3">
              <span className="w-[76px] shrink-0 text-small text-ink-2">{n}</span>
              <div className="h-3 flex-1 overflow-hidden rounded-full bg-bg">
                <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(Number(v) / max) * 100}%`, background: c as string }} />
              </div>
              <span className="num w-[52px] shrink-0 text-right text-body font-semibold text-ink">{Number(v).toFixed(0)} s</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

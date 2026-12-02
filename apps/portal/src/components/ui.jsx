import { ArrowDownRight, ArrowUpRight, Check, CircleCheck, Copy, Info, Lightbulb, TriangleAlert } from './icons.jsx';
import Popover from './Popover.jsx';
import { cloneElement, isValidElement, useId, useLayoutEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe, usePage } from '../lib/context.jsx';
import { moduleOn, pathOn } from '../lib/features.js';
import { PixelField } from './Pixel.jsx';
import { Sparkline } from './TimeChart.jsx';

/** Whether a module is on for the signed-in account (lib/features.js). */
export function useModuleOn(module) {
  return moduleOn(useMe()?.me, module);
}

/**
 * A link to a page of another module: a plain Link while that module is on.
 * When it is off a button-styled link disappears and a text link becomes
 * its text, so a page never points at a screen the account cannot open.
 */
export function ModuleLink({ to, children, fallback, ...rest }) {
  const me = useMe()?.me;
  if (pathOn(me, to)) return <Link to={to} {...rest}>{children}</Link>;
  if (fallback !== undefined) return fallback;
  return String(rest.className || '').split(/\s+/).includes('btn') ? null : <span className={rest.className} style={rest.style}>{children}</span>;
}

export function Card({ title, hint, tip, actions, children, tight = false, className = '', style }) {
  return (
    <section className={`card ${className}`} style={style}>
      {(title || actions) && (
        <header className="card-header">
          <div className="row" style={{ gap: 10, minWidth: 0 }}>
            <h2 className="ellipsis">{title}</h2>
            {(tip || longText(hint)) && <Tip label={`About ${typeof title === 'string' ? title : 'this card'}`}>{tip}{tip && longText(hint) && ' '}{longText(hint) ? hint : null}</Tip>}
            {hint && !longText(hint) && <span className="hint ellipsis">{hint}</span>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      <div className={`card-body ${tight ? 'tight' : ''}`}>{children}</div>
    </section>
  );
}

/**
 * A lightbulb that opens the explanation on click: pages stay clean, and the
 * text is one click away for whoever wants it.
 */
export function Tip({ children, label = 'Tip', align = 'start', width = 340 }) {
  return (
    <Popover keepOpen align={align} width={width} label={label} className="tip"
      trigger={(p) => <button {...p} className="tip-btn" title={label} aria-label={label}><Lightbulb /></button>}>
      <div className="tip-body">{children}</div>
    </Popover>
  );
}

/** Long explanations go behind a Tip; a few words stay on the page. */
export const longText = (t) => typeof t === 'string' && t.length > 70;

/**
 * A form field: the label, the control and its hint. A long hint becomes a
 * Tip next to the label. A div, not a <label>: a label would hand its clicks
 * to the Tip button; the control gets the label through htmlFor instead.
 */
export function Field({ label, hint, children }) {
  const id = useId();
  const one = isValidElement(children) && typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type);
  const ctl = one && !children.props.id ? cloneElement(children, { id }) : children;
  const forId = one ? (children.props.id || id) : undefined;
  return (
    <div className="field">
      <span className="field-label">
        {forId ? <label htmlFor={forId}>{label}</label> : label}
        {longText(hint) && <Tip label={typeof label === 'string' ? `About ${label}` : 'About this field'}>{hint}</Tip>}
      </span>
      {ctl}
      {hint && !longText(hint) && <div className="subtle small">{hint}</div>}
    </div>
  );
}

/**
 * Title block of a page. The page-level filters and actions given to <Page>
 * are rendered here, on the right of the title, after the header's own
 * actions, so the controls that scope the page sit next to what they scope.
 */
/**
 * Page title. `subtitle` is help text (behind the lightbulb); `meta` is data
 * about what is on screen (target, condition, trace id) and stays visible.
 */
export function PageHeader({ title, subtitle, meta, badge, actions, hero = false }) {
  const page = usePage();
  useLayoutEffect(() => page.register(), [page.register]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = actions || page.actions;
  const header = (
    <div className="page-header">
      <div className="page-title">
        {page.section && <span className="eyebrow">{page.section}</span>}
        <div className="title-row">
          <h1 className="ellipsis">{title}</h1>
          {subtitle && <Tip label={`About ${typeof title === 'string' ? title : 'this page'}`}>{subtitle}</Tip>}
          {badge}
        </div>
        {meta && <div className="page-meta">{meta}</div>}
      </div>
      {all && (
        <div className="page-actions">
          {actions}
          {actions && page.actions && <span className="vsep" aria-hidden="true" />}
          {page.actions}
        </div>
      )}
    </div>
  );
  // The overview's header sits on the pixel field, like the omarchy.org hero.
  return hero ? <div className="hero"><PixelField cols={90} rows={12} seed={5} density={0.09} />{header}</div> : header;
}

/**
 * KPI tile with optional delta against the previous period. `better` says
 * which direction is good ("up" for throughput and Apdex, "down" for errors).
 */
export function Kpi({ icon: Icon, label, value, unit, delta, better = 'up', spark, sparkColor, loading }) {
  let cls = 'flat';
  let Arrow = null;
  if (delta != null && Number.isFinite(delta) && Math.abs(delta) >= 0.005) {
    const up = delta > 0;
    cls = (up && better === 'up') || (!up && better === 'down') ? 'good' : 'bad';
    Arrow = up ? ArrowUpRight : ArrowDownRight;
  }
  return (
    <div className="card kpi">
      <div className="kpi-label">{Icon && <Icon />}{label}</div>
      <div className="kpi-value">
        {loading ? <span className="skeleton" style={{ display: 'inline-block', width: 80, height: 24 }} /> : <>{value}{unit && <span className="unit">{unit}</span>}</>}
      </div>
      {(delta !== undefined || spark) && <div className="kpi-foot">
        {delta == null || !Number.isFinite(delta) ? <span /> : (
          <span className={`delta ${cls}`} title="Change against the previous period of the same length">
            {Arrow && <Arrow />}
            {(Math.abs(delta) * 100).toFixed(1)}%<span className="subtle" style={{ fontWeight: 400, marginLeft: 4 }}>vs prev. period</span>
          </span>
        )}
        {spark && <Sparkline points={spark} width={80} height={22} color={sparkColor || 'var(--c1)'} />}
      </div>}
    </div>
  );
}

const bannerIcon = { info: Info, warn: TriangleAlert, error: TriangleAlert, ok: CircleCheck };
export function Banner({ kind = 'info', children, action }) {
  const Icon = bannerIcon[kind];
  return (
    <div className={`banner ${kind}`}>
      <Icon />
      <div className="grow">{children}</div>
      {action}
    </div>
  );
}

export function Segmented({ options, value, onChange, disabled = () => false }) {
  return (
    <div className="segmented" role="group">
      {options.map((o) => {
        const [id, label] = Array.isArray(o) ? o : [o, o];
        return (
          <button key={id} type="button" className={id === value ? 'on' : ''} disabled={disabled(id)} onClick={() => onChange(id)}>
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function CodeBlock({ children }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the text stays selectable */
    }
  };
  return (
    <div className="codeblock">
      <pre>{children}</pre>
      <button type="button" className="btn sm copy" onClick={copy}>
        {copied ? <Check /> : <Copy />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

export function Meter({ value, max }) {
  const p = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return <div className={`meter ${p >= 100 ? 'error' : p >= 80 ? 'warn' : ''}`}><i style={{ width: `${p}%` }} /></div>;
}

export function Empty({ icon: Icon, title, children, action }) {
  return (
    <div className="empty">
      {Icon && <Icon />}
      <h3>{title}</h3>
      {children && <div style={{ maxWidth: 440 }}>{children}</div>}
      {action}
    </div>
  );
}

export function Loading({ rows = 4 }) {
  return (
    <div className="stack-sm" style={{ padding: 16 }}>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ height: 20, width: `${90 - i * 12}%` }} />)}
    </div>
  );
}

export function ErrorText({ error }) {
  if (!error) return null;
  return <div className="form-error">{error.message || String(error)}</div>;
}

const statusKind = { active: 'ok', provisioning: 'info', pending: 'info', grace: 'warn', expired: 'warn', suspended: 'error', deleted: 'error', ok: 'ok', down: 'error', disabled: '' };
export function StatusBadge({ status }) {
  return <span className={`badge ${statusKind[status] ?? ''}`}>{status}</span>;
}

/** Apdex badge with the usual bands: excellent ≥ .94, good ≥ .85, fair ≥ .70, poor below. */
export function ApdexBadge({ value }) {
  if (!Number.isFinite(value) || value <= 0) return <span className="subtle">—</span>;
  const kind = value >= 0.94 ? 'ok' : value >= 0.85 ? 'info' : value >= 0.7 ? 'warn' : 'error';
  return <span className={`badge ${kind} num`}>{value.toFixed(2)}</span>;
}

/** Health from error rate and Apdex, the way APM service lists color rows. */
export function healthOf(r) {
  if (r.error_rate >= 0.05 || (r.apdex > 0 && r.apdex < 0.7)) return 'error';
  if (r.error_rate >= 0.01 || (r.apdex > 0 && r.apdex < 0.85)) return 'warn';
  return 'ok';
}

/**
 * Props for a table row that acts like a link or button: clickable, focusable
 * with Tab and activated with Enter or Space, as a mouse click would.
 */
export function rowAction(onActivate) {
  return {
    className: 'clickable',
    tabIndex: 0,
    onClick: onActivate,
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onActivate(e);
      }
    },
  };
}

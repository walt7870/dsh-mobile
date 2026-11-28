import {render, type ComponentChildren} from 'preact';
import {useEffect, useRef} from 'preact/hooks';
import {AlertCircle, ChevronLeft, Info, TriangleAlert} from 'lucide-preact';

export function TopBar(props: {title: string; sub?: ComponentChildren; onBack?: () => void; actions?: ComponentChildren}) {
  return (
    <header class="topbar">
      {props.onBack ? (
        <button class="icon-btn" aria-label="返回" onClick={props.onBack}>
          <ChevronLeft size={24} />
        </button>
      ) : (
        <span style={{width: '8px'}} />
      )}
      <div class="topbar-title">
        <h1>{props.title}</h1>
        {props.sub ? <div class="sub">{props.sub}</div> : null}
      </div>
      {props.actions}
    </header>
  );
}

export function Alert(props: {tone: 'error' | 'warn' | 'info'; children: ComponentChildren; action?: ComponentChildren}) {
  const Icon = props.tone === 'error' ? AlertCircle : props.tone === 'warn' ? TriangleAlert : Info;
  return (
    <div class={`alert ${props.tone}`} role={props.tone === 'error' ? 'alert' : 'status'}>
      <Icon size={18} />
      <div class="alert-body">
        {props.children}
        {props.action ? <div class="alert-action">{props.action}</div> : null}
      </div>
    </div>
  );
}

export function Spinner(props: {label?: string}) {
  return <span class="spinner" role="progressbar" aria-label={props.label ?? '加载中'} />;
}

export function CenterState(props: {icon?: ComponentChildren; title: string; children?: ComponentChildren; action?: ComponentChildren}) {
  return (
    <div class="center-state">
      {props.icon}
      <h2>{props.title}</h2>
      {props.children ? <p>{props.children}</p> : null}
      {props.action}
    </div>
  );
}

/** Bottom sheet with a dialog role; Escape and the backdrop close it, focus moves in and back. */
export function Sheet(props: {title: string; onClose: () => void; children: ComponentChildren}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, button, [tabindex]')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, []);
  return (
    <div class="sheet-backdrop" onClick={e => e.target === e.currentTarget && props.onClose()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={props.title} ref={ref}>
        <div class="sheet-grip" />
        <h3>{props.title}</h3>
        {props.children}
      </div>
    </div>
  );
}

export function relativeTime(time: number | null | undefined): string {
  if (!time) return '';
  const diff = Date.now() - time;
  if (diff < 60_000) return '刚刚';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const d = new Date(time);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/** Renders its children at the end of <body>, out of clipping or stacking parents such as the header. */
export function Portal(props: {children: ComponentChildren}) {
  const host = useRef<HTMLDivElement | null>(null);
  host.current ??= document.createElement('div');
  useEffect(() => {
    const el = host.current!;
    document.body.appendChild(el);
    return () => {
      render(null, el);
      el.remove();
    };
  }, []);
  useEffect(() => {
    render(<>{props.children}</>, host.current!);
  });
  return null;
}

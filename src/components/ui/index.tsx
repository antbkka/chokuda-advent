import { createContext, forwardRef, useCallback, useContext, useId, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import * as ToastPrimitive from '@radix-ui/react-toast';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import * as SelectPrimitive from '@radix-ui/react-select';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { Check, ChevronDown, X } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export const Button = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' | 'lg' }>(function Button({ variant = 'primary', size = 'md', className = '', type = 'button', ...props }, ref) {
  return <button ref={ref} type={type} className={`ui-button ui-button--${variant} ui-button--${size} ${className}`} {...props} />;
});

export function Card({ className = '', children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={`ui-card ${className}`} {...props}>{children}</div>;
}

export function Chip({ children, tone = 'neutral', className = '' }: { children: React.ReactNode; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'; className?: string }) {
  return <span className={`ui-chip ui-chip--${tone} ${className}`}>{children}</span>;
}

export function Avatar({ name, image, size = 'md', className = '' }: { name: string; image?: string | null; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const [imageFailed, setImageFailed] = useState(false);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('') || '?';
  const showImage = Boolean(image) && !imageFailed;
  return <span className={`ui-avatar ui-avatar--${size} ${className}`} aria-label={name}>
    {showImage ? <img src={image ?? undefined} alt="" loading="lazy" decoding="async" onError={() => setImageFailed(true)} /> : initials}
  </span>;
}

export function ProgressBar({ value, label, className = '' }: { value: number; label?: string; className?: string }) {
  const safeValue = Math.min(100, Math.max(0, value));
  return <div className={`ui-progress ${className}`} role="progressbar" aria-valuenow={Math.round(safeValue)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
    <div className="ui-progress__fill" style={{ width: `${safeValue}%` }} />
  </div>;
}

export function SkeletonLoader({ className = '' }: { className?: string }) {
  return <span className={`ui-skeleton skeleton-shimmer ${className}`} aria-hidden="true" />;
}

export function EmptyState({ icon, title, description, action }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode }) {
  return <div className="ui-empty"><div className="ui-empty__art line-art" aria-hidden="true">{icon ?? <svg viewBox="0 0 72 72" fill="none"><path d="M36 7v58M10.9 21.5l50.2 29M10.9 50.5l50.2-29M28 11l8 8 8-8M28 61l8-8 8 8M13 30l11-2-3-11M59 42l-11 2 3 11M13 42l11 2-3 11M59 30l-11-2 3-11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}</div><h3>{title}</h3>{description && <p>{description}</p>}{action}</div>;
}

export function MetricCard({ label, value, delta, icon, tone = 'accent' }: { label: string; value: string | number; delta?: string; icon?: React.ReactNode; tone?: 'accent' | 'mint' | 'warm' | 'neutral' }) {
  return <Card className={`metric-card metric-card--${tone}`}><div className="metric-card__top"><span>{label}</span>{icon && <span className="metric-card__icon" aria-hidden="true">{icon}</span>}</div><div className="metric-card__bottom"><strong>{value}</strong>{delta && <small>{delta}</small>}</div></Card>;
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string; hint?: string }>(function Input({ label, error, hint, id, className = '', ...props }, ref) {
  const generatedId = useId(); const inputId = id ?? generatedId;
  return <label className={`ui-field ${className}`} htmlFor={inputId}>{label && <span className="ui-field__label">{label}</span>}<input ref={ref} className={`ui-input ${error ? 'has-error' : ''}`} id={inputId} aria-invalid={Boolean(error)} aria-describedby={error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined} {...props} />{error ? <small className="ui-field__error" id={`${inputId}-error`}>{error}</small> : hint ? <small className="ui-field__hint" id={`${inputId}-hint`}>{hint}</small> : null}</label>;
});

export function Textarea({ label, error, hint, id, className = '', ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; error?: string; hint?: string }) {
  const generatedId = useId(); const inputId = id ?? generatedId;
  return <label className={`ui-field ${className}`} htmlFor={inputId}>{label && <span className="ui-field__label">{label}</span>}<textarea className={`ui-input ui-textarea ${error ? 'has-error' : ''}`} id={inputId} aria-invalid={Boolean(error)} aria-describedby={error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined} {...props} />{error ? <small className="ui-field__error" id={`${inputId}-error`}>{error}</small> : hint ? <small className="ui-field__hint" id={`${inputId}-hint`}>{hint}</small> : null}</label>;
}

export function Select({ label, placeholder, value, onValueChange, options, className = '' }: { label?: string; placeholder: string; value: string; onValueChange: (value: string) => void; options: { value: string; label: string }[]; className?: string }) {
  const id = useId();
  return <div className={`ui-field ${className}`}>{label && <span className="ui-field__label" id={`${id}-label`}>{label}</span>}<SelectPrimitive.Root value={value} onValueChange={onValueChange}><SelectPrimitive.Trigger className="ui-input ui-select" aria-labelledby={label ? `${id}-label` : undefined}><SelectPrimitive.Value placeholder={placeholder} /><SelectPrimitive.Icon><ChevronDown size={16} aria-hidden="true" /></SelectPrimitive.Icon></SelectPrimitive.Trigger><SelectPrimitive.Portal><SelectPrimitive.Content className="ui-select__content" position="popper"><SelectPrimitive.Viewport>{options.map((option) => <SelectPrimitive.Item className="ui-select__item" key={option.value} value={option.value}><SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText><SelectPrimitive.ItemIndicator><Check size={14} /></SelectPrimitive.ItemIndicator></SelectPrimitive.Item>)}</SelectPrimitive.Viewport></SelectPrimitive.Content></SelectPrimitive.Portal></SelectPrimitive.Root></div>;
}

export function Switch({ checked, onCheckedChange, label, description, disabled }: { checked: boolean; onCheckedChange: (value: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId();
  return <div className="ui-switch-row"><div className="ui-switch-copy"><label htmlFor={id}>{label}</label>{description && <small>{description}</small>}</div><SwitchPrimitive.Root id={id} className="ui-switch" checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} aria-label={label}><SwitchPrimitive.Thumb className="ui-switch__thumb" /></SwitchPrimitive.Root></div>;
}

export function Tabs({ value, onValueChange, items, children, className = '' }: { value: string; onValueChange: (value: string) => void; items: { value: string; label: string; icon?: React.ReactNode }[]; children: React.ReactNode; className?: string }) {
  return <TabsPrimitive.Root value={value} onValueChange={onValueChange} className={`ui-tabs ${className}`}><TabsPrimitive.List className="ui-tabs__list" aria-label="Sections">{items.map((item) => <TabsPrimitive.Trigger className="ui-tabs__trigger" key={item.value} value={item.value}>{item.icon}{item.label}</TabsPrimitive.Trigger>)}</TabsPrimitive.List>{children}</TabsPrimitive.Root>;
}

export const TabsContent = TabsPrimitive.Content;

export function Modal({ open, onOpenChange, title, description, children, className = '' }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: React.ReactNode; className?: string }) {
  const touchStart = useRef<number | null>(null);
  const isSheet = className.includes('sheet');
  return <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}><DialogPrimitive.Portal><DialogPrimitive.Overlay className="ui-overlay" /><DialogPrimitive.Content className={`ui-dialog ${className}`}>
    {isSheet && <div className="ui-dialog__grab" aria-hidden="true" onPointerDown={(event) => { touchStart.current = event.clientY; }} onPointerUp={(event) => { if (touchStart.current !== null && event.clientY - touchStart.current > 70) onOpenChange(false); touchStart.current = null; }} />}
    <div className="ui-dialog__heading"><div><DialogPrimitive.Title className="ui-dialog__title">{title}</DialogPrimitive.Title>{description && <DialogPrimitive.Description className="ui-dialog__description">{description}</DialogPrimitive.Description>}</div><DialogPrimitive.Close asChild><Button variant="ghost" size="sm" aria-label="Close"><X size={18} /></Button></DialogPrimitive.Close></div>{children}
  </DialogPrimitive.Content></DialogPrimitive.Portal></DialogPrimitive.Root>;
}

export function BottomSheet(props: React.ComponentProps<typeof Modal>) {
  return <Modal {...props} className={`ui-dialog ui-dialog--sheet ${props.className ?? ''}`} />;
}

export function Drawer({ side = 'right', ...props }: React.ComponentProps<typeof Modal> & { side?: 'right' | 'left' }) {
  return <Modal {...props} className={`ui-dialog ui-dialog--drawer ui-dialog--${side} ${props.className ?? ''}`} />;
}

type ToastState = { id: number; title: string; description?: string; tone: 'success' | 'error' | 'info' };
const ToastContext = createContext<{ showToast: (title: string, tone?: ToastState['tone'], description?: string) => void } | null>(null);
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const showToast = useCallback((title: string, tone: ToastState['tone'] = 'info', description?: string) => setToast({ id: Date.now(), title, tone, description }), []);
  const contextValue = useMemo(() => ({ showToast }), [showToast]);
  return <ToastContext.Provider value={contextValue}><ToastPrimitive.Provider swipeDirection="right" duration={3000}>{children}{toast && <ToastPrimitive.Root key={toast.id} open onOpenChange={(open) => !open && setToast(null)} className={`ui-toast ui-toast--${toast.tone}`}><ToastPrimitive.Title>{toast.title}</ToastPrimitive.Title>{toast.description && <ToastPrimitive.Description>{toast.description}</ToastPrimitive.Description>}<ToastPrimitive.Close aria-label="Close"><X size={16} /></ToastPrimitive.Close></ToastPrimitive.Root>}<ToastPrimitive.Viewport className="ui-toast-viewport" /></ToastPrimitive.Provider></ToastContext.Provider>;
}
export function useToast() { const context = useContext(ToastContext); if (!context) throw new Error('useToast must be used within ToastProvider'); return context.showToast; }

export function Tooltip({ content, children }: { content: string; children: React.ReactNode }) {
  return <TooltipPrimitive.Provider delayDuration={300}><TooltipPrimitive.Root><TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger><TooltipPrimitive.Portal><TooltipPrimitive.Content className="ui-tooltip" sideOffset={7}>{content}<TooltipPrimitive.Arrow className="ui-tooltip__arrow" /></TooltipPrimitive.Content></TooltipPrimitive.Portal></TooltipPrimitive.Root></TooltipPrimitive.Provider>;
}

export function Popover({ trigger, children }: { trigger: React.ReactNode; children: React.ReactNode }) {
  return <PopoverPrimitive.Root><PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger><PopoverPrimitive.Portal><PopoverPrimitive.Content className="ui-popover" sideOffset={8}>{children}<PopoverPrimitive.Arrow className="ui-popover__arrow" /></PopoverPrimitive.Content></PopoverPrimitive.Portal></PopoverPrimitive.Root>;
}

export function Sidebar({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <aside className={`ui-sidebar ${className}`}>{children}</aside>;
}

export function SidebarItem({ active, icon, children, onClick }: { active: boolean; icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return <button type="button" className={`ui-sidebar-item ${active ? 'is-active' : ''}`} aria-current={active ? 'page' : undefined} onClick={onClick}>{icon}<span>{children}</span></button>;
}

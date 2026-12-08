import { cva, type VariantProps } from 'class-variance-authority';
import { Check, ChevronDown, Minus, X, type LucideIcon } from 'lucide-react';
import { Checkbox as CB, Dialog as D, Select as S, Tooltip as T } from 'radix-ui';
import { Children, forwardRef, isValidElement, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactElement, type ReactNode, type TextareaHTMLAttributes } from 'react';
export type Tone = 'gray' | 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'pink' | 'teal' | 'signal';
import { cn } from '@/lib/utils';

/* Button ------------------------------------------------------------ */

const buttonVariants = cva(
  'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-signal text-white shadow-xs hover:brightness-95 dark:text-[oklch(0.18_0.01_60)]',
        default: 'border border-input bg-card text-foreground shadow-xs hover:bg-hover',
        ghost: 'text-muted-foreground hover:bg-hover hover:text-foreground',
        subtle: 'bg-hover text-foreground hover:bg-accent',
        danger: 'text-red hover:bg-red-soft',
      },
      size: {
        sm: 'h-7 px-2 text-[13px]',
        md: 'h-8 px-3 text-[13px]',
        icon: 'size-7',
        'icon-sm': 'size-6 [&_svg]:size-3.5',
      },
    },
    defaultVariants: { variant: 'default', size: 'sm' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, type = 'button', ...props }, ref) => (
  <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
Button.displayName = 'Button';

/* Inputs ------------------------------------------------------------ */

const field =
  'w-full rounded-md border border-input bg-card px-2 text-[13px] text-foreground shadow-xs placeholder:text-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-60';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(field, 'h-8', className)} {...props} />
));
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(field, 'min-h-16 py-1.5 leading-relaxed', className)} {...props} />
));
Textarea.displayName = 'Textarea';

/* Select: shadcn's Radix Select, with the same props as a native <select> (`value`,
   `onChange(e)` and <option> children) so call sites stay simple. */

const EMPTY = '__empty__';

interface SelectProps {
  value?: string | number;
  onChange?(e: { target: { value: string } }): void;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  'aria-label'?: string;
  id?: string;
}

function options(children: ReactNode): { value: string; label: ReactNode; disabled?: boolean }[] {
  return Children.toArray(children).flatMap((c) => {
    if (!isValidElement(c)) return [];
    const el = c as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>;
    if (el.type === 'option') return [{ value: String(el.props.value ?? ''), label: el.props.children, disabled: el.props.disabled }];
    return options(el.props.children);
  });
}

export function Select({ value, onChange, children, className, disabled, id, 'aria-label': ariaLabel }: SelectProps) {
  const opts = options(children);
  const v = value === undefined || value === '' ? EMPTY : String(value);
  return (
    <S.Root value={v} disabled={disabled} onValueChange={(nv) => onChange?.({ target: { value: nv === EMPTY ? '' : nv } })}>
      <S.Trigger id={id} aria-label={ariaLabel} className={cn(field, 'flex h-8 items-center justify-between gap-1.5 text-left data-[placeholder]:text-faint data-[state=open]:border-ring [&>span]:truncate', className)}>
        <S.Value />
        <S.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={4} className="z-[60] max-h-[min(var(--radix-select-content-available-height),320px)] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-border bg-popover text-[13px] shadow-lg animate-in fade-in zoom-in-95">
          <S.Viewport className="p-1">
            {opts.map((o) => (
              <S.Item
                key={o.value || EMPTY}
                value={o.value === '' ? EMPTY : o.value}
                disabled={o.disabled}
                className="relative flex h-8 cursor-default select-none items-center rounded-md pl-2 pr-7 outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-hover"
              >
                <S.ItemText>{o.label}</S.ItemText>
                <S.ItemIndicator className="absolute right-2 flex items-center">
                  <Check className="size-3.5 text-signal" />
                </S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn('inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-card px-1 font-sans text-[10.5px] font-medium text-muted-foreground', className)}>
      {children}
    </kbd>
  );
}

/** shadcn Checkbox (Radix): 16 px box, signal when checked, a minus for "some selected". */
export function Checkbox({ checked, onCheckedChange, className, disabled, id, 'aria-label': ariaLabel }: { checked: boolean | 'indeterminate'; onCheckedChange(v: boolean): void; className?: string; disabled?: boolean; id?: string; 'aria-label'?: string }) {
  return (
    <CB.Root
      id={id}
      aria-label={ariaLabel}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(v) => onCheckedChange(v === true)}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'peer flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input bg-card shadow-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50',
        'data-[state=checked]:border-signal data-[state=checked]:bg-signal data-[state=checked]:text-white data-[state=indeterminate]:border-signal data-[state=indeterminate]:bg-signal data-[state=indeterminate]:text-white dark:data-[state=checked]:text-[oklch(0.18_0.01_60)] dark:data-[state=indeterminate]:text-[oklch(0.18_0.01_60)]',
        className,
      )}
    >
      <CB.Indicator className="flex items-center justify-center">{checked === 'indeterminate' ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}</CB.Indicator>
    </CB.Root>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors disabled:opacity-50', checked ? 'bg-signal' : 'bg-input')}
    >
      <span className={cn('size-3.5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[16px]' : 'translate-x-[2px]')} />
    </button>
  );
}

/* Tooltip ----------------------------------------------------------- */

export function Tip({ label, children, side = 'bottom' }: { label: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <T.Root delayDuration={350}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} sideOffset={6} className="z-50 max-w-xs rounded-md bg-primary px-2 py-1 text-[12px] text-primary-foreground shadow-md animate-in fade-in">
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

export const TooltipProvider = T.Provider;

/* Pills (Notion-like select tags) ---------------------------------- */

const toneClass: Record<Tone, string> = {
  gray: 'bg-gray-soft text-muted-foreground',
  green: 'bg-green-soft text-green',
  amber: 'bg-amber-soft text-amber',
  red: 'bg-red-soft text-red',
  blue: 'bg-blue-soft text-blue',
  purple: 'bg-purple-soft text-purple',
  pink: 'bg-pink-soft text-pink',
  teal: 'bg-teal-soft text-teal',
  signal: 'bg-signal-soft text-signal',
};

export const toneText: Record<Tone, string> = {
  gray: 'text-muted-foreground',
  green: 'text-green',
  amber: 'text-amber',
  red: 'text-red',
  blue: 'text-blue',
  purple: 'text-purple',
  pink: 'text-pink',
  teal: 'text-teal',
  signal: 'text-signal',
};

export function Pill({ tone = 'gray', icon: Icon, children, className, title, spin }: { tone?: Tone; icon?: LucideIcon; children: ReactNode; className?: string; title?: string; spin?: boolean }) {
  return (
    <span title={title} className={cn('inline-flex h-5 max-w-full shrink-0 items-center gap-1 truncate rounded px-1.5 text-[12px] font-medium leading-none', toneClass[tone], className)}>
      {Icon && <Icon className={cn('size-3 shrink-0', spin && 'animate-spin')} />}
      <span className="truncate">{children}</span>
    </span>
  );
}

const TAG_TONES: Tone[] = ['blue', 'green', 'purple', 'amber', 'teal', 'pink', 'red', 'gray'];

/** A stable color for a tag, from a hash of its name. */
export function tagTone(tag: string): Tone {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) | 0;
  return TAG_TONES[Math.abs(h) % TAG_TONES.length]!;
}

export function TagPill({ tag, onClick, onRemove, active }: { tag: string; onClick?: () => void; onRemove?: () => void; active?: boolean }) {
  const pill = (
    <Pill tone={tagTone(tag)} className={cn(onClick && 'cursor-pointer transition hover:brightness-110', active && 'ring-1 ring-current/50', onRemove && 'pr-0.5')}>
      <span className="opacity-60">#</span>
      {tag}
      {onRemove && (
        <span
          role="button"
          aria-label={`Remove ${tag}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="ml-0.5 inline-flex rounded-sm p-px opacity-60 hover:bg-current/15 hover:opacity-100"
        >
          <X className="size-3" />
        </span>
      )}
    </Pill>
  );
  if (!onClick) return pill;
  return (
    <button
      type="button"
      title={`Show everything tagged ${tag}`}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="inline-flex max-w-full"
    >
      {pill}
    </button>
  );
}

/** Text with the search words marked. */
export function Highlight({ text, terms, className }: { text: string; terms: readonly string[]; className?: string }) {
  const words = terms.filter((w) => w.length > 1);
  if (!words.length || !text) return <span className={className}>{text}</span>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  const parts = text.split(re);
  return (
    <span className={className}>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-[3px] bg-amber-soft px-px text-foreground">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </span>
  );
}

/* Property row (Notion page properties) ----------------------------- */

export function Prop({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-start gap-2 text-[13px]">
      <div className="flex h-8 w-32 shrink-0 items-center gap-1.5 text-muted-foreground" title={label}>
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{label.replace(/_/g, ' ')}</span>
      </div>
      <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      <Icon className="size-8 text-faint" strokeWidth={1.5} />
      <div className="text-[14px] font-medium">{title}</div>
      {children && <div className="max-w-sm text-[13px] text-muted-foreground">{children}</div>}
    </div>
  );
}

export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex h-6 items-center gap-2 text-[11.5px] font-medium text-faint">
      <span className="flex-1">{children}</span>
      {right}
    </div>
  );
}

/* Dialog ------------------------------------------------------------ */

export function Dialog({ open, onOpenChange, title, description, children, width = 480 }: { open: boolean; onOpenChange(v: boolean): void; title: string; description?: ReactNode; children: ReactNode; width?: number }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/35 animate-in fade-in" />
        <D.Content
          aria-describedby={undefined}
          style={{ width }}
          className="fixed left-1/2 top-[12%] z-50 max-h-[80vh] max-w-[calc(100vw-32px)] -translate-x-1/2 overflow-auto rounded-xl border border-border bg-popover p-4 shadow-xl animate-in fade-in zoom-in-95"
        >
          <div className="mb-3 flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <D.Title className="font-heading text-[14px] font-bold">{title}</D.Title>
              {description && <div className="mt-1 text-[12.5px] text-muted-foreground">{description}</div>}
            </div>
            <D.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close">
                <X />
              </Button>
            </D.Close>
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[12px] font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-[11.5px] text-faint">{hint}</span>}
    </label>
  );
}

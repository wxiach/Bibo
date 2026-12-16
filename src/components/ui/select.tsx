import { Select as BaseSelect } from '@base-ui/react/select';
import { Check, ChevronDown, Folder } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface SelectOption {
  value: string;
  label: string;
}

export interface AppSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: ReadonlyArray<SelectOption>;
  ariaLabel?: string;
  disabled?: boolean;
  placeholder?: string;
  triggerLabel?: string;
  showFolderIcon?: boolean;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom';
  triggerClassName?: string;
  popupClassName?: string;
}

export function AppSelect({
  value,
  onValueChange,
  options,
  ariaLabel,
  disabled,
  placeholder,
  triggerLabel,
  showFolderIcon = false,
  align = 'start',
  side = 'bottom',
  triggerClassName,
  popupClassName,
}: AppSelectProps) {
  const selectedLabel = options.find((opt) => opt.value === value)?.label || placeholder || '';

  return (
    <BaseSelect.Root
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === 'string') onValueChange(next);
      }}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        className={cn(
          'w-full h-[34px] px-3 rounded-md border border-line2 bg-surface text-[13px] text-ink font-sans shadow-[var(--shadow-xs)] inline-flex items-center justify-between gap-2 cursor-pointer transition-[border-color,background-color,box-shadow] duration-120 hover:border-line3 focus-visible:outline-none focus-visible:border-accent focus-visible:shadow-[0_0_0_3px_var(--accent-soft)] data-[popup-open]:border-accent data-[popup-open]:shadow-[0_0_0_3px_var(--accent-soft)] disabled:opacity-50 disabled:cursor-not-allowed',
          triggerClassName,
        )}
      >
        <span className="truncate">{triggerLabel ?? selectedLabel}</span>
        <BaseSelect.Icon className="shrink-0 text-ink3">
          <ChevronDown className="w-3.5 h-3.5" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>

      <BaseSelect.Portal>
        <BaseSelect.Positioner
          alignItemWithTrigger={false}
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 outline-none"
        >
          <BaseSelect.Popup
            className={cn(
              'min-w-[var(--anchor-width)] max-w-[300px] rounded-lg border border-line2 bg-popover p-1 text-ink shadow-[var(--shadow-popover)] outline-none',
              popupClassName,
            )}
          >
            <BaseSelect.List className="max-h-[208px] overflow-y-auto [scrollbar-width:thin] space-y-0.5 outline-none">
              {options.map((opt) => (
                <BaseSelect.Item
                  key={opt.value}
                  value={opt.value}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-[12.5px] text-ink cursor-pointer select-none outline-none data-[highlighted]:bg-hover data-[selected]:font-medium"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    {showFolderIcon && <Folder className="w-3.5 h-3.5 shrink-0 text-ink3" />}
                    <BaseSelect.ItemText className="truncate">{opt.label}</BaseSelect.ItemText>
                  </span>
                  <BaseSelect.ItemIndicator className="shrink-0 text-accent inline-flex items-center">
                    <Check className="w-3.5 h-3.5 stroke-[2.3]" />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

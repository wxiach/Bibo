import * as React from 'react';
import { cn } from '@/lib/cn';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'w-full h-[34px] px-3 rounded-md border border-line2 bg-surface text-[13px] text-ink font-sans placeholder:text-ink3 shadow-[var(--shadow-xs)] transition-[border-color,box-shadow] duration-120 hover:border-line3 focus:outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

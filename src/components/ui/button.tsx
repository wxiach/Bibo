import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-sans font-medium tracking-[-0.01em] transition-[background-color,border-color,color,opacity,transform,box-shadow] duration-120 select-none cursor-pointer active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent-line focus-visible:outline-offset-2',
  {
    variants: {
      variant: {
        default:
          'border border-accent bg-accent text-white shadow-[var(--shadow-accent)] hover:bg-accent-hover hover:border-accent-hover',
        outline:
          'border border-line2 bg-surface text-ink shadow-[var(--shadow-xs)] hover:bg-hover hover:border-line3',
        ghost:
          'border border-transparent bg-transparent text-ink2 hover:bg-hover hover:text-ink',
        danger:
          'border border-danger bg-danger text-white shadow-[var(--shadow-danger)] hover:bg-danger-hover hover:border-danger-hover',
        'danger-outline':
          'border border-danger-line bg-surface text-danger hover:bg-danger-soft',
        'danger-ghost':
          'border border-transparent bg-transparent text-danger hover:bg-danger-soft',
        link:
          'border-0 bg-transparent text-ink3 underline underline-offset-4 decoration-line3 hover:text-ink p-0 h-auto active:scale-100',
      },
      size: {
        sm: 'h-7 px-2.5 text-xs',
        default: 'h-8 px-3.5 text-[13px]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
);
Button.displayName = 'Button';

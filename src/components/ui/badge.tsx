import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

const badgeVariants = cva(
  'inline-flex items-center gap-1 h-[22px] px-2.5 rounded-full text-[11.5px] font-medium leading-none whitespace-nowrap select-none',
  {
    variants: {
      variant: {
        info: 'bg-accent-soft text-accent',
        warning: 'bg-amber-soft text-amber',
        success: 'bg-emerald-soft text-emerald',
        danger: 'bg-danger-soft text-danger',
        muted: 'bg-subtle text-ink2',
      },
    },
    defaultVariants: {
      variant: 'muted',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

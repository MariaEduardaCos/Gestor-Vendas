import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-meta font-semibold transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-brand-subtle text-brand-primary',
        available: 'bg-status-available-bg text-status-available',
        reserved: 'bg-status-reserved-bg text-status-reserved',
        waiting: 'bg-status-waiting-bg text-status-waiting',
        alert: 'bg-status-alert-bg text-status-alert',
        neutral: 'bg-surface-sunken text-ink-secondary'
      }
    },
    defaultVariants: {
      variant: 'neutral'
    }
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

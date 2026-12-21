import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-label-strong font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface-base disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-brand-primary text-ink-inverse hover:bg-brand-hover shadow-sm',
        secondary: 'bg-surface-sunken text-ink-primary hover:bg-border-hairline',
        outline: 'border border-border-strong bg-surface-raised text-ink-primary hover:bg-surface-sunken',
        ghost: 'text-ink-secondary hover:bg-surface-sunken hover:text-ink-primary',
        destructive: 'bg-status-alert text-ink-inverse hover:bg-status-alert/90 shadow-sm',
        destructiveOutline: 'border border-status-alert/40 bg-surface-raised text-status-alert hover:bg-status-alert-bg',
        success: 'bg-status-available text-ink-inverse hover:bg-status-available/90 shadow-sm'
      },
      size: {
        default: 'min-h-[44px] md:min-h-[40px] px-4 py-2',
        sm: 'min-h-[40px] md:min-h-[34px] px-3 py-1.5 text-meta',
        lg: 'min-h-touch-target px-5 py-2.5',
        icon: 'min-h-[44px] min-w-[44px] md:min-h-[36px] md:min-w-[36px] p-0'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
);
Button.displayName = 'Button';

export { buttonVariants };

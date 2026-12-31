import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center rounded-control text-sm font-medium transition-[color,background-color,border-color,scale] duration-150 active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'ao-raised bg-primary text-primary-foreground hover:bg-primary/90',
        outline: 'ao-raised border border-input bg-transparent hover:bg-accent legacy:bg-background',
        // Close (×) buttons: the outline look, without lighting.
        flat: 'border border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground legacy:border-border legacy:bg-background legacy:text-foreground',
        // Icon buttons in a bar: bare (Legacy: the outline look).
        tool: 'ao-raised rounded-lg border border-transparent bg-transparent text-foreground/80 hover:bg-accent hover:text-foreground legacy:rounded-control legacy:border-border legacy:bg-background legacy:text-foreground',
        // Deletes something for good.
        destructive: 'bg-destructive-solid text-white hover:bg-destructive-solid/90',
        // Stops something that is running, and can be started again.
        warning:
          'bg-warning text-background hover:bg-warning/90 legacy:border legacy:border-warning/50 legacy:bg-background legacy:text-warning legacy:hover:bg-warning/10',
        // Bare icon actions (a card's … menu): no surface or lighting until hovered.
        ghost: 'border border-transparent bg-transparent hover:bg-accent legacy:hover:border-border',
      },
      size: { default: 'h-10 px-4 py-2', sm: 'h-9 px-3' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return <Comp className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };

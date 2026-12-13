import type { ComponentProps } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '@/lib/utils';

export function Button({ asChild, className, variant = 'primary', ...props }: ComponentProps<'button'> & {
  asChild?: boolean;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
}) {
  const Element = asChild ? Slot : 'button';
  return <Element className={cn('button', 'button-' + variant, className)} {...props} />;
}

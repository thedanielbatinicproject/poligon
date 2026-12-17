import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'link';
  size?: 'md' | 'sm';
  icon?: boolean;
  block?: boolean;
  loading?: boolean;
  children?: ReactNode;
};

export function Button({
  variant = 'ghost',
  size = 'md',
  icon,
  block,
  loading,
  disabled,
  className,
  type = 'button',
  children,
  ...rest
}: Props) {
  const classes = [
    'btn',
    `btn--${variant}`,
    size === 'sm' && 'btn--sm',
    icon && 'btn--icon',
    block && 'btn--block',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button type={type} className={classes} disabled={disabled || loading} {...rest}>
      {loading && <span className="spinner spinner--sm" aria-hidden="true" />}
      {children}
    </button>
  );
}

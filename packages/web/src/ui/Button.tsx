import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link } from '../lib/router.js';
import { Icon, type IconName } from './Icon.js';
import './controls.css';

interface Common {
  /** primary: weiß, die eine Hauptsache. plain: nur Text. */
  kind?: 'primary' | 'quiet' | 'plain' | 'danger';
  size?: 'normal' | 'large' | 'small';
  icon?: IconName | undefined;
  children?: ReactNode;
}

export function Button({
  kind = 'quiet',
  size = 'normal',
  icon,
  children,
  className = '',
  ...rest
}: Common & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`knopf ${className}`}
      data-art={kind}
      data-groesse={size}
      data-nur-zeichen={children === undefined ? '' : undefined}
    >
      {icon && <Icon name={icon} size={size === 'large' ? 22 : 19} />}
      {children !== undefined && <span>{children}</span>}
    </button>
  );
}

export function ButtonLink({
  kind = 'quiet',
  size = 'normal',
  icon,
  children,
  to,
  className = '',
  first,
}: Common & { to: string; className?: string; first?: boolean }) {
  return (
    <Link
      to={to}
      className={`knopf ${className}`}
      data-art={kind}
      data-groesse={size}
      data-zuerst={first ? '' : undefined}
    >
      {icon && <Icon name={icon} size={size === 'large' ? 22 : 19} />}
      <span>{children}</span>
    </Link>
  );
}

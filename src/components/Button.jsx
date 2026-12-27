import React from 'react';

// Preserve native form submission, forwarded refs (React 19), and caller events.
export default function Button({ variant = 'secondary', size = 'md', loading, disabled, title, ...props }) {
  const label = variant === 'icon' ? props['aria-label'] || title : props['aria-label'];
  return <button {...props} data-action={variant} data-size={size}
    title={title || (variant === 'icon' ? label : undefined)}
    aria-label={label} aria-busy={loading || props['aria-busy']}
    disabled={disabled || loading} />;
}

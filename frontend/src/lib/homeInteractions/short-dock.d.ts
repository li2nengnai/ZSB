import type * as React from 'react';
export function useShortDock(react: typeof React, regularOpen: boolean): {
  short: boolean; open: boolean; toggle: React.MouseEventHandler<HTMLButtonElement>;
  attrs: Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-expanded' | 'aria-label'> & React.RefAttributes<HTMLButtonElement> & { 'data-task-switch'?: 'open' | 'close' };
  region: Pick<React.HTMLAttributes<HTMLElement>, 'role' | 'aria-label' | 'tabIndex'>;
};

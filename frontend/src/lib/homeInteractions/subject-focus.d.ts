import type * as React from 'react';
export function useSubjectPanel(react: typeof React, subject: {code: string; name: string} | null, clear: (value: null) => void): {
  attributes: Pick<React.HTMLAttributes<HTMLElement>, 'aria-label' | 'role' | 'tabIndex' | 'onKeyDown'> & { 'data-zsb-subject-panel'?: string };
  close: () => void;
};

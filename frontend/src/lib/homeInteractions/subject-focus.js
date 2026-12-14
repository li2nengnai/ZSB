// The scene keeps pointer access; this is a named, non-modal keyboard dialog.
// Only the four subject sheets use these attributes. The global shortcuts,
// main core panel, scene-touch guard and all routes retain their own controls.
const visible = el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length &&
  !el.closest('[inert],[hidden],[aria-hidden=true]') && getComputedStyle(el).visibility === 'visible';
const focus = node => node?.focus({preventScroll:true});

export function useSubjectPanel(React, subject, clearSelection) {
  const code = subject?.code;
  const restore = React.useRef(null);
  React.useLayoutEffect(() => {
    if (!code) {
      const pending = restore.current;
      restore.current = null;
      if (pending && location.pathname === '/') {
        const trigger = document.querySelector('[data-zsb-subject="' + pending + '"]');
        if (trigger && visible(trigger)) focus(trigger);
      }
      return;
    }
    restore.current = null;
    let retry, guard;
    const enter = () => {
      const panel = document.querySelector('aside[data-zsb-subject-panel="' + code + '"]');
      if (!panel) return false;
      panel.inert = false;
      const primary = panel.querySelector('button.zsb-btn-ink') || panel;
      focus(primary);
      // A compatibility mousedown can still steal focus before the existing
      // scene-touch.js guard cancels the synthetic click. A new, intentional
      // pointerdown or keypress ends this observation immediately.
      guard = new AbortController();
      const config = { once:true, capture:true, signal:guard.signal };
      const finish = () => guard.abort();
      document.addEventListener('pointerdown', finish, config);
      document.addEventListener('keydown', finish, config);
      document.addEventListener('click', event => {
        finish();
        if (!event.isTrusted || event.pointerType !== 'touch' || !primary.isConnected) return;
        if (event.defaultPrevented || !event.target.closest?.('button, a, input, select, textarea')) {
          focus(primary);
        }
      }, config);
      return true;
    };
    if (!enter()) retry = requestAnimationFrame(enter);
    return () => {guard?.abort(); if (retry != null) cancelAnimationFrame(retry);};
  }, [code]);
  if (!subject) return { attributes:{}, close: () => clearSelection(null) };

  function close() {
    restore.current = code;
    const node = document.querySelector('aside[data-zsb-subject-panel="' + code + '"]');
    // Framer keeps the old sheet mounted until its exit animation finishes.
    if (node) node.inert = true;
    clearSelection(null);
  }
  function onKeyDown(event) {
    if (event.defaultPrevented || event.nativeEvent?.isComposing) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab' || event.metaKey || event.altKey || event.ctrlKey) return;
    const panel = event.currentTarget;
    const stops = [...panel.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')].filter(visible);
    const active = document.activeElement;
    const first = stops[0], last = stops.at(-1);
    if (!first || active === panel || (event.shiftKey ? active === first : active === last)) {
      event.preventDefault();
      const next = event.shiftKey ? last : first;
      if (next) next.focus(); else focus(panel);
    }
  }
  return { attributes:{
    'data-zsb-subject-panel': code,
    'aria-label': subject.name + '学习导航', role:'dialog', tabIndex:-1, onKeyDown
  }, close };
}

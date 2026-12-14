// Only the task dock changes on shallow landscape screens.
// Keep the existing wide-screen preference entirely independent; never pre-write storage.
const compact = window.matchMedia('(min-width:768px) and (max-height:540px) and (orientation:landscape)');
function subscribe(notify) {
  compact.addEventListener('change', notify);
  return () => compact.removeEventListener('change', notify);
}
const current = () => compact.matches;
export function useShortDock(React, regularOpen) {
  const short = React.useSyncExternalStore(subscribe, current, current);
  const [open, setOpen] = React.useState(false);
  const focusNext = React.useRef(false);
  const focusToggle = React.useCallback(node => {
    if (node && focusNext.current && compact.matches) {
      focusNext.current = false;
      node.focus({preventScroll: true});
    }
  }, []);
  React.useLayoutEffect(() => {focusNext.current = false;}, [short]);
  return {
    short, open: short ? open : regularOpen,
    toggle(event) {
      focusNext.current = event.detail === 0;
      setOpen(value => !value);
    },
    attrs: short ? {
      ref: focusToggle,
      'data-task-switch': open ? 'close' : 'open',
      'aria-expanded': open,
      'aria-label': open ? '收起今日任务' : '展开今日任务',
    } : {},
    region: short ? {role:'region','aria-label':'今日任务', tabIndex:0} : {}
  };
}

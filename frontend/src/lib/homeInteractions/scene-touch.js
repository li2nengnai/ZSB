// In Chrome a touch can select once on pointerup, then hit a different,
// newly-mounted control when the browser synthesizes its click.
// Never wait out real input: the next pointerdown invalidates the old gesture.
const panelSelector = 'aside.zsb-facet-panel';
const branchSelector = 'button.absolute.will-change-transform.transition-opacity:empty';
let start = null, tap = null;
const clear = () => { start = tap = null; };
function onScene(e) {
  return location.pathname === '/' && e.isTrusted && e.pointerType === 'touch' &&
    e.isPrimary && e.target instanceof HTMLCanvasElement &&
    e.target.matches('canvas[data-engine^="three.js"]');
}
document.addEventListener('pointerdown', e => {
  clear();
  if (onScene(e)) start = {node: e.target, id: e.pointerId, x: e.clientX, y: e.clientY};
}, {capture:true, passive:true});
document.addEventListener('pointercancel', clear, true);
window.addEventListener('pagehide', clear);
document.addEventListener('pointerup', e => {
  const initial = start;
  clear();
  if (!initial || !onScene(e) || e.pointerId !== initial.id || e.target !== initial.node ||
      Math.hypot(e.clientX - initial.x, e.clientY - initial.y) >= 8 ||
      document.querySelector(panelSelector)) return;
  tap = {
    id:e.pointerId, at:e.timeStamp, x:e.clientX, y:e.clientY,
    slots:new Set(document.querySelectorAll(branchSelector))
  };
}, {capture:true, passive:true});
document.addEventListener('click', e => {
  const previous = tap;
  tap = null;
  if (!previous || location.pathname !== '/' || !e.isTrusted ||
      e.pointerType !== 'touch' || e.pointerId !== previous.id || e.detail === 0 ||
      e.timeStamp < previous.at || e.timeStamp - previous.at > 600 ||
      Math.abs(e.clientX - previous.x) > 1 || Math.abs(e.clientY - previous.y) > 1) return;
  const target = e.target.closest?.('button');
  const panel = document.querySelector(panelSelector);
  if (!target || !panel?.querySelector('.zsb-btn-ink')) return;
  // A newly opened workbench button, or one of the four slots that had
  // no children when this exact touch ended on the canvas.
  if (!(panel.contains(target) || (previous.slots.has(target) && target.childElementCount))) return;
  e.preventDefault();
  e.stopPropagation();
}, true);

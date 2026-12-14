// The graph handles two-finger camera input at normal size. Once a reading
// gesture has enlarged the *page*, let the browser pan and shrink it, even
// when the next gesture begins in the middle of a full-viewport graph.
const view = window.visualViewport;
if (view) {
  const sync = () => {
    document.documentElement.toggleAttribute('data-zsb-page-zoomed', view.scale > 1.01);
  };
  sync();
  view.addEventListener('resize', sync, {passive:true});
  window.addEventListener('pageshow', sync, {passive:true});
}

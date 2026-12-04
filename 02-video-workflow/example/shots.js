(() => {
  const {el, put, seg, E, shot} = R;
  for (const {id, t: from, t1: to, label, background, accent, box} of exampleTimeline.shots) {
    shot({
      id, from, to,
      build(root) {
        root.style.background = background;
        const [x, y, width, height] = box;
        const block = el('div', {text: label, css: {
          position: 'absolute', left: x + 'px', top: y + 'px',
          width: width + 'px', height: height + 'px', background: accent,
          display: 'grid', placeItems: 'center', color: background, font: 'bold 76px sans-serif',
        }}, root);
        return {block};
      },
      update(t, {block}) {
        const progress = E.glide(seg(t, from, from + 0.75));
        put(block, {y: 70 * (1 - progress), o: 0.5 + 0.5 * progress});
      },
    });
  }
})();

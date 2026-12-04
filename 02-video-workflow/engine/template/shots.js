(() => {
  const {el, put, E, seg, shot} = R;
  shot({
    id: 'S01', from: 0, to: R.END,
    build(root) {
      root.style.background = '#192a34';
      const title = el('div', {text: '写下这一期的标题', css: {
        position: 'absolute', left: '180px', top: '400px',
        color: '#f8f1dd', font: 'bold 110px sans-serif',
      }}, root);
      return {title};
    },
    update(t, {title}) {
      const progress = E.glide(seg(t, 0, 0.9));
      put(title, {x: 160 * (progress - 1), o: progress});
    },
  });
})();

(() => {
  const shots = [
    {id: 'S01', t: 0, t1: 2.5, label: 'START', vo: '起点',
      background: '#133047', accent: '#efb656', box: [180, 360, 560, 180]},
    {id: 'S02', t: 2.5, t1: 5, label: 'CHANGE', vo: '变化',
      background: '#244139', accent: '#9bd6ac', box: [670, 360, 560, 180]},
    {id: 'S03', t: 5, t1: 8, label: 'RESULT', vo: '落点',
      background: '#3e2b43', accent: '#eab3ca', box: [1150, 360, 560, 180]},
  ];
  const timeline = {end: shots.at(-1).t1, shots, subs: []};
  if (typeof module === 'object' && module.exports) module.exports = timeline;
  else window.exampleTimeline = timeline;
})();

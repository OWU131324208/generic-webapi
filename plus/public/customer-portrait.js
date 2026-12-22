(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const palettes = [
    { skin: '#f1c6a5', hair: '#493b35', shirt: '#7da08a', backdrop: '#eee5d6' },
    { skin: '#d99d78', hair: '#302c2c', shirt: '#d18463', backdrop: '#e8ebe0' },
    { skin: '#f3d7bd', hair: '#765344', shirt: '#738fa2', backdrop: '#eee2df' },
    { skin: '#ad7056', hair: '#25252a', shirt: '#8c7da5', backdrop: '#e7e5f0' },
    { skin: '#e8b98e', hair: '#8b6544', shirt: '#c6a453', backdrop: '#e8ecea' }
  ];

  function hash(text) {
    let value = 2166136261;
    for (const char of text || 'お客様') value = Math.imul(value ^ char.charCodeAt(0), 16777619);
    return value >>> 0;
  }

  function node(tag, attributes, parent) {
    const element = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes || {})) element.setAttribute(key, String(value));
    if (parent) parent.append(element);
    return element;
  }

  function createPortrait(name, satisfaction, compact = false, isVip = false) {
    const seed = hash(name);
    const palette = palettes[seed % palettes.length];
    const hairStyle = (seed >>> 3) % 4;
    const mood = satisfaction >= 80 ? 4 : satisfaction >= 60 ? 3 : satisfaction >= 40 ? 2 : satisfaction >= 20 ? 1 : 0;
    const moodLabels = ['ご立腹', '不満', '様子見', '少し落ち着いた', 'ほっとした'];
    const svg = node('svg', {
      viewBox: '0 0 120 132',
      role: 'img',
      'aria-label': `${name}${isVip ? '、重要なお客様' : ''}、${moodLabels[mood]}表情のイラスト`,
      focusable: 'false',
      preserveAspectRatio: 'xMidYMid meet'
    });

    node('rect', { x: 0, y: 0, width: 120, height: 132, rx: compact ? 26 : 30, fill: palette.backdrop }, svg);
    node('circle', { cx: 15 + (seed % 18), cy: 23, r: 2.5, fill: '#ffffff', opacity: '.7' }, svg);
    node('circle', { cx: 101 - (seed % 13), cy: 35, r: 3.5, fill: '#ffffff', opacity: '.58' }, svg);
    node('path', { d: 'M10 132c3-22 20-34 50-34s47 12 50 34', fill: palette.shirt }, svg);
    node('path', { d: 'M47 101l13 12 13-12-5-8H52z', fill: '#ffffff', opacity: '.78' }, svg);
    if (isVip) {
      node('circle', { cx: 82, cy: 107, r: 4.2, fill: '#c49a4c', stroke: '#fff7dc', 'stroke-width': 1.4 }, svg);
      node('circle', { cx: 82, cy: 107, r: 1.2, fill: '#fff7dc' }, svg);
    }
    node('rect', { x: 51, y: 86, width: 18, height: 20, rx: 8, fill: palette.skin }, svg);

    if (hairStyle === 0) {
      node('path', { d: 'M30 67c-9-27 1-50 21-55 22-6 48 5 43 42l-4 27-11 8-39-2-10-12z', fill: palette.hair }, svg);
    } else if (hairStyle === 1) {
      node('path', { d: 'M28 61C20 34 29 10 57 8c30-2 43 19 37 50l-4 40-12 7-5-25H43l-4 25-12-8z', fill: palette.hair }, svg);
    } else if (hairStyle === 2) {
      node('path', { d: 'M29 68C18 34 32 9 60 9s43 24 31 59l-5 45-12 5-5-37H48l-5 37-12-6z', fill: palette.hair }, svg);
    } else {
      node('path', { d: 'M29 69C18 39 29 12 53 10c24-8 49 9 39 51l-5 35-12 5-5-32H47l-5 32-12-5z', fill: palette.hair }, svg);
      for (const [cx, cy, radius] of [[39, 22, 12], [54, 15, 13], [70, 17, 13], [83, 27, 11]]) {
        node('circle', { cx, cy, r: radius, fill: palette.hair }, svg);
      }
    }

    node('circle', { cx: 32, cy: 62, r: 6, fill: palette.skin }, svg);
    node('circle', { cx: 88, cy: 62, r: 6, fill: palette.skin }, svg);
    node('ellipse', { cx: 60, cy: 60, rx: 28, ry: 35, fill: palette.skin }, svg);

    const fringePaths = [
      'M33 49C33 24 45 15 62 16c15 1 25 12 25 28-9-8-18-10-26-8-10 2-17 9-28 13z',
      'M32 49C33 21 47 15 61 15c18 0 28 15 26 33-7-9-14-11-19-10-7 0-11 8-18 8-7 0-11-3-18 3z',
      'M33 45C35 19 47 14 62 15c16 0 25 13 24 31-7-7-14-11-21-9-12 3-19 9-32 8z',
      'M32 47C34 20 49 13 62 15c17 1 25 15 24 32-9-8-14-13-23-11-10 2-17 11-31 11z'
    ];
    node('path', { d: fringePaths[hairStyle], fill: palette.hair }, svg);

    if (mood === 4) {
      node('path', { d: 'M43 61q6-7 12 0M65 61q6-7 12 0', fill: 'none', stroke: '#493b35', 'stroke-width': 2.7, 'stroke-linecap': 'round' }, svg);
    } else {
      node('path', {
        d: mood === 0 ? 'M44 61l11 3M65 64l11-3' : mood === 1 ? 'M44 62l11 1M65 63l11-1' : 'M44 60q5-3 11 0M65 60q5-3 11 0',
        fill: 'none', stroke: palette.hair, 'stroke-width': 2.8, 'stroke-linecap': 'round'
      }, svg);
      node('ellipse', { cx: 50, cy: 69, rx: 2.2, ry: mood === 0 ? 1.5 : 2.5, fill: '#382d2b' }, svg);
      node('ellipse', { cx: 70, cy: 69, rx: 2.2, ry: mood === 0 ? 1.5 : 2.5, fill: '#382d2b' }, svg);
    }
    node('path', { d: 'M59 69q-2 8 2 8', fill: 'none', stroke: '#c28f70', 'stroke-width': 1.7, 'stroke-linecap': 'round' }, svg);
    if (mood < 2) {
      node('path', { d: mood === 0 ? 'M50 91q10-10 20 0' : 'M51 91q9-6 18 0', fill: 'none', stroke: '#8e514d', 'stroke-width': 2.8, 'stroke-linecap': 'round' }, svg);
    } else if (mood === 2) {
      node('path', { d: 'M52 89h16', fill: 'none', stroke: '#8e514d', 'stroke-width': 2.6, 'stroke-linecap': 'round' }, svg);
    } else {
      node('path', { d: mood === 4 ? 'M49 85q11 16 22 0' : 'M50 86q10 13 20 0', fill: 'none', stroke: '#8e514d', 'stroke-width': 2.8, 'stroke-linecap': 'round' }, svg);
    }
    if ((seed % 5) === 0) {
      node('path', { d: 'M43 66h13m8 0h13m-21 0h8', fill: 'none', stroke: '#59625e', 'stroke-width': 1.8, 'stroke-linecap': 'round' }, svg);
      node('rect', { x: 40, y: 62, width: 17, height: 12, rx: 5, fill: 'none', stroke: '#59625e', 'stroke-width': 1.8 }, svg);
      node('rect', { x: 63, y: 62, width: 17, height: 12, rx: 5, fill: 'none', stroke: '#59625e', 'stroke-width': 1.8 }, svg);
    }
    return svg;
  }

  function render(target, name, satisfaction, compact = false, isVip = false) {
    if (!target) return;
    target.replaceChildren(createPortrait(name, satisfaction, compact, isVip));
  }

  window.CustomerPortrait = { render };
})();

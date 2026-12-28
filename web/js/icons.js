// Small line icons (24×24, drawn with the current text colour). Built with DOM methods only.
const SVG_NS = 'http://www.w3.org/2000/svg';

export const ICONS = {
  chevron: ['M6 9l6 6 6-6'],
  list: ['M9 6h11M9 12h11M9 18h11', 'M4 6h.01M4 12h.01M4 18h.01'],
  listOl: ['M10 6h10M10 12h10M10 18h10', 'M4 4.5l1.5-1V8', 'M3.6 11a1.2 1.2 0 0 1 2.3.4c0 .8-2.3 1.7-2.3 2.6h2.4', 'M3.6 16.4h2.2l-1.2 1.4a1.1 1.1 0 1 1-1 1.7'],
  image: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 3-3 4 4', 'M9 9h.01'],
  code: ['M9 8l-4 4 4 4M15 8l4 4-4 4'],
  emoji: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M8.5 14.5c1 1.3 2.2 2 3.5 2s2.5-.7 3.5-2', 'M9 9.5h.01M15 9.5h.01'],
  plus: ['M12 5v14M5 12h14'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  undo: ['M9 14L4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'],
  redo: ['M15 14l5-5-5-5', 'M20 9H10a6 6 0 0 0 0 12h3'],
  history: ['M3 12a9 9 0 1 0 2.6-6.4L3 8', 'M3 3v5h5', 'M12 7v5l3 2'],
  more: ['M5 12h.01M12 12h.01M19 12h.01'],
  kebab: ['M12 5h.01M12 12h.01M12 19h.01'],
  pencil: ['M4 20h4L19 9l-4-4L4 16v4z', 'M14 6l4 4'],
  eye: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  eyeOff: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M3 3l18 18'],
  trash: ['M4 7h16', 'M10 11v6M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
  folderPlus: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M12 10v6M9 13h6'],
  grip: ['M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01'],
  quote: ['M7 7h4v4c0 3-2 5-4 6', 'M15 7h4v4c0 3-2 5-4 6'],
  divider: ['M4 12h16'],
  indent: ['M4 6h16M10 12h10M4 18h16', 'M4 10l3 2-3 2'],
  outdent: ['M4 6h16M10 12h10M4 18h16', 'M7 10l-3 2 3 2'],
  eraser: ['M7 20h10', 'M5 15l7-10 7 5-6 8H8z'],
  bullet: ['M12 12h.01'],
  checkSquare: ['M4 4h16v16H4z', 'M8 12.5l3 3 5.5-6.5'],
  calendar: ['M4 6h16v14H4z', 'M4 10h16', 'M8 3v4M16 3v4'],
  palette: ['M12 3a9 9 0 0 0 0 18c1 0 1.6-.7 1.6-1.5 0-.5-.2-.8-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.2-4-7.5-9-7.5z',
    'M7.5 11.5h.01M9.5 7.5h.01M14.5 7.5h.01M17 11h.01'],
  shapeLine: ['M5 19L19 5'],
  shapeRect: ['M4.5 6.5h15v11h-15z'],
  shapeCircle: ['M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z'],
  fill: ['M5 11l6-6 7 7-6 6a1.4 1.4 0 0 1-2 0l-5-5a1.4 1.4 0 0 1 0-2z', 'M5 11h13', 'M20 15s-1.5 2-1.5 3a1.5 1.5 0 0 0 3 0c0-1-1.5-3-1.5-3z'],
  brush: ['M18.5 3.5a2 2 0 0 1 2.8 2.8L12 15.6 8.4 12z', 'M8 13c-2 0-3.5 1.5-3.5 3.5 0 1.3-.8 2.5-2 3 1 .7 2.3 1 3.5 1C8.5 20.5 10.5 18.6 10.5 16z'],
  text: ['M5 6V4h14v2', 'M12 4v16', 'M9 20h6'],
  rows: ['M4 5h16v5H4z', 'M4 14h16v5H4z'],
  grid: ['M4 4h7v9H4z', 'M13 4h7v5h-7z', 'M4 15h7v5H4z', 'M13 11h7v9h-7z'],
  sort: ['M7 4v16M4 7l3-3 3 3', 'M17 20V4M14 17l3 3 3-3'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  close: ['M6 6l12 12M18 6L6 18'],
  help: ['M7.6 8.2a4.4 4.4 0 1 1 6.5 3.9c-1.3.7-2.1 1.6-2.1 3.1v.6', 'M12 19.6h.01'],
  paperclip: ['M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.3-8.3a3.3 3.3 0 0 1 4.7 4.7l-8.3 8.3a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6'],
  move: ['M12 3v18M3 12h18', 'M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3'],
};

export function icon(name, className = 'ico') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  (ICONS[name] || []).forEach((d) => {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  });
  return svg;
}

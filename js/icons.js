// Interface icons: 24 grid, 2.5 stroke, currentColor. Decorative, so hidden from screen readers;
// the control around each icon carries the words.
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const ICON = {
  check: svg('<path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/>'),
  cross: svg('<path pathLength="1" d="M6.5 6.5l11 11"/><path pathLength="1" d="M17.5 6.5l-11 11"/>'),
  lock: svg('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
  flag: svg('<path d="M6 21V4M6 4.5h11l-2.5 4 2.5 4H6"/>'),
  book: svg('<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z"/>'),
  play: svg('<path d="M8 5.5v13l10-6.5z"/>'),
};

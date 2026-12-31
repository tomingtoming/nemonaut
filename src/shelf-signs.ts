// The drawn signs of the buttons over the parts library (library-plan.ts), 24 × 24, lines only.
const SIGNS: Readonly<Record<string, string>> = {
  all: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  crew: 'M9 4h6l5 14q-8 4-16 0zM9 11h6',
  body: 'M6 6c0-4 12-4 12 0v12c0 4-12 4-12 0zM6 6c0 4 12 4 12 0',
  rocket: 'M9 2h6v5l4 9H5l4-9zM8 19l-1 3M12 19v3M16 19l1 3',
  jet: 'M12 3a9 9 0 1 0 .01 0M12 10a2 2 0 1 0 .01 0M12 10V4M14 12h6M12 14v6M10 12H4',
  turn: 'M20 13a8 8 0 1 1-3-7M17.5 1.500V6.500H12.500M12 11a2 2 0 1 0 .01 0',
  split: 'M6 2h12v6H6zM6 16h12v6H6zM3 12h3M10.500 12h3M18 12h3',
  land: 'M3 10a9 8 0 0 1 18 0zM3 10l9 9 9-9M12 10v9M10 19h4v3h-4z',
  wing: 'M2 18L15 5h6l-5 13zM11 18l2-4h4.500',
  wheel: 'M12 3a9 9 0 1 0 .01 0M12 8.500a3.500 3.500 0 1 0 .01 0',
  power: 'M13 2L5 14h6l-1 8 9-13h-6z',
  radio: 'M4 6a11 11 0 0 0 14 14zM11 13l6-6M18 4.500a1.500 1.500 0 1 0 .01 0M7 19l-2 3h7',
  frame: 'M2 6h20v12H2zM2 18L8.700 6l6.600 12L22 6',
  ship: 'M2 13h20l-4 7H6zM7 13V8h7v5M10.500 8V3'
};
/** The sign of a button as markup. */
export const shelfSign = (id: string): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${SIGNS[id]}"/></svg>`;
export const hasSign = (id: string): boolean => id in SIGNS;

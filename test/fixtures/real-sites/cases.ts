// Historical references resolve via docs/REAL_SITE_REGRESSION.md. Coordinates are CSS px.
export const desktop = { width: 1440, height: 900 };
export const mobile = { width: 390, height: 844 };
export type Edges = readonly [left: number, top: number, right: number, bottom: number];
type Patch = readonly [x: number, y: number, width: number, height: number];

export interface Control {
  id: string;
  bounds: Edges;
  text: string;
  tag: 'a' | 'div' | 'button';
  font: readonly [size: number, weight: number];
  radius: number;
  background: number;
  foreground: number;
  // Original artwork is replaced by bars with these offsets from the rounded box origin.
  marks: readonly Patch[];
  leadingIcon?: boolean;
}

const area = {
  text: 'Zone', tag: 'a', font: [16, 400], radius: 4,
  background: 0x007bff, foreground: 0xffffff,
  marks: [[16, 15, 29, 11.5]],
} as const;
const chooser = {
  text: 'Collection', tag: 'div', font: [15, 400], radius: 5, foreground: 0xffffff,
} as const;

// A passing neighbor prevents a first-control fallback from satisfying the target checks.
export const neighbor: Control = {
  ...area, id: 'neighbor', bounds: [24, 96, 86, 136], background: 0x173354,
};

export const contrast = [
  {
    id: 'admin-area-wide', source: 'AdminLTE layer-0 F-1 A-18', viewport: desktop,
    input: { ...area, id: 'area', bounds: [790.06, 298.98, 851.94, 338.98] },
    expected: { ratio: 3.98, delta: -0.52, ink: [806, 314, 835, 325.5] },
  },
  {
    id: 'admin-area-small', source: 'AdminLTE layer-0 F-1 A-16', viewport: mobile,
    input: { ...area, id: 'area', bounds: [229.23, 478.02, 291.11, 518.02] },
    expected: { ratio: 3.98, delta: -0.52, ink: [245, 493, 274, 504.5] },
  },
  {
    id: 'admin-nav-wide', source: 'AdminLTE layer-1 F-1 A-2', viewport: desktop,
    input: {
      ...area, id: 'nav', bounds: [8, 186, 242, 226], text: 'Overview',
      marks: [[19.5, 11.5, 20, 15.5], [50, 14, 70.5, 12.5]],
    },
    expected: { ratio: 3.98, delta: -0.52, ink: [58, 200, 128.5, 212.5] },
  },
  {
    id: 'table-chooser-wide', source: 'DataTables F-1 A-2', viewport: desktop,
    input: {
      ...chooser, id: 'chooser', bounds: [1103.86, 15, 1211.5, 56], background: 0x4588d9,
      marks: [[9.5, 15.5, 89, 12]],
    },
    expected: { ratio: 3.64, delta: -0.86, ink: [1113.5, 30.5, 1202.5, 42.5] },
  },
  {
    id: 'table-chooser-small', source: 'DataTables F-2 A-2', viewport: mobile,
    input: {
      ...chooser, id: 'chooser', bounds: [227.61, 81.17, 335.25, 122.17], background: 0x4386d8,
      marks: [[9.5, 15.5, 89.5, 12]],
    },
    expected: { ratio: 3.72, delta: -0.78, ink: [237, 96.5, 326.5, 108.5] },
  },
  {
    id: 'tabler-report-wide', source: 'Tabler F-1 A-14', viewport: desktop,
    input: {
      id: 'report', bounds: [1182.94, 174, 1364, 214], text: 'Generate summary',
      tag: 'a', font: [14, 500], radius: 6, background: 0x1879d4, foreground: 0xfafafa,
      marks: [[16.5, 13.5, 13, 13], [45.5, 15, 118, 12.5]],
    },
    expected: { ratio: 4.26, delta: -0.24, ink: [1228.5, 189, 1346.5, 201.5] },
  },
] as const satisfies readonly {
  id: string; source: string; viewport: typeof desktop; input: Control;
  expected: { ratio: number; delta: number; ink: Edges };
}[];

export const overflow = {
  id: 'table-scroll-small', source: 'DataTables F-1 A-8', viewport: mobile,
  expected: { rootWidth: 524, delta: 134, bounds: [15, 522.17, 524.2, 1401.17] },
} as const;

const button = {
  tag: 'button', font: [15, 400], radius: 3, background: 0xeeeeee, foreground: 0x222222,
} as const;

export const pagination = [
  {
    ...button, id: 'number', text: '3', bounds: [1004.88, 847.5, 1046.05, 881.75],
    marks: [[16.5, 11.5, 8, 11.5]],
  },
  {
    ...button, id: 'next', text: '›', bounds: [1177.84, 847.5, 1216.3, 881.75],
    marks: [[17, 15, 4.5, 6.5]],
  },
  {
    ...button, id: 'last', text: '»', bounds: [1218.3, 847.5, 1260, 881.75],
    marks: [[17, 15, 7.5, 6.5]],
  },
] as const satisfies readonly Control[];

export const search = [
  { id: 'gov-search-wide', viewport: desktop, bounds: [820, 701.41, 870, 751.41] },
  { id: 'gov-search-small', viewport: mobile, bounds: [316, 781.19, 366, 831.19] },
] as const;

export const products = [
  { card: '#one', bounds: [24, 422.94, 183, 767.59], action: '#more', link: [49, 680.59, 158, 742.59] },
  { card: '#two', bounds: [207, 422.94, 366, 767.59], action: '#buy', link: [233.23, 704.59, 339.77, 742.59] },
] as const;

// Synthetic companion to the MUI investigation, never a site finding.
const chip = { ...button, font: [13, 600], radius: 16, leadingIcon: true } as const;
export const wordsDown = [
  {
    ...chip, id: 'moved', text: 'Double Label', bounds: [16, 16, 149.75, 42],
    marks: [[11, 4, 18, 18], [31.5, 10.5, 41, 12.5], [78, 10.5, 44, 12.5]],
  },
  {
    ...chip, id: 'peer', text: 'Single', bounds: [157.75, 16, 241.66, 42],
    marks: [[11, 4, 18, 18], [31, 7, 41, 10.5]],
  },
] as const satisfies readonly Control[];

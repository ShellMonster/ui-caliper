import { expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1">' +
  '<rect width="1" height="1" opacity=".7"/></svg>';
const image = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

it.each([
  ['overlapping', 'after', 'z-index:-1', false],
  ['parent', 'before', 'z-index:-1', false],
  ['sibling', 'after', 'background:linear-gradient(transparent,rgba(0,0,0,0))', false],
  ['sibling', 'before', 'background:transparent', false],
  ['sibling', 'after', 'content:none', false],
  ['sibling', 'before', 'pointer-events:none', true],
  ['parent', 'before', 'background:#000b', true],
  ['sibling', 'after', 'background:linear-gradient(#000b,#0008)', true],
  ['sibling', 'before', 'background:#000b', true],
  ['parent', 'after', 'background:linear-gradient(#000b,#0008)', true],
  ['parent', 'before', 'background:none', false],
  ['sibling', 'after', 'visibility:hidden', false],
  ['sibling', 'before', 'opacity:0', false],
  ['parent', 'after', 'width:24px;height:24px', false],
  ['sibling', 'before', 'transform:translateX(100%)', false],
  ['sibling', 'after', 'display:none', false],
  ['hidden', 'before', 'background:#000b', false],
] as const)('checks %s::%s with %s', async (host, pseudo, css, covered) => {
  const front = '<div role="dialog"><button id="weak">Details</button></div>';
  const html = `<!doctype html><style>
    button {font:16px Arial;width:140px;height:40px;border:0;background:white;color:#999}
    #save {background:#0052cc;color:white}
    #host {${host === 'overlapping' ? 'position:absolute;inset:0' : ''}}
    #host::${pseudo} {content:"";position:fixed;inset:0;z-index:2;background:#000b;${css}}
    [role] {position:fixed;left:80px;top:120px;width:340px;height:120px;background:white;z-index:3}
  </style><button id="save">Save</button><button id="page">Account</button>
  <div id="host" ${host === 'hidden' ? 'hidden' : ''}>${host === 'parent' ? front : ''}</div>
  ${host === 'parent' ? '' : front}`;
  const { results } = await scanUrls({
    waitForReady: page => page.waitForLoadState('load'),
    urls: [`data:text/html,${encodeURIComponent(html)}`],
    viewports: [VIEWPORT_PRESETS['13inch']],
    captureScreenshots: 'never', exploreLayers: true, maxLayersPerPage: 1, isolateWatermarks: false,
  });
  expect(results.map(r => r.error)).toEqual([undefined, undefined]);
  expect(results.map(r => r.layer?.kind)).toEqual(['base', 'dialog']);
  expect(results.flatMap(r => r.analysis.findings.filter(f => f.rule === 'low-contrast-text')
    .map(f => f.subject.selector))).toEqual(covered ? ['#weak'] : ['#page', '#weak']);
  expect(results.map(r => r.opticalSkipReason)).toEqual([covered ? 'backdrop' : undefined, undefined]);
});

it.each([
  ['before', 1, 2],
  ['after', 2, 2],
  ['before', 2, -1],
  ['after', 2, 4],
] as const)('orders a boxless host::%s image for menu budget %i at z=%i', async (pseudo, limit, z) => {
  const html = `<!doctype html><style>
    button {font:16px Arial;width:140px;height:40px;border:0;background:white;color:#999}
    #host {display:contents}
    #host::${pseudo} {content:"";position:fixed;inset:0;z-index:${z};background:${image}}
    [role] {position:fixed;left:80px;top:120px;width:340px;height:120px;background:white;z-index:1}
    #front {left:480px;z-index:3}
  </style><button id="page">Account</button>
  <div role="menu"><button id="lower">Review</button></div>
  <div id="host"><div id="front" role="menu"><button id="details">Details</button></div></div>`;
  const { results } = await scanUrls({
    waitForReady: page => page.waitForLoadState('load'),
    urls: [`data:text/html,${encodeURIComponent(html)}`],
    viewports: [VIEWPORT_PRESETS['13inch']],
    captureScreenshots: 'never', exploreLayers: true, maxLayersPerPage: limit, isolateWatermarks: false,
  });
  expect(results.map(r => r.error)).toEqual(Array(limit + 1).fill(undefined));
  expect(results.map(r => r.layer?.kind)).toEqual(['base', 'menu', 'menu'].slice(0, limit + 1));
  const covered = z > 0 ? 'backdrop' : undefined;
  expect(results.map(r => r.opticalSkipReason)).toEqual(
    [covered, covered, z > 3 ? 'backdrop' : undefined].slice(0, limit + 1));
  expect(results.flatMap(r => r.analysis.findings.filter(f => f.rule === 'low-contrast-text')
    .map(f => f.subject.selector))).toEqual([
      ...(covered ? [] : ['#page', '#lower']),
      ...(limit === 2 && z < 3 ? ['#details'] : []),
    ]);
});

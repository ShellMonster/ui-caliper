import { expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';

it.each([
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
    #host::${pseudo} {content:"";position:fixed;inset:0;z-index:2;background:#000b;${css}}
    [role] {position:fixed;left:80px;top:120px;width:340px;height:120px;background:white;z-index:3}
  </style><button id="save">Save</button><button id="page">Account</button>
  <div id="host" ${host === 'hidden' ? 'hidden' : ''}>${host === 'parent' ? front : ''}</div>
  ${host === 'parent' ? '' : front}`;
  const { results } = await scanUrls({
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

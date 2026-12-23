import { link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  analyzeAtomsAndOptical, analyzeDomLayoutRules, diffScanFindings, resolveSafeAreaInsets,
  scanUrls, summarizeReportCoverage, summarizeViewCoverage, VIEWPORT_PRESETS,
  type PageScanResult, type ScanView, type VisualAtom,
} from '../src/index.js';
import { unpackExtractedVisualAtomsResult } from '../src/adapters/web/extractor/wire/decode.js';
import { buildCliSummaryJson } from '../src/interfaces/coverage-output.js';
import { writeNativeReports } from '../src/runtime/node-pipeline.js';

vi.mock(import('../src/adapters/web/extractor/wire/decode.js'), async original => {
  const mod = await original();
  return { ...mod, unpackExtractedVisualAtomsResult: vi.fn(mod.unpackExtractedVisualAtomsResult) };
});

it('uses JSON IPC for base and overlay, records budgets and verifies contrast per semantic target', async () => {
  vi.mocked(unpackExtractedVisualAtomsResult).mockClear();
  const buttons = Array.from({ length: 10 }, (_, i) => `<button data-testid="b${i}">Button ${i}</button>`).join('');
  const server = createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><style>button{width:104px;height:38px;background:white;color:#ccc;margin:10px}</style>${buttons}`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing port');
    const opts = {
      urls: [`http://127.0.0.1:${address.port}/`], viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never', readySelector: 'button', waitAfterLoadMs: 0,
    } as const;
    const { results } = await scanUrls(opts);
    const pages: readonly PageScanResult[] = results;
    expect(pages[0].error).toBeUndefined();
    expect(summarizeReportCoverage(results).completeCoverageClaimed).toBe(false);
    expect(summarizeViewCoverage(results[0]).available).toBe(true);
    expect(results[0].analysis.coverage?.atoms).toMatchObject({ stopReason: 'complete', budgetReached: false });

    const { results: [after] } = await scanUrls({ ...opts, beforeScan: async page => {
      await page.evaluate(() => {
        const [fixed, dropped, disabled] = document.querySelectorAll('button');
        fixed.style.color = 'black';
        dropped.style.width = '600px';
        disabled.disabled = true;
        document.body.append(fixed); // Move the target to a different run-local ID.
      });
    } });
    const change = (view: ScanView, testId: string) =>
      diffScanFindings(results, [view], { sameConfiguration: true })
        .find(c => c.before?.rule === 'low-contrast-text' && c.before.subject.testId === testId)?.status;
    const coverage = after.analysis.coverage!;
    const optical = coverage.optical;
    const id = (testId: string) => after.analysis.decisions.find(d => d.testId === testId)!.atomId;
    expect(id('b0')).not.toBe(results[0].analysis.decisions.find(d => d.testId === 'b0')!.atomId);
    expect(optical.probedOpticalAtomIds).toContain(id('b0'));
    expect(optical.probedOpticalAtomIds).not.toContain(id('b1'));
    expect(change(after, 'b0')).toBe('resolved');
    expect(change(after, 'b1')).toBe('unverified');
    expect(change(after, 'b2')).toBe('unverified');
    expect(change(after, 'b3')).toBe('persisting');
    for (const probedOpticalAtomIds of [undefined, []]) {
      expect(change({ ...after, analysis: { ...after.analysis, coverage: {
        ...coverage, optical: { ...optical, probedOpticalAtomIds },
      } } }, 'b0')).toBe('unverified');
    }

    const layered = await scanUrls({ ...opts, exploreLayers: true, extractOptions: { maxAtoms: 7 },
      beforeScan: async page => {
        await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
          '<div role="dialog" style="position:fixed;top:300px;background:white"><button>Dialog</button></div>'));
      },
    });
    expect(layered.results).toHaveLength(2);
    expect(layered.results[0].analysis.coverage).toMatchObject({
      extractionConfidence: 'low-coverage', geometry: { truncated: true },
      atoms: { retained: 7, stopReason: 'max-atoms', budgetReached: true },
    });
    expect(layered.results[1].analysis.coverage?.atoms).toMatchObject({ stopReason: 'complete', budgetReached: false });
    const calls = vi.mocked(unpackExtractedVisualAtomsResult).mock.calls;
    expect(calls).toHaveLength(4);
    expect(calls.every(([raw]) => typeof raw === 'string')).toBe(true);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}, 20000);

const webFixture = (html: string) => ({
  urls: [`data:text/html;charset=utf-8,${encodeURIComponent('<!doctype html>' + html)}`],
  viewports: [VIEWPORT_PRESETS['13inch']], captureScreenshots: 'never', readySelector: 'button', waitAfterLoadMs: 0,
} as const);

it('does not borrow passing contrast from a different button at the same position', async () => {
  const opts = webFixture(`<style>button{width:104px;height:38px;background:white;color:black;margin:10px}</style>
    <button style="color:#ccc">Pay now</button><button>Cancel</button>
    <button style="color:#ccc">Save draft</button>
    ${Array.from({ length: 6 }, (_, i) => `<button>Option ${i}</button>`).join('')}`);
  const { results: before } = await scanUrls(opts);
  const { results: [after] } = await scanUrls({ ...opts, beforeScan: async page => {
    await page.evaluate(() => {
      const [pay, cancel, save] = document.querySelectorAll('button');
      pay.style.width = '600px';
      pay.before(cancel);
      save.style.color = 'black';
    });
  } });
  const finding = before[0].analysis.findings.find(f => f.rule === 'low-contrast-text' && f.subject.label.includes('Pay now'))!;
  expect(finding.subject).toMatchObject({ selector: 'button:nth-of-type(1)', label: 'button "Pay now"' });
  const decisions = after.analysis.decisions;
  const cancel = decisions.find(d => d.selector === finding.subject.selector)!;
  const pay = decisions.find(d => d.label === finding.subject.label)!;
  expect(cancel.label).toBe('button "Cancel"');
  const optical = after.analysis.coverage!.optical;
  expect(optical.probedOpticalAtomIds).not.toContain(pay.atomId);
  expect(optical.contrastPassedAtomIds).toContain(cancel.atomId);
  const change = (view: ScanView, text: string) => diffScanFindings(before, [view], { sameConfiguration: true })
    .find(c => c.before?.rule === 'low-contrast-text' && c.before.subject.label.includes(text))?.status;
  expect(change(after, 'Pay now')).toBe('unverified');
  expect(change(after, 'Save draft')).toBe('resolved');
  const save = decisions.find(d => d.label.includes('Save draft'))!;
  const withIdentity = (label: string, kind = save.kind) => change({ ...after, analysis: {
    ...after.analysis, decisions: decisions.map(d => d === save ? { ...d, label, kind } : d),
  } }, 'Save draft');
  expect(withIdentity('  ')).toBe('unverified');
  expect(withIdentity(save.label, 'heading')).toBe('unverified');
  expect(withIdentity('  button "Save   draft"  ')).toBe('resolved');
}, 15000);

it('reports malformed initial dialog JSON as a partial scan and continues with other layers', async () => {
  const opts = webFixture(`<button>Base</button>
    <div role="dialog" aria-label="Broken" style="position:fixed;top:100px;background:white">
      <button data-testid="broken">First</button></div>
    <div role="dialog" aria-label="Healthy" style="position:fixed;top:300px;background:white">
      <button>Second</button></div>
    <script>
      const stringify = JSON.stringify;
      JSON.stringify = (value, ...args) => value?.stats && value.atoms?.some(a => a.testId === 'broken')
        ? '{' : stringify(value, ...args);
    </script>`);
  const { results } = await scanUrls({ ...opts, exploreLayers: true, checkPillOptical: false });
  expect(results.map(v => v.layer?.label)).toEqual(['主页面', 'Healthy']);
  expect(results[0].layerAttempts).toMatchObject([{
    label: 'Broken', status: 'failed', error: expect.stringMatching(/initial dialog.*JSON/i),
  }]);
  expect(buildCliSummaryJson(results)).toMatchObject({
    partial: true, allFailed: false, totalErrors: 1, failures: [{ phase: 'layers' }],
  });
}, 15000);

const viewport = { width: 400, height: 800 };
const button: VisualAtom = {
  id: 'a', tag: 'button', kind: 'control', subKind: 'button', label: 'Buy', selector: '#a',
  ancestorAtomIds: [], regionId: 'main',
  rect: { left: 20, right: 120, top: 730, bottom: 780, width: 100, height: 50, midX: 70, midY: 755 },
};

it('resolves measured edges in the SDK before explicit overrides and inferred defaults', () => {
  const snapshotSafeArea = { source: 'window-insets', insets: { top: 40, bottom: 36 },
    edgeSources: { bottom: 'accessibility-tree' } } as const;
  const resolved = resolveSafeAreaInsets('android', viewport, undefined, snapshotSafeArea);
  expect(resolved).toMatchObject({ status: 'measured', top: { source: 'window-insets' },
    bottom: { source: 'accessibility-tree', confirmed: true } });
  const input = { platform: 'android', atoms: [button], viewport, snapshotSafeArea } as const;
  const result = analyzeAtomsAndOptical(input);
  expect(result.coverage?.safeArea).toEqual(resolved);
  expect(result.findings.find(f => f.rule === 'safe-area-violation')?.spacingMetrics?.evidenceSource)
    .toBe('accessibility-tree');
  const override = analyzeAtomsAndOptical({ ...input, spacingOptions: {
    snapshotSafeArea: { source: 'accessibility-tree', insets: { bottom: 38 }, edgeSources: { bottom: 'window-insets' } },
  } });
  expect(override.coverage?.safeArea).toMatchObject({ status: 'mixed',
    top: { source: 'heuristic-default', confirmed: false }, bottom: { source: 'window-insets', inset: 38 } });
  expect(analyzeAtomsAndOptical({ ...input, spacingOptions: { safeAreaInsets: { bottom: 0 } } })
    .coverage?.safeArea.bottom).toEqual({ source: 'explicit-config', confirmed: true, inset: 0 });
});

it('serializes each tied candidate once per sort and retains the canonical first 80 of 5000', () => {
  let reads = 0;
  const atoms = Array.from({ length: 5000 }, (_, i) => {
    const left = 20 + ((i * 3571) % 5000) / 100;
    return { ...button, wrappedLineCount: 3, contentBounds: {
      get left() { reads++; return left; }, top: 732, right: 100, bottom: 760,
    } };
  });
  const expected = atoms.map(a => a.contentBounds.left).sort().slice(0, 80);
  for (const order of [atoms, [...atoms].reverse()]) {
    reads = 0;
    const result = analyzeDomLayoutRules(order, viewport);
    // subject and anchor each contain the same bounds. Count reads instead of timing a busy CI host.
    expect(reads).toBe(2 * atoms.length);
    expect(result.findings.map(f => f.subject.contentBounds!.left)).toEqual(expected);
    expect(result.truncation?.findings?.attempted).toBe(5000);
  }
});

it.each(['hard', 'symbolic'])('preserves JSON when HTML is a %s link to the same file', async kind => {
  const dir = await mkdtemp(join(tmpdir(), 'caliper-glue-'));
  try {
    const json = join(dir, 'report.json');
    const html = join(dir, 'report.html');
    await writeFile(json, 'old');
    await (kind === 'hard' ? link : symlink)(json, html);
    const reports = await writeNativeReports([], dir, undefined, undefined, []);
    expect(reports.reportJsonPath).toBe(json);
    expect(reports.reportHtmlPath).toBeUndefined();
    expect(reports.reportWriteErrors).toEqual([expect.stringMatching(/report\.html.*conflicts.*report\.json/)]);
    expect(JSON.parse(await readFile(json, 'utf8'))).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

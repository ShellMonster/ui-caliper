import { afterAll, describe, expect, it } from 'vitest';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
} from '../../kit/browser-pool/index.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';

const VP: ViewportPreset = {
  id: 'w4-l0-desktop',
  label: 'W4 L0 Desktop 1024x720',
  width: 1024,
  height: 720,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #f8fafc; color: #0f172a; }';

afterAll(async () => {
  await closeSharedBrowser();
});

describe('W4-2 RealChr Closure [1/4]: L0 form-label-control-misalign, pill-group-text-padding-drift, icon-text-contact', () => {
  it('form-label-control-misalign: +6px label/input drift TP, ±1px knife-edge 0 FP, and multi-line textarea top-aligned 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'form-misalign-tp',
          html: `<form style="padding:40px;width:520px;display:flex;flex-direction:column;gap:20px;">
            <div style="display:flex;align-items:flex-start;gap:12px;">
              <label id="lbl-bad" for="inp-bad" style="display:inline-block;width:110px;height:20px;line-height:20px;margin-top:2px;font-size:14px;">Email</label>
              <input id="inp-bad" type="text" value="alice@example.test" style="width:260px;height:36px;padding:0 10px;border:1px solid #94a3b8;border-radius:6px;background:#fff;font-size:14px;" />
            </div>
            <div style="display:flex;align-items:center;gap:12px;">
              <label id="lbl-ref" for="inp-ref" style="display:inline-block;width:110px;height:20px;line-height:20px;font-size:14px;">Name</label>
              <input id="inp-ref" type="text" value="Alice" style="width:260px;height:36px;padding:0 10px;border:1px solid #94a3b8;border-radius:6px;background:#fff;font-size:14px;" />
            </div>
          </form>`,
        },
        {
          id: 'form-knife-clean',
          html: `<form style="padding:40px;width:520px;display:flex;flex-direction:column;gap:20px;">
            <div style="display:flex;align-items:flex-start;gap:12px;">
              <label id="lbl-k1" for="inp-k1" style="display:inline-block;width:110px;height:20px;line-height:20px;margin-top:9px;font-size:14px;">Email</label>
              <input id="inp-k1" type="text" value="alice@example.test" style="width:260px;height:36px;padding:0 10px;border:1px solid #94a3b8;border-radius:6px;background:#fff;font-size:14px;" />
            </div>
          </form>`,
        },
        {
          id: 'form-textarea-hn',
          html: `<form style="padding:40px;width:520px;display:flex;flex-direction:column;gap:20px;">
            <div style="display:flex;align-items:flex-start;gap:12px;">
              <label id="lbl-bio" for="ta-bio" style="display:inline-block;width:110px;height:20px;line-height:20px;margin-top:8px;font-size:14px;">Notes</label>
              <textarea id="ta-bio" rows="4" style="width:260px;height:96px;padding:8px 10px;border:1px solid #94a3b8;border-radius:6px;background:#fff;font-size:14px;">Multi-line description text</textarea>
            </div>
            <div style="display:flex;align-items:center;gap:12px;">
              <label id="lbl-tag" for="inp-tag" style="display:inline-block;width:110px;height:20px;line-height:20px;font-size:14px;">Tag</label>
              <input id="inp-tag" type="text" value="alpha" style="width:260px;height:36px;padding:0 10px;border:1px solid #94a3b8;border-radius:6px;background:#fff;font-size:14px;" />
            </div>
          </form>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sections',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    const tpFindings = results
      .get('form-misalign-tp')!
      .analysis.findings.filter((f) => f.rule === 'form-label-control-misalign');
    expectFindingContract(tpFindings, {
      rule: 'form-label-control-misalign',
      subject: '#lbl-bad',
      anchor: '#inp-bad',
      axis: 'y',
      signedDelta: -6,
      tolerance: 1.5,
    });

    expectCleanWithExecutionProof(results.get('form-knife-clean')!.analysis, {
      expectedTargets: ['#lbl-k1', '#inp-k1'],
      forbidRules: ['form-label-control-misalign'],
    });

    expectCleanWithExecutionProof(results.get('form-textarea-hn')!.analysis, {
      expectedTargets: ['#lbl-bio', '#lbl-tag', '#inp-tag'],
      forbidRules: ['form-label-control-misalign'],
    });
  });

  it('pill-group-text-padding-drift: sibling pill vertical padding drift TP vs cross-group / height-mismatch 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'pill-drift-tp',
          html: `<div style="padding:40px;display:flex;gap:14px;align-items:center;">
            <button id="p-a" style="width:112px;height:36px;padding:0 12px;background:#0f172a;color:#fff;border:0;border-radius:18px;font-size:14px;line-height:36px;display:flex;align-items:center;justify-content:center;">SAVE</button>
            <button id="p-b" style="width:112px;height:36px;padding:0 12px;background:#0f172a;color:#fff;border:0;border-radius:18px;font-size:14px;line-height:36px;display:flex;align-items:center;justify-content:center;">EDIT</button>
            <button id="p-c" style="width:112px;height:36px;padding:6px 12px 0 12px;background:#0f172a;color:#fff;border:0;border-radius:18px;font-size:14px;line-height:30px;display:flex;align-items:center;justify-content:center;">SEND</button>
          </div>`,
          analyzeOptions: {
            checkPillOptical: true,
            pillOpticalOptions: { minAsymmetry: 8, groupDriftMin: 1.5 },
          },
        },
        {
          id: 'pill-uniform-clean',
          html: `<div style="padding:40px;display:flex;gap:14px;align-items:center;">
            <button id="pu-a" style="width:112px;height:36px;padding:0 12px;background:#0f172a;color:#fff;border:0;border-radius:18px;font-size:14px;line-height:36px;display:flex;align-items:center;justify-content:center;">SAVE</button>
            <button id="pu-b" style="width:112px;height:36px;padding:0 12px;background:#0f172a;color:#fff;border:0;border-radius:18px;font-size:14px;line-height:36px;display:flex;align-items:center;justify-content:center;">EDIT</button>
            <button id="pu-c" style="width:112px;height:36px;padding:0 12px;background:#0f172a;color:#fff;border:0;border-radius:18px;font-size:14px;line-height:36px;display:flex;align-items:center;justify-content:center;">SEND</button>
          </div>`,
          analyzeOptions: { checkPillOptical: true },
        },
        {
          id: 'pill-height-mismatch-hn',
          html: `<div style="padding:40px;display:flex;gap:14px;align-items:center;">
            <button id="ph-a" style="width:112px;height:32px;padding:0 12px;background:#0f172a;color:#fff;border:0;border-radius:16px;font-size:14px;line-height:32px;display:flex;align-items:center;justify-content:center;">SAVE</button>
            <button id="ph-b" style="width:112px;height:44px;padding:8px 12px 0 12px;background:#0f172a;color:#fff;border:0;border-radius:22px;font-size:14px;line-height:36px;display:flex;align-items:center;justify-content:center;">SEND</button>
          </div>`,
          analyzeOptions: {
            checkPillOptical: true,
            pillOpticalOptions: { minAsymmetry: 8, groupDriftMin: 1.5 },
          },
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
      },
    );

    const driftFindings = results
      .get('pill-drift-tp')!
      .analysis.findings.filter((f) => f.rule === 'pill-group-text-padding-drift');
    expectFindingContract(driftFindings, {
      rule: 'pill-group-text-padding-drift',
      subject: '#p-c',
      anchor: '#p-a',
      axis: 'optical',
      signedDelta: 6,
      tolerance: 2.0,
    });

    expectCleanWithExecutionProof(results.get('pill-uniform-clean')!.analysis, {
      expectedTargets: ['#pu-a', '#pu-b', '#pu-c'],
      requireOpticalExecuted: true,
      minOpticalEvaluated: 3,
      forbidRules: ['pill-group-text-padding-drift'],
    });

    // Height delta 12px > 4px isolates pills from peer row comparison => 0 FP
    expectCleanWithExecutionProof(results.get('pill-height-mismatch-hn')!.analysis, {
      expectedTargets: ['#ph-a', '#ph-b'],
      requireOpticalExecuted: true,
      minOpticalEvaluated: 2,
      forbidRules: ['pill-group-text-padding-drift'],
    });
  });

  it('icon-text-contact: negative-margin SVG+text pixel collision TP vs 2px clean clearance 0 FP & Phase A borderless link 0 FP', async () => {
    const CYAN_ICON = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto;"><rect x="0" y="1" width="16" height="14" fill="#38bdf8"/></svg>`;
    const results = await runBatchStaticCases(
      [
        {
          id: 'icon-contact-tp',
          html: `<div style="padding:40px;display:flex;gap:16px;">
            <button id="btn-touch" style="display:inline-flex;align-items:center;justify-content:center;width:150px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              <span style="display:inline-flex;margin-right:-2px;">${CYAN_ICON}</span><span>DEPLOY</span>
            </button>
          </div>`,
        },
        {
          id: 'icon-clear-clean',
          html: `<div style="padding:40px;display:flex;gap:16px;">
            <button id="btn-clear" style="display:inline-flex;align-items:center;justify-content:center;gap:4px;width:150px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              ${CYAN_ICON}<span>DEPLOY</span>
            </button>
          </div>`,
        },
        {
          id: 'phase-a-borderless-link-clean',
          html: `<div style="padding:40px;background:#ffffff;display:flex;gap:20px;align-items:center;">
            <a id="cjk-link-1" href="#edit" style="color:#1e293b;text-decoration:none;font-size:14px;line-height:20px;font-weight:400;">编辑配置</a>
            <a id="cjk-link-2" href="#view" style="color:#1e293b;text-decoration:none;font-size:14px;line-height:20px;font-weight:400;">查看详情</a>
            <button id="cjk-btn-1" style="height:32px;padding:0 12px;background:#1d4ed8;color:#ffffff;border:0;border-radius:6px;font-size:14px;">保存</button>
          </div>`,
          analyzeOptions: { checkPillOptical: true, extendedChecks: true },
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: true },
      },
    );

    const contactFindings = results
      .get('icon-contact-tp')!
      .analysis.findings.filter((f) => f.rule === 'icon-text-contact');
    expectFindingContract(contactFindings, {
      rule: 'icon-text-contact',
      subject: '#btn-touch',
      axis: 'optical',
      signedDelta: 0,
      tolerance: 4.0,
    });

    expectCleanWithExecutionProof(results.get('icon-clear-clean')!.analysis, {
      expectedTargets: ['#btn-clear'],
      requireOpticalExecuted: true,
      forbidRules: ['icon-text-contact'],
    });

    const phaseAView = results.get('phase-a-borderless-link-clean')!;
    expectCleanWithExecutionProof(phaseAView.analysis, {
      expectedTargets: ['#cjk-btn-1'],
      requireOpticalExecuted: true,
      forbidRules: ['low-contrast-text'],
    });
    expect(
      phaseAView.analysis.findings.filter((f) => f.rule === 'low-contrast-text'),
    ).toEqual([]);

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});

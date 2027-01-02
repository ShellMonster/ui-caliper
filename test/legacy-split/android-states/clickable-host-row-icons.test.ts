import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  parseAndroidUiAutomatorXml,
} from '../../../src/index.js';

describe('Android clickable host row with standalone clickable icon (Fix 2)', () => {
  const buildColumnXml = (hostShiftPx = 0, parentDelShiftPx = 0, iconClickable = true) => `<hierarchy rotation="0">
    <node class="android.widget.FrameLayout" bounds="[0,0][1125,2436]">
      <node class="android.widget.LinearLayout" bounds="[0,63][1125,2373]">
        <node class="android.view.ViewGroup" resource-id="com.demo.app:id/top_toolbar" bounds="[0,63][1125,210]">
          <node class="android.widget.TextView" resource-id="com.demo.app:id/toolbar_title" text="Workspace Security Settings and Bilingual Audit View" bounds="[42,112][1041,161]"/>
        </node>
        <node class="android.widget.ScrollView" bounds="[0,210][1125,2373]">
          <node class="android.widget.LinearLayout" bounds="[0,210][1125,2373]">
            <node class="android.widget.LinearLayout" resource-id="com.demo.app:id/row_full" clickable="true" bounds="[0,995][1125,1132]">
              <node class="android.widget.TextView" text="Full-width clickable action row" clickable="false" bounds="[42,1037][1083,1090]"/>
            </node>
            <node class="android.widget.LinearLayout" resource-id="com.demo.app:id/row_host" clickable="true" bounds="[42,${1228 + hostShiftPx}][1083,${1365 + hostShiftPx}]">
              <node class="android.widget.TextView" text="Host row with standalone small icon" clickable="false" bounds="[79,${1272 + hostShiftPx}][993,${1321 + hostShiftPx}]"/>
              <node class="android.widget.ImageView" resource-id="com.demo.app:id/row_info_icon" content-desc="Row info" clickable="${iconClickable}" bounds="[993,${1270 + hostShiftPx}][1046,${1323 + hostShiftPx}]"/>
            </node>
            <node class="android.widget.LinearLayout" resource-id="com.demo.app:id/row_delegated" clickable="true" bounds="[42,${1461 + parentDelShiftPx}][1083,${1598 + parentDelShiftPx}]">
              <node class="android.widget.TextView" text="Parent-delegated row with icon" clickable="false" bounds="[79,${1505 + parentDelShiftPx}][993,${1554 + parentDelShiftPx}]"/>
              <node class="android.widget.ImageView" resource-id="com.demo.app:id/row_chevron" content-desc="Chevron" clickable="false" bounds="[993,${1503 + parentDelShiftPx}][1046,${1556 + parentDelShiftPx}]"/>
            </node>
            <node class="android.widget.Button" resource-id="com.demo.app:id/row_baseline" text="Baseline Action" clickable="true" bounds="[42,1694][1083,1820]"/>
          </node>
        </node>
      </node>
    </node>
  </hierarchy>`;

  it('preserves host row and standalone icon without false sibling-gap or parent-child overlap findings', () => {
    const parsed = parseAndroidUiAutomatorXml(buildColumnXml(0, 0), {
      density: 2.625,
      screenWidthPx: 1125,
      screenHeightPx: 2436,
    });
    const host = parsed.atoms.find((a) => a.text === 'Host row with standalone small icon');
    const icon = parsed.atoms.find((a) => a.text === 'Row info');
    const full = parsed.atoms.find((a) => a.text === 'Full-width clickable action row');
    const delegated = parsed.atoms.find((a) => a.text === 'Parent-delegated row with icon');

    expect(host).toBeDefined();
    expect(icon).toBeDefined();
    expect(full).toBeDefined();
    expect(delegated).toBeDefined();
    expect(parsed.atoms.find((a) => a.text === 'Chevron')).toBeUndefined();
    expect(host!.regionId).toBe(full!.regionId);
    expect(host!.regionId).toBe(delegated!.regionId);
    expect(icon!.ancestorAtomIds).toEqual([host!.id]);
    expect(icon!.regionId).not.toBe(host!.regionId);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.map((f) => ({ rule: f.rule, subject: f.subject.text }))).toEqual([
      { rule: 'touch-target-too-small', subject: 'Row info' },
    ]);
  });

  it('still catches real injected vertical sibling-gap inconsistency on host row siblings', () => {
    const parsed = parseAndroidUiAutomatorXml(buildColumnXml(0, 32), {
      density: 2.625,
      screenWidthPx: 1125,
      screenHeightPx: 2436,
    });
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.some((f) => f.rule === 'sibling-gap-inconsistent')).toBe(true);
    expect(findings.some((f) => f.rule === 'touch-target-too-small' && f.subject.text === 'Row info')).toBe(true);
  });

  it('catches real horizontal sibling-gap inconsistency among multiple standalone icons inside the same host row', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.LinearLayout" clickable="true" bounds="[48,360][1032,504]">
        <node class="android.widget.TextView" text="Row with three actions" clickable="false" bounds="[72,396][520,468]"/>
        <node class="android.widget.ImageView" content-desc="Pin" clickable="true" bounds="[600,402][660,462]"/>
        <node class="android.widget.ImageView" content-desc="Share" clickable="true" bounds="[684,402][744,462]"/>
        <node class="android.widget.ImageView" content-desc="More" clickable="true" bounds="[804,402][864,462]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    const host = parsed.atoms.find((a) => a.text === 'Row with three actions');
    expect(host).toBeDefined();
    const icons = parsed.atoms.filter((a) => a.controlTag === 'icon-button');
    expect(icons).toHaveLength(3);
    expect(new Set(icons.map((i) => i.regionId)).size).toBe(1);
    expect(icons.every((i) => i.ancestorAtomIds.includes(host!.id))).toBe(true);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);
    expect(findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);
  });

  it('rejects non-independent clickable wrapper shells around standalone icons', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.FrameLayout" clickable="true" bounds="[900,360][1044,504]">
        <node class="android.widget.ImageView" content-desc="Wrapped Info" clickable="true" bounds="[942,402][1002,462]"/>
      </node>
      <node class="android.widget.FrameLayout" content-desc="Tight Wrapper" clickable="true" bounds="[900,540][1044,684]">
        <node class="android.widget.ImageView" content-desc="Tight Info" clickable="true" bounds="[942,582][1002,642]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => a.text)).toEqual(['Wrapped Info', 'Tight Info']);
  });

  it('preserves exact spacing deltas and -27.81 dp small-icon finding across all 6 clickable toggle x 0/+21/-21 px states without parent-child collision', () => {
    const expectedByShift = new Map<number, ReadonlyArray<{ subject: string; measuredPx: number; expectedPx: number; deltaPx: number }>>([
      [0, []],
      [21, [
        { subject: 'row_host', measuredPx: 44.57, expectedPx: 36.57, deltaPx: 8 },
        { subject: 'row_delegated', measuredPx: 28.57, expectedPx: 36.57, deltaPx: -8 },
      ]],
      [-21, [
        { subject: 'row_host', measuredPx: 28.57, expectedPx: 36.57, deltaPx: -8 },
        { subject: 'row_delegated', measuredPx: 44.57, expectedPx: 36.57, deltaPx: 8 },
      ]],
    ]);

    for (const iconClickable of [true, false]) {
      for (const shiftPx of [0, 21, -21] as const) {
        const parsed = parseAndroidUiAutomatorXml(buildColumnXml(shiftPx, 0, iconClickable), {
          density: 2.625,
          screenWidthPx: 1125,
          screenHeightPx: 2436,
        });
        const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
        expect(
          findings.filter((f) => f.rule === 'element-overlap' || f.rule === 'element-crowded'),
        ).toEqual([]);

        const gapFindings = findings
          .filter((f) => f.rule === 'sibling-gap-inconsistent')
          .map((f) => ({
            subject: f.subject.selector.split('#').pop(),
            measuredPx: f.spacingMetrics?.measuredPx,
            expectedPx: f.spacingMetrics?.expectedPx,
            deltaPx: f.deltaPx,
          }));
        expect(gapFindings).toEqual(expectedByShift.get(shiftPx));

        const touchFindings = findings
          .filter((f) => f.rule === 'touch-target-too-small')
          .map((f) => ({
            subject: f.subject.selector.split('#').pop(),
            layoutSize: Math.min(f.subject.rect.width, f.subject.rect.height),
            expectedPx: f.spacingMetrics?.expectedPx,
            deltaPx: f.deltaPx,
          }));
        expect(touchFindings).toEqual(
          iconClickable
            ? [{ subject: 'row_info_icon', layoutSize: 20.19, expectedPx: 48, deltaPx: -27.81 }]
            : [],
        );
      }
    }
  });
});

import type { CoordUnit, PlatformKind } from '../base.js';
import type { LayoutScope, LayoutSpec, LayoutSpecRule } from './spec.js';

/** Private Step B L2 design-token contract (not re-exported from root SDK until Step C). */
export type TokenMetric = 'spacing' | 'borderRadius' | 'fontSize' | 'controlHeight';

export interface DesignTokenSet {
  readonly id: string;
  readonly platform: PlatformKind;
  readonly scope: LayoutScope;
  readonly width?: LayoutSpecRule['width'];
  readonly scheme?: 'light' | 'dark';
  readonly unit: CoordUnit;
  readonly tolerance: number;
  readonly values: Readonly<Partial<Record<TokenMetric, readonly number[]>>>;
  readonly brandColors?: readonly string[];
}

export interface LayoutSpecV2 {
  readonly version: 2;
  readonly rules: readonly LayoutSpecRule[];
  readonly designTokens: readonly DesignTokenSet[];
}

export type InputLayoutSpec = LayoutSpec | LayoutSpecV2;

export type TokenViolation = Readonly<{
  basis: 'project-token-spec';
  ruleId: string;
  scope: LayoutScope;
  atomIds: readonly string[];
}> &
  (
    | Readonly<{
        metric: TokenMetric;
        unit: CoordUnit;
        measured: number;
        nearest: number;
        delta: number;
        tolerance: number;
      }>
    | Readonly<{
        metric: 'brandColor';
        measured: string;
        expected: readonly string[];
      }>
  );

export interface PassedSpecProof {
  readonly viewKey: string;
  readonly scopeId: string;
  readonly ruleId: string;
  readonly atomIds: readonly string[];
  readonly state: 'passed';
  readonly fact: 'start' | 'end' | 'brandColor' | 'borderRadius';
  readonly value: number | string;
}

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Returns a clean, 100% offline npm/Node subprocess environment:
 * - Disables npm update notifier, audit, fund, and network calls (`npm_config_offline=true`).
 * - Strips inherited `NODE_OPTIONS` so host flags never perturb packed consumer checks.
 */
export function createCleanNpmEnv(baseEnv = process.env) {
  const cleanEnv = {
    ...baseEnv,
    npm_config_update_notifier: 'false',
    npm_config_offline: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
  };
  delete cleanEnv.NODE_OPTIONS;
  return cleanEnv;
}

/**
 * Runs a command cleanly in the offline npm environment with UTF-8 output and 16 MiB buffer.
 */
export function runCleanCommand(cmd, args, options = {}) {
  return execFileSync(cmd, [...args], {
    cwd: options.cwd,
    env: createCleanNpmEnv(options.env ?? process.env),
    encoding: 'utf8',
    input: options.input,
    maxBuffer: 16 * 1024 * 1024,
  });
}

/**
 * Collects the sorted list of all exported TypeScript type symbol names from `entryPath`
 * using the supplied TypeScript compiler instance and `program`.
 */
export function collectModuleExportedTypeNames(ts, program, entryPath) {
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(entryPath);
  assert(sf, `missing ${entryPath}`);
  const sym = checker.getSymbolAtLocation(sf);
  assert(sym, `missing module symbol ${entryPath}`);
  return checker
    .getExportsOfModule(sym)
    .filter((entry) => {
      const aliased = entry.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(entry) : entry;
      return (aliased.flags & ts.SymbolFlags.Type) !== 0;
    })
    .map((entry) => entry.name)
    .sort();
}

/**
 * Canonical strict TypeScript consumer source validating unified v0.10.0 public SDK exports
 * and type signatures (50-rule catalog, single `LayoutSpec` v2, unified `ScanTargetOptions` /
 * `ScanView` / `RailGridAnalysis` / `LayoutFinding`, narrowed `extractVisualAtomsInBrowser`,
 * `AdvisoryProfile`, `droppedByRule`, etc.).
 */
export function buildStrictSdkConsumerSource(moduleSpecifier) {
  return [
    `import type { Page } from 'playwright';`,
    `import { analyzeAtomsAndOptical, analyzeCrossViewConsistency, analyzeCrossViewTypographyConsistency, analyzeDarkSurfaceGlare, analyzeOpenPage, analyzeRailGrid, buildCrossViewTypographyObservations, buildHtmlReport, buildOverlayDto, buildThemeStateSnapshotFromFrame, compareAnchorStability, compareCrossStateViews, compareThemeSwitch, detectSweepNarrowDegradations, detectSweepTypographyScaling, diffScanFindings, extractVisualAtomsInBrowser, mergeAdditionalFindings, parseCrossViewObservation, parseDtcgTokens, parseLayoutSpec, runThemeSwitchProbe, scanUrls, toReportFinding, CORE_FINDING_RULES, EXTENDED_ONLY_FINDING_RULES, FINDING_RULES, MAX_ANCHOR_STABILITY_TARGETS, MAX_CONSISTENCY_OBSERVATIONS, MAX_GLARE_ROIS, MAX_THEME_SWITCH_TARGETS, RULE_CATALOG, UI_CALIPER_VERSION, type AdvisoryProfile, type AdvisoryResult, type AnalyzerOptions, type AnchorStabilityComparison, type CaptureSnapshot, type CoreAtomAnalysisInput, type CoreFindingRule, type CrossBreakpointTypographyFinding, type CrossStateViewDiffResult, type CrossViewConsistencyResult, type CrossViewObservation, type CrossViewTypographyObservation, type CssRootCauseHint, type DarkSurfaceGlareResult, type DomExtractOptions, type DomExtractResult, type ExtendedOnlyFindingRule, type FindingRule, type GuidelineAnalysis, type LayoutFinding, type LayoutSpec, type MacOSScanOptions, type MobileScanOptions, type OpticalV2Metrics, type ParsedDtcgTokens, type ProbeVerdict, type RailGridAnalysis, type ResponsiveSweepAnalysis, type RuleTier, type ScanTargetOptions, type ScanView, type SpecViolation, type StateComparisonResult, type SweepNarrowDegradation, type SweepWidthSummary, type ThemeSwitchComparison, type TransientChromeOcclusion } from ${JSON.stringify(moduleSpecifier)};`,
    'const sdkVersion: string = UI_CALIPER_VERSION;',
    'declare const analyzerOpts: AnalyzerOptions;',
    'const specRead: LayoutSpec | undefined = analyzerOpts.layoutSpec;',
    'const advRead: AdvisoryProfile | undefined = analyzerOpts.advisories;',
    'declare const scanParam: Parameters<typeof scanUrls>[0];',
    'const scanAssign: ScanTargetOptions = scanParam;',
    'const scanAnalyzer: AnalyzerOptions | undefined = scanAssign.analyzerOptions;',
    'declare const coreInput: CoreAtomAnalysisInput;',
    'const coreAnalyzer: AnalyzerOptions | undefined = coreInput.analyzerOptions;',
    'declare const mobileOpts: MobileScanOptions;',
    'const mobileAnalyzer: AnalyzerOptions | undefined = mobileOpts.analyzerOptions;',
    'declare const macOpts: MacOSScanOptions;',
    'const macAnalyzer: AnalyzerOptions | undefined = macOpts.analyzerOptions;',
    'const unifiedOpts: AnalyzerOptions = { advisories: "ai-slop", layoutSpec: { version: 2, rules: [{ id: "main-margin", platform: "web", scope: "main", reference: "viewport", pageMargin: { unit: "px", exact: 16 } }] } };',
    'void sdkVersion; void specRead; void advRead; void scanAnalyzer; void coreAnalyzer; void mobileAnalyzer; void macAnalyzer; void unifiedOpts;',
    'const g = analyzeRailGrid([], { width: 1024, height: 768 });',
    'const { guidelines, specViolations, specSkips, advisories } = g;',
    'void guidelines; void specViolations; void specSkips; void advisories;',
    'analyzeRailGrid([], g.viewport, { guidelines: "off" });',
    'analyzeRailGrid([], g.viewport, { maxAtoms: 1 }, { rawAtomCount: 2 });',
    'buildOverlayDto({ ...g, specSkips: [] });',
    'void mergeAdditionalFindings(g, []).guidelines;',
    'const extra: LayoutFinding[] = [];',
    'const merged = mergeAdditionalFindings({ ...g, findings: [] as const }, extra);',
    'const count: number = merged.findings.length;',
    'void count;',
    '// @ts-expect-error findings.length must be widened number, not literal 0',
    'const literalZero: 0 = merged.findings.length;',
    'void literalZero;',
    'const specV2: LayoutSpec = { version: 2, rules: [{ id: "main-margin", platform: "web", scope: "main", reference: "viewport", pageMargin: { unit: "px", exact: 16 } }] };',
    'parseLayoutSpec(specV2);',
    '// @ts-expect-error LayoutSpec version 1 is removed in v0.9.0',
    'const badSpecV1: LayoutSpec = { version: 1, rules: [] };',
    'void badSpecV1;',
    'declare const specViol: SpecViolation;',
    'const specStart: number | undefined = specViol.measured.start;',
    'void specStart;',
    'const coreRuleCount: 46 = CORE_FINDING_RULES.length;',
    'const extOnlyRuleCount: 4 = EXTENDED_ONLY_FINDING_RULES.length;',
    'const totalRuleCount: 50 = FINDING_RULES.length;',
    'const extDesc = RULE_CATALOG["sibling-text-occluded"];',
    'const extRule: FindingRule = extDesc.rule;',
    'const extTier: RuleTier = extDesc.tier;',
    'const coreRuleId: CoreFindingRule = "x-rail-left-drift";',
    'const extOnlyRuleId: ExtendedOnlyFindingRule = "token-mid-break";',
    'const labelEn: string = RULE_CATALOG["x-rail-left-drift"].label.en;',
    'const remZh: string = RULE_CATALOG["x-rail-left-drift"].remediation.zh;',
    'const scanOpts: ScanTargetOptions = { urls: ["http://127.0.0.1"], coverageMode: "standard", extendedChecks: true, analyzerOptions: { advisories: "craft", surface: "app-workspace" } };',
    'const enhancedOpts: ScanTargetOptions = { urls: ["http://127.0.0.1"], coverageMode: "enhanced", folds: 2, colorScheme: "both", opticalV2: true, rootCause: true, analyzerOptions: { advisories: "ai-slop", surface: "marketing-landing" } };',
    'const parsedSpec: LayoutSpec = parseLayoutSpec(specV2);',
    'const parsedTokens: ParsedDtcgTokens = parseDtcgTokens({});',
    'const consistency: CrossViewConsistencyResult = analyzeCrossViewConsistency([]);',
    'const typoCap: number = MAX_CONSISTENCY_OBSERVATIONS;',
    'const typoObsBuilt: CrossViewTypographyObservation[] = buildCrossViewTypographyObservations({ viewId: "v", pageKey: "/p", platform: "web", unit: "px", viewportWidth: 1280, typographySamples: [] });',
    'const typoRes = analyzeCrossViewTypographyConsistency(typoObsBuilt);',
    'const parsedObs: CrossViewObservation | null = parseCrossViewObservation({});',
    'declare const sweepSum: SweepWidthSummary;',
    'const sweepDegradations: readonly SweepNarrowDegradation[] = detectSweepNarrowDegradations(sweepSum, sweepSum, new Set());',
    'const sweepScaling: readonly CrossBreakpointTypographyFinding[] = detectSweepTypographyScaling([sweepSum]);',
    'declare const sweepAnalysis: ResponsiveSweepAnalysis;',
    'const themeProbeOpts: ScanTargetOptions = { urls: ["http://127.0.0.1"], themeSwitchProbe: true };',
    'const glareRes: DarkSurfaceGlareResult = analyzeDarkSurfaceGlare({ atoms: [], viewport: g.viewport, scaleFactor: 1 });',
    'const maxThemeTargets: number = MAX_THEME_SWITCH_TARGETS;',
    'const maxAnchorTargets: number = MAX_ANCHOR_STABILITY_TARGETS;',
    'const maxGlareRois: number = MAX_GLARE_ROIS;',
    'type _Pr4Check = ThemeSwitchComparison | AnchorStabilityComparison | CrossStateViewDiffResult | TransientChromeOcclusion | typeof compareThemeSwitch | typeof compareAnchorStability | typeof compareCrossStateViews | typeof runThemeSwitchProbe | typeof buildThemeStateSnapshotFromFrame;',
    'void typoCap; void typoRes; void parsedObs; void sweepDegradations; void sweepScaling; void sweepAnalysis; void themeProbeOpts; void glareRes; void maxThemeTargets; void maxAnchorTargets; void maxGlareRois;',
    'void coreRuleCount; void extOnlyRuleCount; void totalRuleCount; void extRule; void extTier; void coreRuleId; void extOnlyRuleId; void labelEn; void remZh; void scanOpts; void enhancedOpts; void parsedSpec; void parsedTokens; void consistency;',
    'const extAnalysis: RailGridAnalysis = analyzeAtomsAndOptical({ atoms: [], viewport: g.viewport, extendedChecks: true });',
    'const hasTokenBreakInCore: boolean = extAnalysis.findings.some((f) => f.rule === "token-mid-break");',
    'const extDto = buildOverlayDto(extAnalysis);',
    'const hasTokenBreakInDto: boolean = extDto.findings.some((f) => f.rule === "token-mid-break");',
    'void hasTokenBreakInCore; void hasTokenBreakInDto;',
    'async function checkUnifiedScanTypes(page: Page) {',
    '  const res = await scanUrls({ urls: ["http://127.0.0.1"], extendedChecks: true });',
    '  const stdRes = await scanUrls(scanOpts);',
    '  const enhRes = await scanUrls({ ...enhancedOpts, coverageMode: "enhanced" });',
    '  const advUnion: "all" | "ai-slop,craft" | "craft,ai-slop" = "all";',
    '  const advAllRes: ScanView[] = (await scanUrls({ urls: ["http://127.0.0.1"], analyzerOptions: { advisories: "all" } })).results;',
    '  const advCombo1: ScanView[] = (await scanUrls({ urls: ["http://127.0.0.1"], analyzerOptions: { advisories: "ai-slop,craft" } })).results;',
    '  const advCombo2: ScanView[] = (await scanUrls({ urls: ["http://127.0.0.1"], analyzerOptions: { advisories: "craft,ai-slop" } })).results;',
    '  const advUnionRes: ScanView[] = (await scanUrls({ urls: ["http://127.0.0.1"], analyzerOptions: { advisories: advUnion } })).results;',
    '  void stdRes; void enhRes; void advAllRes; void advCombo1; void advCombo2; void advUnionRes;',
    '  const views: ScanView[] = res.results;',
    '  const found = views[0]?.analysis.findings.some((f) => f.rule === "token-mid-break" || f.rule === "empty-chart-canvas");',
    '  const html: string = buildHtmlReport(views);',
    '  const changes = diffScanFindings(views, views, { sameConfiguration: true });',
    '  const diffToken = changes.some((c) => c.before?.rule === "token-mid-break" || c.after?.rule === "token-mid-break");',
    '  const rf = views[0]?.analysis.findings[0] ? toReportFinding(views[0].analysis.findings[0], views[0]) : undefined;',
    '  const rfToken = rf?.rule === "token-mid-break";',
    '  const evalObj: DomExtractResult = await page.evaluate(extractVisualAtomsInBrowser<false>, { includeWebTargets: true, includeCoverage: true, maxAtoms: 5000, returnJsonString: false as const });',
    '  const evalAtoms: number = evalObj.atoms.length;',
    '  const evalFrameId: string = evalObj.frameId;',
    '  const evalDefaultObj: DomExtractResult = await page.evaluate(extractVisualAtomsInBrowser, { includeWorkspace: true });',
    '  const evalJson: string = await page.evaluate(extractVisualAtomsInBrowser<true>, { includeCoverage: true, returnJsonString: true as const });',
    '  void found; void html; void diffToken; void rfToken; void evalAtoms; void evalFrameId; void evalDefaultObj; void evalJson;',
    '}',
    'void checkUnifiedScanTypes; void analyzeOpenPage;',
    'function checkUnifiedExtractorReturnType() {',
    '  const opts: DomExtractOptions = { includeCoverage: true, includeWorkspace: true };',
    '  const obj: DomExtractResult = extractVisualAtomsInBrowser({ includeCoverage: true, returnJsonString: false });',
    '  const atomCount: number = obj.atoms.length;',
    '  const json: string = extractVisualAtomsInBrowser({ includeCoverage: true, returnJsonString: true });',
    '  const directObj: DomExtractResult = extractVisualAtomsInBrowser(opts);',
    '  void atomCount; void json; void directObj;',
    '}',
    'void checkUnifiedExtractorReturnType;',
    'const badAdvisories: ScanTargetOptions = {',
    '  urls: ["http://127.0.0.1"],',
    '  // @ts-expect-error invalid advisory profile must fail',
    '  analyzerOptions: { advisories: "invalid-profile" },',
    '};',
    'void badAdvisories;',
    'type _AdvCheck = AdvisoryResult | AdvisoryProfile | undefined;',
    'type _VerdictCheck = ProbeVerdict | CssRootCauseHint | OpticalV2Metrics | GuidelineAnalysis | LayoutSpec | StateComparisonResult;',
    'type SnapDropped = NonNullable<NonNullable<NonNullable<CaptureSnapshot["stats"]>["truncation"]>["findings"]>["droppedByRule"];',
    'type InputDropped = NonNullable<NonNullable<NonNullable<CoreAtomAnalysisInput["stats"]>["truncation"]>["findings"]>["droppedByRule"];',
    'const snapRuleKey: FindingRule = "" as keyof NonNullable<SnapDropped>;',
    'const inputRuleKey: FindingRule = "" as keyof NonNullable<InputDropped>;',
    'void snapRuleKey; void inputRuleKey;',
    'declare const covTruncCheck: NonNullable<NonNullable<RailGridAnalysis["coverage"]>["geometry"]["truncation"]>;',
    'const mergedFindingsDroppedField: number | undefined = covTruncCheck.mergedFindingsDropped;',
    'declare const radiusSampleCheck: NonNullable<CoreAtomAnalysisInput["styleFacts"]>["radiusSamples"][number];',
    'const radiusScopeTokensField: readonly string[] | undefined = radiusSampleCheck.scopeTokens;',
    'declare const colorSampleCheck: NonNullable<NonNullable<CoreAtomAnalysisInput["styleFacts"]>["colorSamples"]>[number];',
    'const colorScopeTokensField: readonly string[] | undefined = colorSampleCheck.scopeTokens;',
    'declare const domRadiusSampleCheck: NonNullable<DomExtractResult["styles"]>["radiusSamples"][number];',
    'const domRadiusScopeTokensField: readonly string[] | undefined = domRadiusSampleCheck.scopeTokens;',
    'declare const domColorSampleCheck: NonNullable<NonNullable<DomExtractResult["styles"]>["colorSamples"]>[number];',
    'const domColorScopeTokensField: readonly string[] | undefined = domColorSampleCheck.scopeTokens;',
    'declare const railCandCheck: NonNullable<NonNullable<RailGridAnalysis["perf"]["truncation"]>["candidates"]>;',
    'const candidateRailsLimitField: number | undefined = railCandCheck.candidateRails?.limit;',
    'declare const pageMetaCheck: NonNullable<DomExtractResult["pageMeta"]>;',
    'const healthyImagesField: readonly { readonly selector: string; readonly label: string }[] | undefined = pageMetaCheck.healthyImages;',
    'const imagesTruncatedField: boolean | undefined = pageMetaCheck.imagesTruncated;',
    'declare const findingChangeCheck: ReturnType<typeof diffScanFindings>[number];',
    'const changeSchemeField: "light" | "dark" | undefined = findingChangeCheck.colorScheme;',
    'const changeFoldField: number | undefined = findingChangeCheck.foldIndex;',
    'declare const covMediaCheck: NonNullable<RailGridAnalysis["coverage"]>["media"];',
    'const covHealthyImagesField: readonly { readonly selector: string; readonly label: string }[] | undefined = covMediaCheck?.healthyImages;',
    'void mergedFindingsDroppedField; void radiusScopeTokensField; void colorScopeTokensField; void domRadiusScopeTokensField; void domColorScopeTokensField; void candidateRailsLimitField; void healthyImagesField; void imagesTruncatedField; void changeSchemeField; void changeFoldField; void covHealthyImagesField;',
    'const badSnapStats: CaptureSnapshot["stats"] = {',
    '  truncation: { findings: { limit: 80, attempted: 81, retained: 80,',
    '    // @ts-expect-error invalid FindingRule key must fail',
    '    droppedByRule: { "invalid-rule-id": 1 } } },',
    '};',
    'const badInputStats: CoreAtomAnalysisInput["stats"] = {',
    '  truncation: { findings: { limit: 80, attempted: 81, retained: 80,',
    '    // @ts-expect-error invalid FindingRule key must fail',
    '    droppedByRule: { "invalid-rule-id": 1 } } },',
    '};',
    'void badSnapStats; void badInputStats;',
    '',
  ].join('\n');
}

/**
 * Writes `consumer.ts` + strict ESM `tsconfig.json` and runs `tsc --noEmit` inside `consumerDir`.
 * Shared by `scripts/sdk-surface.mjs`, `scripts/smoke-pack.mjs`, and `test/architecture-ssot.test.ts`.
 */
export function runStrictSdkConsumerTypecheck({
  consumerDir,
  repoRoot,
  moduleSpecifier,
  useCleanEnv = false,
}) {
  writeFileSync(join(consumerDir, 'consumer.ts'), buildStrictSdkConsumerSource(moduleSpecifier));
  writeFileSync(
    join(consumerDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      files: ['consumer.ts'],
    }),
  );
  const tscArgs = [
    join(repoRoot, 'node_modules/typescript/bin/tsc'),
    '-p',
    join(consumerDir, 'tsconfig.json'),
  ];
  if (useCleanEnv) {
    runCleanCommand(process.execPath, tscArgs, { cwd: consumerDir });
  } else {
    execFileSync(process.execPath, tscArgs, { cwd: consumerDir, stdio: 'pipe' });
  }
}

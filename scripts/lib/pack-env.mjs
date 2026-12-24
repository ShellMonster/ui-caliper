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
 * Canonical strict TypeScript consumer source validating 0.8.1 legacy, 0.8.3 additive,
 * and 0.8.4 additive public SDK exports and type signatures (`AdvisoryMode`, narrowed
 * `extractVisualAtomsInBrowser`, `ExtendedFindingRule`, `droppedByRule`, etc.).
 */
export function buildStrictSdkConsumerSource(moduleSpecifier) {
  return [
    `import type { Page } from 'playwright';`,
    `import { analyzeAtomsAndOptical, analyzeCrossViewConsistency, analyzeOpenPage, analyzeRailGrid, buildHtmlReport, buildOverlayDto, diffScanFindings, extractVisualAtomsInBrowser, mergeAdditionalFindings, parseDtcgTokens, parseInputSpec, scanUrls, toReportFinding, validateLayoutSpec, EXTENDED_FINDING_RULES, EXTENDED_RULE_CATALOG, FINDING_RULES, UI_CALIPER_VERSION, type AdvisoryMode, type AdvisoryMode083, type AdvisoryProfile, type AdvisoryResult, type AnalyzerOptions, type AnalyzerOptions084, type CaptureSnapshot, type CoreAtomAnalysisInput, type CrossViewConsistencyResult, type CssRootCauseHint, type DomExtractOptions, type DomExtractResult, type ExtendedFindingRule, type ExtendedRailGridAnalysis, type ExtendedScanRequest, type ExtendedScanView, type FindingRule, type GuidelineAnalysisV2, type InputSpecDocument, type LayoutFinding, type LayoutSpec, type LayoutSpecV2Document, type MacOSScanOptions, type MobileScanOptions, type OpticalV2Metrics, type ParsedDtcgTokens, type ProbeVerdict, type ScanPlanResult, type ScanTargetOptions, type SpecViolation, type StateComparisonResult } from ${JSON.stringify(moduleSpecifier)};`,
    'const sdkVersion: string = UI_CALIPER_VERSION;',
    '// Legacy 0.8.1 / 0.8.3 strict compatibility checks',
    'declare const legacyAnalyzerOpts: AnalyzerOptions;',
    'const legacySpecRead: LayoutSpec | undefined = legacyAnalyzerOpts.layoutSpec;',
    'const legacyAdvRead: AdvisoryMode083 | undefined = legacyAnalyzerOpts.advisories;',
    'declare const legacyScanParam: Parameters<typeof scanUrls>[0];',
    'const legacyScanAssign: ScanTargetOptions = legacyScanParam;',
    'const legacyScanAnalyzer: AnalyzerOptions | undefined = legacyScanAssign.analyzerOptions;',
    'declare const legacyCoreInput: CoreAtomAnalysisInput;',
    'const legacyCoreAnalyzer: AnalyzerOptions | undefined = legacyCoreInput.analyzerOptions;',
    'declare const legacyMobileOpts: MobileScanOptions;',
    'const legacyMobileAnalyzer: AnalyzerOptions | undefined = legacyMobileOpts.analyzerOptions;',
    'declare const legacyMacOpts: MacOSScanOptions;',
    'const legacyMacAnalyzer: AnalyzerOptions | undefined = legacyMacOpts.analyzerOptions;',
    'const widenedOpts: AnalyzerOptions084 = { advisories: "ai-slop", layoutSpec: { version: 2, rules: [], designTokens: [] } };',
    'void sdkVersion; void legacySpecRead; void legacyAdvRead; void legacyScanAnalyzer; void legacyCoreAnalyzer; void legacyMobileAnalyzer; void legacyMacAnalyzer; void widenedOpts;',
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
    'const spec081: LayoutSpec = { version: 1, rules: [] };',
    'validateLayoutSpec(spec081);',
    'declare const specViol: SpecViolation;',
    'const specStart: number | undefined = specViol.measured.start;',
    'void specStart;',
    'const legacyRuleCount: 42 = FINDING_RULES.length;',
    'const extendedRuleCount: 46 = EXTENDED_FINDING_RULES.length;',
    'const extDesc = EXTENDED_RULE_CATALOG["sibling-text-occluded"];',
    'const extRule: ExtendedFindingRule = extDesc.rule;',
    'const legacyLabelEn: string = EXTENDED_RULE_CATALOG["x-rail-left-drift"].label.en;',
    'const legacyRemZh: string = EXTENDED_RULE_CATALOG["x-rail-left-drift"].remediation.zh;',
    'const scanOpts: ScanTargetOptions = { urls: ["http://127.0.0.1"], coverageMode: "standard", extendedChecks: true, analyzerOptions: { advisories: "craft", surface: "app-workspace" } };',
    'const planReq: ExtendedScanRequest = { urls: ["http://127.0.0.1"], coverageMode: "enhanced", folds: 2, colorScheme: "both", opticalV2: true, rootCause: true, analyzerOptions: { advisories: "ai-slop", surface: "marketing-landing" } };',
    'const parsedSpec: InputSpecDocument = parseInputSpec({ version: 2, rules: [], designTokens: [] });',
    'const parsedTokens: ParsedDtcgTokens = parseDtcgTokens({});',
    'const consistency: CrossViewConsistencyResult = analyzeCrossViewConsistency([]);',
    'void legacyRuleCount; void extendedRuleCount; void extRule; void legacyLabelEn; void legacyRemZh; void scanOpts; void planReq; void parsedSpec; void parsedTokens; void consistency;',
    'const extAnalysis: ExtendedRailGridAnalysis = analyzeAtomsAndOptical({ atoms: [], viewport: g.viewport, extendedChecks: true });',
    'const hasTokenBreakInCore: boolean = extAnalysis.findings.some((f) => f.rule === "token-mid-break");',
    'const extDto = buildOverlayDto(extAnalysis);',
    'const hasTokenBreakInDto: boolean = extDto.findings.some((f) => f.rule === "token-mid-break");',
    'void hasTokenBreakInCore; void hasTokenBreakInDto;',
    'async function checkExtendedScanTypes(page: Page) {',
    '  const res = await scanUrls({ urls: ["http://127.0.0.1"], extendedChecks: true });',
    '  const stdRes = await scanUrls(scanOpts);',
    '  const planOut: ScanPlanResult = await scanUrls({ ...planReq, coverageMode: "enhanced" });',
    '  const advUnion: "all" | "ai-slop,craft" | "craft,ai-slop" = "all";',
    '  const advAllRes: ExtendedScanView[] = (await scanUrls({ urls: ["http://127.0.0.1"], analyzerOptions: { advisories: "all" } })).results;',
    '  const advCombo1: ExtendedScanView[] = (await scanUrls({ urls: ["http://127.0.0.1"], analyzerOptions: { advisories: "ai-slop,craft" } })).results;',
    '  const advCombo2: ExtendedScanView[] = (await scanUrls({ urls: ["http://127.0.0.1"], analyzerOptions: { advisories: "craft,ai-slop" } })).results;',
    '  const advUnionRes: ExtendedScanView[] = (await scanUrls({ urls: ["http://127.0.0.1"], analyzerOptions: { advisories: advUnion } })).results;',
    '  void stdRes; void advAllRes; void advCombo1; void advCombo2; void advUnionRes;',
    '  const views: ExtendedScanView[] = res.results;',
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
    '  void planOut; void found; void html; void diffToken; void rfToken; void evalAtoms; void evalFrameId; void evalDefaultObj; void evalJson;',
    '}',
    'void checkExtendedScanTypes; void analyzeOpenPage;',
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
    'type _AdvCheck = AdvisoryResult | AdvisoryProfile | AdvisoryMode | undefined;',
    'type _VerdictCheck = ProbeVerdict | CssRootCauseHint | OpticalV2Metrics | GuidelineAnalysisV2 | LayoutSpecV2Document | StateComparisonResult;',
    'type SnapDropped = NonNullable<NonNullable<NonNullable<CaptureSnapshot["stats"]>["truncation"]>["findings"]>["droppedByRule"];',
    'type InputDropped = NonNullable<NonNullable<NonNullable<CoreAtomAnalysisInput["stats"]>["truncation"]>["findings"]>["droppedByRule"];',
    'const snapRuleKey: FindingRule = "" as keyof NonNullable<SnapDropped>;',
    'const inputRuleKey: FindingRule = "" as keyof NonNullable<InputDropped>;',
    'void snapRuleKey; void inputRuleKey;',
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

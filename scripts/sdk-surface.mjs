import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
const base=process.cwd()
const collectTypes=(fileNames,options,entry)=>{
  const program=ts.createProgram(fileNames,options)
  const checker=program.getTypeChecker()
  const sf=program.getSourceFile(entry)
  assert(sf,'missing '+entry)
  const sym=checker.getSymbolAtLocation(sf)
  assert(sym,'missing module symbol '+entry)
  return checker.getExportsOfModule(sym).filter(x=>{
    const y=x.flags&ts.SymbolFlags.Alias?checker.getAliasedSymbol(x):x
    return (y.flags&ts.SymbolFlags.Type)!==0
  }).map(x=>x.name).sort()
}
const cfg=ts.parseJsonConfigFileContent(ts.readConfigFile('tsconfig.json',ts.sys.readFile).config,ts.sys,base)
const srcTypes=collectTypes(cfg.fileNames,cfg.options,join(base,'src/index.ts'))
const distEntry=join(base,'dist/index.d.ts')
const distTypes=collectTypes([distEntry],{
  target:ts.ScriptTarget.ES2022,
  module:ts.ModuleKind.NodeNext,
  moduleResolution:ts.ModuleResolutionKind.NodeNext,
  skipLibCheck:true,
  noEmit:true,
},distEntry)
assert.deepEqual(distTypes,srcTypes,'dist/index.d.ts vs src/index.ts types')
const sdk=await import(pathToFileURL(join(base,'dist/index.js')).href)
const report={
  values:Object.keys(sdk).sort(),
  types:distTypes,
  rules:sdk.FINDING_RULES,
  extendedRules:sdk.EXTENDED_FINDING_RULES,
  guidelineKeys:Object.keys(sdk.GUIDELINE_CATALOG).sort(),
}
if (process.argv.includes('--capture')) process.stdout.write(JSON.stringify(report,null,2)+'\n')
else {
  // 1. Strict superset backwards-compatibility against frozen 0.8.1 public API
  const want081=JSON.parse(readFileSync('test/fixtures/public-api-081.json','utf8'))
  for (const key of ['values','types']) {
    const missing=want081[key].filter(x=>!report[key].includes(x))
    assert.deepEqual(missing,[],'missing 0.8.1 '+key)
  }
  assert.deepEqual(report.rules,want081.rules,'0.8.1 FINDING_RULES must stay exact 42')
  assert.deepEqual(report.guidelineKeys,want081.guidelineKeys,'0.8.1 GUIDELINE_CATALOG keys must stay exact')
  assert.equal(report.rules.length,42)
  assert.deepEqual(Object.keys(sdk.RULE_CATALOG).sort(),[...report.rules].sort())

  // 2. Exact equality against 0.8.3 public API golden (catches any accidental leaks immediately)
  const want083=JSON.parse(readFileSync('test/fixtures/public-api-083.json','utf8'))
  for (const key of ['values','types','rules','extendedRules','guidelineKeys'])
    assert.deepEqual(report[key],want083[key],'0.8.3 '+key)
  assert.equal(report.extendedRules.length,46)
  assert.deepEqual(Object.keys(sdk.EXTENDED_RULE_CATALOG).sort(),[...report.extendedRules].sort())

  // 3. Strict TypeScript consumer compile check for BOTH 0.8.1 legacy and 0.8.3 additive signatures
  const tmp=mkdtempSync(join(tmpdir(),'caliper-sdk-surface-'))
  try {
    symlinkSync(join(base,'node_modules'),join(tmp,'node_modules'))
    writeFileSync(join(tmp,'package.json'),'{"type":"module"}')
    const distSpec=join(base,'dist/index.js').replace(/\\/g,'/')
    writeFileSync(join(tmp,'consumer.ts'),[
      `import type { Page } from 'playwright';`,
      `import { analyzeAtomsAndOptical, analyzeOpenPage, analyzeRailGrid, buildHtmlReport, buildOverlayDto, diffScanFindings, extractVisualAtomsInBrowser, mergeAdditionalFindings, scanUrls, toReportFinding, EXTENDED_FINDING_RULES, EXTENDED_RULE_CATALOG, FINDING_RULES, type AdvisoryResult, type CaptureSnapshot, type CoreAtomAnalysisInput, type ExtendedFindingRule, type ExtendedRailGridAnalysis, type ExtendedScanView, type FindingRule, type LayoutFinding, type ProbeVerdict, type ScanTargetOptions, type WireV2DomExtractResult } from ${JSON.stringify(distSpec)};`,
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
      'const legacyRuleCount: 42 = FINDING_RULES.length;',
      'const extendedRuleCount: 46 = EXTENDED_FINDING_RULES.length;',
      'const extDesc = EXTENDED_RULE_CATALOG["sibling-text-occluded"];',
      'const extRule: ExtendedFindingRule = extDesc.rule;',
      'const legacyLabelEn: string = EXTENDED_RULE_CATALOG["x-rail-left-drift"].label.en;',
      'const legacyRemZh: string = EXTENDED_RULE_CATALOG["x-rail-left-drift"].remediation.zh;',
      'const scanOpts: ScanTargetOptions = { urls: ["http://127.0.0.1"], extendedChecks: true, analyzerOptions: { advisories: "craft", surface: "app-workspace" } };',
      'void legacyRuleCount; void extendedRuleCount; void extRule; void legacyLabelEn; void legacyRemZh; void scanOpts;',
      '// Blocker #6: extendedChecks: true must flow ExtendedFindingRule through buildOverlayDto, diffScanFindings & toReportFinding without TS2367',
      'const extAnalysis: ExtendedRailGridAnalysis = analyzeAtomsAndOptical({ atoms: [], viewport: g.viewport, extendedChecks: true });',
      'const hasTokenBreakInCore: boolean = extAnalysis.findings.some((f) => f.rule === "token-mid-break");',
      'const extDto = buildOverlayDto(extAnalysis);',
      'const hasTokenBreakInDto: boolean = extDto.findings.some((f) => f.rule === "token-mid-break");',
      'void hasTokenBreakInCore; void hasTokenBreakInDto;',
      'async function checkExtendedScanTypes(page: Page) {',
      '  const res = await scanUrls({ urls: ["http://127.0.0.1"], extendedChecks: true });',
      '  const views: ExtendedScanView[] = res.results;',
      '  const found = views[0]?.analysis.findings.some((f) => f.rule === "token-mid-break" || f.rule === "empty-chart-canvas");',
      '  const html: string = buildHtmlReport(views);',
      '  const changes = diffScanFindings(views, views, { sameConfiguration: true });',
      '  const diffToken = changes.some((c) => c.before?.rule === "token-mid-break" || c.after?.rule === "token-mid-break");',
      '  const rf = views[0]?.analysis.findings[0] ? toReportFinding(views[0].analysis.findings[0], views[0]) : undefined;',
      '  const rfToken = rf?.rule === "token-mid-break";',
      '  // Exact narrowed return types (NOT union) for legacy v1 <false>/<true> AND v2 <false, 2>/<true, 2>',
      '  const evalV1Obj = await page.evaluate(extractVisualAtomsInBrowser<false>, { includeWebTargets: true, maxAtoms: 5000, returnJsonString: false as const });',
      '  const evalV1Atoms: number = evalV1Obj.atoms.length;',
      '  // @ts-expect-error v1 object result must not expose v2 .capture',
      '  const badV1Capture = evalV1Obj.capture;',
      '  const evalV1Json: string = await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const });',
      '  const evalV2Obj: WireV2DomExtractResult = await page.evaluate(extractVisualAtomsInBrowser<false, 2>, { wireVersion: 2 as const, returnJsonString: false as const });',
      '  const evalV2Atoms: number = evalV2Obj.capture.atoms.length;',
      '  // @ts-expect-error v2 object result must not expose top-level .atoms',
      '  const badV2Atoms = evalV2Obj.atoms;',
      '  const evalV2Json: string = await page.evaluate(extractVisualAtomsInBrowser<true, 2>, { wireVersion: 2 as const, returnJsonString: true as const });',
      '  void found; void html; void diffToken; void rfToken; void evalV1Atoms; void badV1Capture; void evalV1Json; void evalV2Atoms; void badV2Atoms; void evalV2Json;',
      '}',
      'void checkExtendedScanTypes; void analyzeOpenPage;',
      '// Blocker #7: wireVersion: 2 + returnJsonString: false must return WireV2DomExtractResult (not v1)',
      'function checkWireV2ReturnType() {',
      '  const v2Obj: WireV2DomExtractResult = extractVisualAtomsInBrowser({ wireVersion: 2, returnJsonString: false });',
      '  const v2Version: 2 = v2Obj.wireVersion;',
      '  const v2AtomCount: number = v2Obj.capture.atoms.length;',
      '  // @ts-expect-error v2 envelope does not have top-level .atoms',
      '  const badTopAtoms = v2Obj.atoms;',
      '  const v2Json: string = extractVisualAtomsInBrowser({ wireVersion: 2, returnJsonString: true });',
      '  const v1Obj = extractVisualAtomsInBrowser({ returnJsonString: false });',
      '  const v1AtomCount: number = v1Obj.atoms.length;',
      '  void v2Version; void v2AtomCount; void badTopAtoms; void v2Json; void v1AtomCount;',
      '}',
      'void checkWireV2ReturnType;',
      'const badAdvisories: ScanTargetOptions = {',
      '  urls: ["http://127.0.0.1"],',
      '  // @ts-expect-error ai-slop is gated until 0.8.4',
      '  analyzerOptions: { advisories: "ai-slop" },',
      '};',
      'void badAdvisories;',
      'type _AdvCheck = AdvisoryResult | undefined;',
      'type _VerdictCheck = ProbeVerdict;',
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
    ].join('\n'))
    writeFileSync(join(tmp,'tsconfig.json'),JSON.stringify({
      compilerOptions:{target:'ES2022',module:'NodeNext',moduleResolution:'NodeNext',strict:true,noEmit:true,skipLibCheck:true},
      files:['consumer.ts'],
    }))
    execFileSync(process.execPath,[join(base,'node_modules/typescript/bin/tsc'),'-p',join(tmp,'tsconfig.json')],{cwd:tmp,stdio:'pipe'})
  } finally {
    rmSync(tmp,{recursive:true,force:true})
  }
}

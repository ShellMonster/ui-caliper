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
const report={values:Object.keys(sdk).sort(),types:distTypes,
  rules:sdk.FINDING_RULES,guidelineKeys:Object.keys(sdk.GUIDELINE_CATALOG).sort()}
if (process.argv.includes('--capture')) process.stdout.write(JSON.stringify(report,null,2)+'\n')
else {
  const want=JSON.parse(readFileSync('test/fixtures/public-api-081.json','utf8'))
  for (const key of ['values','types'])
    assert.deepEqual(report[key],want[key],key)
  assert.deepEqual(report.rules,want.rules)
  assert.deepEqual(report.guidelineKeys,want.guidelineKeys)
  assert.equal(report.rules.length,42)
  assert.deepEqual(Object.keys(sdk.RULE_CATALOG).sort(),[...report.rules].sort())
  const tmp=mkdtempSync(join(tmpdir(),'caliper-sdk-surface-'))
  try {
    symlinkSync(join(base,'node_modules'),join(tmp,'node_modules'))
    writeFileSync(join(tmp,'package.json'),'{"type":"module"}')
    const distSpec=join(base,'dist/index.js').replace(/\\/g,'/')
    writeFileSync(join(tmp,'consumer.ts'),[
      `import { analyzeRailGrid, buildOverlayDto, mergeAdditionalFindings, type CaptureSnapshot, type CoreAtomAnalysisInput, type FindingRule, type LayoutFinding } from ${JSON.stringify(distSpec)};`,
      'const g = analyzeRailGrid([], { width: 1024, height: 768 });',
      'const { guidelines, specViolations, specSkips } = g;',
      'void guidelines; void specViolations; void specSkips;',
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

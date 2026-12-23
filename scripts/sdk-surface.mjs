import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript'
const base=process.cwd()
const cfg=ts.parseJsonConfigFileContent(ts.readConfigFile('tsconfig.json',ts.sys.readFile).config,ts.sys,base)
const program=ts.createProgram(cfg.fileNames,cfg.options)
const checker=program.getTypeChecker()
const sf=program.getSourceFile(base+'/src/index.ts')
const exportsOfRoot=checker.getExportsOfModule(checker.getSymbolAtLocation(sf))
const types=exportsOfRoot.filter(x=>{
  const y=x.flags&ts.SymbolFlags.Alias?checker.getAliasedSymbol(x):x
  return (y.flags&ts.SymbolFlags.Type)!==0
}).map(x=>x.name).sort()
const sdk=await import('../dist/index.js')
const report={values:Object.keys(sdk).sort(),types,
  rules:sdk.FINDING_RULES,guidelineKeys:Object.keys(sdk.GUIDELINE_CATALOG).sort()}
if (process.argv.includes('--capture')) process.stdout.write(JSON.stringify(report,null,2)+'\n')
else {
  const want=JSON.parse(readFileSync('test/fixtures/public-api-081.json','utf8'))
  for (const key of ['values','types'])
    assert.deepEqual(want[key].filter(x=>!report[key].includes(x)),[],key)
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
      `import { analyzeRailGrid, buildOverlayDto, mergeAdditionalFindings, type LayoutFinding } from ${JSON.stringify(distSpec)};`,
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

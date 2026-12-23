import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
}

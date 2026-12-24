import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import compiler from './link-browser.cjs'
import { createCleanNpmEnv, runCleanCommand } from './lib/pack-env.mjs'
const read = (exe,args,env)=>runCleanCommand(exe,args,{env:env ?? createCleanNpmEnv()})
const expr = (rel,name) => 'import { '+name+' as f } from '+JSON.stringify(rel)+
  ';if(Object.hasOwn(f,"toString") || String(f)!==Function.prototype.toString.call(f)) throw Error("spoofed");process.stdout.write(String(f))'
const programs=new Map()
for (const name of compiler.names) {
  const rel='/adapters/web/programs/'+name
  const dev=read(process.execPath,['--import','tsx','--input-type=module','-e',expr('./src'+rel+'.ts',name)])
  const built=read(process.execPath,['--input-type=module','-e',expr('./dist'+rel+'.js',name)])
  assert.equal(built,dev,name+' development/production')
  const linked=compiler.link(name)
  assert.equal(built,linked.source,name+' stale')
  assert.equal(readFileSync('dist'+rel+'.js.map','utf8'),linked.map,name+' stale map')
  const options={timeout:1500,contextCodeGeneration:{strings:false,wasm:false}}
  for (const s of [dev,built]) {
    const text='('+s+')'
    const f=runInNewContext(text,Object.create(null),options)
    assert.equal(typeof f,'function')
    assert.equal(Function.prototype.toString.call(f),s)
    if (name==='extractVisualAtomsInBrowser') {
      const env={performance:{now:()=>1},document:{documentElement:{},body:{},querySelector:()=>null},
        window:{innerWidth:1024,innerHeight:768,getComputedStyle:()=>({})}}
      const raw=runInNewContext(text+'({rootSelector:"#absent",returnJsonString:true})',env,options)
      assert.equal(JSON.parse(raw).atoms.length,0)
    }
  }
  programs.set(resolve('dist'+rel+'.js'),built)
}
const options={noEmit:true,checkJs:true,allowJs:true,skipLibCheck:true,types:[],
  target:ts.ScriptTarget.ES2022,lib:['lib.es2022.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
const p=ts.createProgram([...programs.keys()],options)
const checker=p.getTypeChecker()
for (const [file,body] of programs) {
  const sf=p.getSourceFile(file)
  assert(sf && sf.statements.length===2 && ts.isFunctionDeclaration(sf.statements[0]))
  assert.equal(sf.statements[0].getText(sf),body)
  function walk(n) {
    if (ts.isIdentifier(n)) {
      if (/^(__name|__vite_ssr|__esModule|__webpack|__require|__toESM|__commonJS)/.test(n.text))
        throw Error('helper '+n.text)
      const parent=n.parent
      const key=(ts.isPropertyAccessExpression(parent)&&parent.name===n) ||
        ((ts.isPropertyAssignment(parent)||ts.isMethodDeclaration(parent)||ts.isBindingElement(parent))&&
        (ts.isBindingElement(parent)?parent.propertyName===n:parent.name===n)) ||
        ts.isLabeledStatement(parent)||ts.isBreakStatement(parent)||ts.isContinueStatement(parent)
      if (!key) {
        const sym=ts.isShorthandPropertyAssignment(parent) ?
          checker.getShorthandAssignmentValueSymbol(parent):checker.getSymbolAtLocation(n)
        if (!sym && !['undefined','globalThis','arguments'].includes(n.text))
          throw Error('unbound '+file+' '+n.text)
        for (const d of sym?.declarations??[]) {
          const owner=d.getSourceFile()
          if (owner===sf) assert(d.pos<sf.statements[0].end,'outside function '+n.text)
          else assert(p.isSourceFileDefaultLibrary(owner),'outer '+n.text)
        }
      }
    }
    if (ts.isMetaProperty(n)||ts.isImportDeclaration(n)||n.kind===ts.SyntaxKind.ImportKeyword)
      throw Error('module reference')
    ts.forEachChild(n,walk)
  }
  walk(sf.statements[0])
  for (const d of p.getSemanticDiagnostics(sf))
    if ([2304,2552,2580,2591,2663,2686,18004].includes(d.code))
      throw Error(ts.flattenDiagnosticMessageText(d.messageText,'\n'))
}
const [pack]=JSON.parse(read('npm',['pack','--dry-run','--ignore-scripts','--json']))
const paths=new Set(pack.files.map(f=>f.path))
const top=['LICENSE','README.md','README.zh-CN.md','package.json']
const allowedDistCoverage = /^dist\/(?:report|core|core\/rules|adapters\/web|adapters\/web\/extractor\/wire|interfaces\/requests)\/coverage\/[^/]+\.(?:js|js\.map|d\.ts)$/
for (const file of paths) {
  assert(top.includes(file)||/^dist\/(?:[\w-]+\/)*[\w-]+\.(?:js|js\.map|d\.ts)$/.test(file),file)
  assert(!/(^|\/)(test|tests|fixtures|node_modules|scripts|page|page-shared|\.\.)\//.test(file),file)
  assert(!/(^|\/)coverage\//.test(file)||allowedDistCoverage.test(file),file)
  if (file.endsWith('.js.map')) {
    assert(paths.has(file.slice(0,-4)))
    const m=JSON.parse(readFileSync(file,'utf8'))
    assert(!m.sourcesContent?.some(Boolean) && m.sources.every(s=>!/^([a-zA-Z]:|\/|file:)/.test(s)),file)
  }
}
for (const file of ['dist/index.js','dist/index.d.ts','dist/interfaces/cli.js',
  ...compiler.names.map(x=>'dist/adapters/web/programs/'+x+'.js')]) assert(paths.has(file),file)
assert(readFileSync('dist/interfaces/cli.js','utf8').startsWith('#!/usr/bin/env node'))
const pkgJson = JSON.parse(readFileSync('package.json', 'utf8'))
assert.deepEqual(Object.keys(pkgJson.dependencies), ['playwright'])
const versionMod = await import(pathToFileURL(resolve('dist/core/version.js')).href)
assert.equal(versionMod.UI_CALIPER_VERSION, pkgJson.version, 'UI_CALIPER_VERSION must equal package.json#version')

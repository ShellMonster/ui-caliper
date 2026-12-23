import { realpathSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve, relative, sep } from 'node:path'
import ts from 'typescript'

const allowed:Record<string,readonly string[]> = {
  core:['core'], report:['report','core'], runtime:['runtime','report','core'],
  adapters:['adapters','runtime','core'],
  interfaces:['interfaces','adapters','runtime','report','core'],
  'index.ts':['interfaces','adapters','runtime','report','core']
}
export function violations(root:string) {
  const src=realpathSync(join(root,'src'))
  const fail:string[]=[]
  const key=(f:string)=>relative(src,f).split(sep).join('/')
  const group=(id:string)=>id.split('/')[0]
  const config=ts.readConfigFile(join(root,'tsconfig.json'),ts.sys.readFile)
  if (config.error) throw Error('invalid tsconfig')
  const opts=ts.parseJsonConfigFileContent(config.config,ts.sys,root).options
  const graph=new Map<string,Set<string>>()
  function scan(dir:string) {
    for (const d of readdirSync(dir,{withFileTypes:true})) {
      const path=join(dir,d.name)
      if (d.isSymbolicLink()) fail.push('symlink '+path)
      else if (d.isDirectory()) scan(path)
      else if (/\.ts$/.test(path)) graph.set(key(path),new Set())
      else fail.push('unexpected src file '+path)
    }
  }
  scan(src)
  if (!graph.has('index.ts')) fail.push('missing SDK')
  if (readFileSync(join(root,'AGENTS.md')).byteLength>28*1024) fail.push('AGENTS >28KiB')
  const browser=/^adapters\/web\/(?:[\w-]+\/page\/|page-shared\/|extractor\/wire\/limits\.ts$)/
  for (const [id,edges] of graph) {
    const path=resolve(src,id), layer=group(id), refs=allowed[layer]
    const code=readFileSync(path,'utf8')
    const report=(s:string)=>fail.push(id+' '+s)
    if (!Object.hasOwn(allowed,layer)) {report('unclassified'); continue}
    const lines=code.split('\n').length-Number(code.endsWith('\n'))
    if (lines>800) report('lines '+lines)
    const sf=ts.createSourceFile(path,code,ts.ScriptTarget.Latest,true)
    if (sf.referencedFiles.length || sf.typeReferenceDirectives.length || sf.libReferenceDirectives.length)
      report('triple slash reference')
    const dev=/^adapters\/web\/programs\/\w+\.ts$/.test(id)
    function edge(spec:string, erased=false) {
      if (!/^\.{1,2}\//.test(spec)) {
        if (browser.test(id)) {report('browser external '+spec);return}
        if (spec.startsWith('node:') && (layer!=='core' || spec==='node:zlib')) return
        if (spec==='playwright' && (layer==='adapters'||layer==='interfaces')) return
        report('external '+spec);return
      }
      const found=ts.resolveModuleName(spec,path,opts,ts.sys).resolvedModule
      if (!found) {report('unresolved '+spec);return}
      const dest=key(realpathSync(found.resolvedFileName))
      if (!graph.has(dest) || !refs.includes(group(dest))) report('forbidden -> '+dest)
      if (browser.test(id) && !erased && !browser.test(dest)) report('browser leak '+dest)
      edges.add(dest)
    }
    function visit(n:ts.Node) {
      if (ts.isModuleDeclaration(n) && (ts.isStringLiteral(n.name)||(n.flags&ts.NodeFlags.GlobalAugmentation)))
        report('augmentation')
      if (ts.isImportDeclaration(n)||ts.isExportDeclaration(n)) {
        const s=n.moduleSpecifier
        if (s && ts.isStringLiteralLike(s))
          edge(s.text,ts.isImportDeclaration(n) ? !!n.importClause?.isTypeOnly : n.isTypeOnly)
      } else if (ts.isImportTypeNode(n)) {
        if (ts.isLiteralTypeNode(n.argument)&&ts.isStringLiteralLike(n.argument.literal)) edge(n.argument.literal.text,true)
        else report('nonliteral import type')
      } else if (ts.isExternalModuleReference(n)) {
        if (n.expression && ts.isStringLiteralLike(n.expression)) edge(n.expression.text)
        else report('nonliteral require')
      } else if (ts.isCallExpression(n) && n.expression.kind===ts.SyntaxKind.ImportKeyword) {
        const spec=n.arguments[0]
        if (!spec||!ts.isStringLiteralLike(spec)||browser.test(id)) report('dynamic import')
        else edge(spec.text)
      }
      if (ts.isIdentifier(n)&&['require','createRequire','eval'].includes(n.text)&&!dev)
        report('dynamic loader '+n.text)
      if ((ts.isNewExpression(n)||ts.isCallExpression(n)) && ts.isIdentifier(n.expression)&&n.expression.text==='Function')
        report('Function constructor')
      if (ts.isMetaProperty(n)&&browser.test(id)) report('import.meta')
      ts.forEachChild(n,visit)
    }
    visit(sf)
  }
  const active=new Set<string>(),done=new Set<string>()
  function dfs(f:string,trail:string[]) {
    if (active.has(f)) {fail.push([...trail,f].join(' -> '));return}
    if (done.has(f)) return
    active.add(f)
    for (const dep of graph.get(f)??[]) dfs(dep,[...trail,f])
    active.delete(f);done.add(f)
  }
  const tier=(id:string)=>{
    if (/^core\/(rails\/|rules\/|optical\/|dynamic\/|attribution\/|types\/l0\/|(?:rule-catalog|finding-collector|crops|offscreen-redline|pixel-fallback)\.ts$)/.test(id)) return 0
    if (/^core\/(guidelines\/|types\/l1\/|(?:guideline-catalog|target-guidelines)\.ts$)/.test(id)) return 1
    if (/^core\/(tokens\/|types\/l2\/)/.test(id)) return 2
    if (/^core\/(advisories\/|types\/l3\/)/.test(id)) return 3
    return -1
  }
  for (const id of graph.keys()) {
    dfs(id,[])
    const seen=new Set([id])
    for (const d of seen) for (const x of graph.get(d)??[]) seen.add(x)
    for (const d of seen) {
      if (/^interfaces\/(requests\/|request-schema\.ts$)/.test(id) &&
          !/^(core\/|interfaces\/requests\/|interfaces\/request-schema\.ts$)/.test(d))
        fail.push(id+' request -> '+d)
      if (tier(id)>=0 && ((tier(d)>=0 && tier(id)!==tier(d)) ||
          /^core\/(pipeline[./]|types\/(analysis|options|scan)\.ts$)/.test(d)))
        fail.push(id+' tier -> '+d)
    }
  }
  return [...new Set(fail)].sort()
}

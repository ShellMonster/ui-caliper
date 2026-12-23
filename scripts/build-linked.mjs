import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, rmSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import compiler from './link-browser.cjs'
const root = fileURLToPath(new URL('../',import.meta.url))
const args = process.argv.slice(2)
if (args.length && (args.length!==2 || args[0]!=='--outDir')) throw Error('use --outDir <new directory>')
const out = resolve(root,args[1] ?? 'dist')
if (existsSync(out) && (args.length || !lstatSync(out).isDirectory())) throw Error('build expects an absent output directory: '+out)
mkdirSync(dirname(out),{recursive:true})
const stage = mkdtempSync(join(dirname(out),'.caliper-stage-'))
try {
  execFileSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),
    '-p','tsconfig.json','--outDir',stage,'--noEmitOnError'],{cwd:root,stdio:'inherit'})
  for (const name of compiler.names) {
    const path = join(stage,'adapters/web/programs',name+'.js')
    if (!existsSync(path) || !existsSync(path.slice(0,-3)+'.d.ts')) throw Error('missing '+name)
    const {source,map} = compiler.link(name)
    writeFileSync(path,source+'\nexport { '+name+' };\n//# sourceMappingURL='+name+'.js.map\n')
    writeFileSync(path+'.map',map)
  }
} catch (e) {
  rmSync(stage,{recursive:true,force:true})
  throw e
}
const prior = stage+'-prior'
if (existsSync(out)) renameSync(out,prior)
try { renameSync(stage,out) }
catch (e) { if (existsSync(prior)) renameSync(prior,out); throw e }
if (existsSync(prior)) rmSync(prior,{recursive:true})

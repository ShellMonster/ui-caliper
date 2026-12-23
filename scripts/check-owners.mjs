import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const git = (...args)=>execFileSync('git',args,{encoding:'utf8'})
const [base,...tips]=process.argv.slice(2)
assert(base && tips.length===3,'base B1 B2 B3 required')
const owners=[
 ['src/core/coverage/','src/core/rules/coverage/','src/core/pixel-fallback.ts',
  'src/adapters/web/coverage/','src/adapters/web/extractor/page/coverage/',
  'src/adapters/web/extractor/wire/coverage/','src/interfaces/requests/coverage/',
  'src/report/coverage-features/','test/track1/','docs/tracks/coverage/'],
 ['src/core/optical/v2/','src/core/dynamic/','src/core/attribution/',
  'src/adapters/web/dynamic/','src/adapters/web/extractor/page/dynamic/',
  'src/adapters/web/extractor/wire/dynamic/','src/report/dynamic/',
  'src/interfaces/requests/dynamic/','src/interfaces/mcp/diff/',
  'test/track2/','docs/tracks/dynamic/'],
 ['src/core/tokens/v2/','src/core/advisories/',
  'src/adapters/web/extractor/page/standards/','src/adapters/web/extractor/wire/standards/',
  'src/interfaces/requests/standards/','src/interfaces/tokens/',
  'src/report/standards/','test/track3/','docs/tracks/standards/']
]
const touched=new Map()
for (const [i,tip] of tips.entries()) {
  const sha=git('rev-parse',base+'^{commit}').trim()
  assert.equal(git('merge-base',base,tip).trim(),sha,'wrong base '+tip)
  const files=git('diff','--no-renames','--name-only','-z',sha,tip).split('\0').filter(Boolean)
  assert(files.length>0,'empty '+tip)
  for (const file of files) {
    const paths=owners.map(set=>set.some(p=>p.endsWith('/')?file.startsWith(p):file===p))
    assert.equal(paths.filter(Boolean).length,1,'unknown or shared '+file)
    assert(paths[i],tip+' crosses ownership '+file)
    const id=file.normalize('NFC').toLowerCase()
    assert(!touched.has(id),file+' also edited by '+touched.get(id))
    touched.set(id,tip)
  }
}
console.log('owned, disjoint:',touched.size)

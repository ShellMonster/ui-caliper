const { buildSync } = require('esbuild')
const { resolve, relative, sep } = require('node:path')
const { Script } = require('node:vm')
const root = resolve(__dirname, '..')
const web = 'src/adapters/web/'
const entries = {
  extractVisualAtomsInBrowser: 'extractor/page/run',
  runLayerBrowserProbe: 'layer-probe/page/run',
  isolateWatermarkOverlaysInBrowser: 'shields/page/watermark',
  restoreWatermarkOverlaysInBrowser: 'shields/page/watermark',
  isolateOtherOverlaySurfacesInBrowser: 'shields/page/layers',
  restoreOtherOverlaySurfacesInBrowser: 'shields/page/layers',
  renderRailCanvasOverlayInBrowser: 'redline/page/render',
  clearRailCanvasOverlayInBrowser: 'redline/page/clear',
  waitAnimationFramesInBrowser: 'readiness/page/frames',
  collectDynamic: 'extractor/page/dynamic/index'
}
function link(name) {
  if (!Object.hasOwn(entries, name)) throw Error('unknown entry '+name)
  const target = web+entries[name]+'.ts'
  const out = 'dist/adapters/web/programs/'+name+'.js'
  const result = buildSync({
    absWorkingDir:root, write:false, bundle:true, platform:'browser',
    target:'es2022', format:'esm', charset:'utf8', treeShaking:true,
    keepNames:false, minify:false, legalComments:'none', metafile:true,
    outfile:out, sourcemap:'external', sourcesContent:false,
    stdin:{loader:'ts', sourcefile:'bootstrap.ts', resolveDir:root,
      contents:'import { '+name+' as invoke } from "./'+target+'"; $caliperOut = invoke($caliperArg);'},
    banner:{js:'function '+name+'($caliperArg) {\n"use strict";\nlet $caliperOut;'},
    footer:{js:'return $caliperOut;\n}'}
  })
  for (const k of Object.keys(result.metafile.inputs)) {
    const id = relative(root,resolve(root,k)).split(sep).join('/')
    if (k !== 'bootstrap.ts' && !/^src\/adapters\/web\/(?:[\w-]+\/page\/|page-shared\/|extractor\/wire\/limits\.ts$)/.test(id))
      throw Error('foreign browser input '+k)
  }
  if (result.outputFiles.length !== 2 || Object.values(result.metafile.outputs).some(x=>x.imports.length))
    throw Error('unclosed bundle '+name)
  const source = result.outputFiles.find(x=>x.path.endsWith('.js')).text.trim()
  const map = result.outputFiles.find(x=>x.path.endsWith('.js.map')).text
  if (!source.startsWith('function '+name+'(')) throw Error('invalid wrapper')
  return {source,map}
}
function load(name) {
  const {source} = link(name)
  return new Script('('+source+')',{filename:'caliper/'+name+'.js'}).runInThisContext()
}
module.exports = {names:Object.keys(entries),link,load}

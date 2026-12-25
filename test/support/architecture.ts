import { existsSync, realpathSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve, relative, sep } from 'node:path'
import ts from 'typescript'

const allowed:Record<string,readonly string[]> = {
  core:['core'], report:['report','core'], runtime:['runtime','report','core'],
  adapters:['adapters','runtime','core'],
  interfaces:['interfaces','adapters','runtime','report','core'],
  'index.ts':['interfaces','adapters','runtime','report','core']
}

const LINKER_SPEC = '../../../../scripts/link-browser.cjs'
const FORBIDDEN_LOADERS = new Set(['require', 'createRequire', 'eval', 'getBuiltinModule'])

/**
 * Frozen grandfather list of pre-existing test files exceeding 800 lines.
 * Never add new entries here; all other `test/**\/*.test.ts` files must stay <= 800 lines.
 */
const LEGACY_LONG_TEST_FILES = new Set<string>([
  'test/android-control-states.test.ts',
  'test/architecture-ssot.test.ts',
  'test/browser.integration.test.ts',
  'test/capture-evidence.test.ts',
  'test/cross-platform-evaluation.test.ts',
  'test/interface-coverage.test.ts',
  'test/ios-control-states.test.ts',
  'test/layers.test.ts',
  'test/macos-adapter.test.ts',
  'test/macos-interfaces.test.ts',
  'test/mobile-and-optical.test.ts',
  'test/native-bounds-evidence.test.ts',
  'test/native-layer-evidence.test.ts',
  'test/native-state-matrix.test.ts',
  'test/report-capture-coverage.test.ts',
  'test/spacing-and-mobile-rules.test.ts',
  'test/step-p2-spatial-bounds.test.ts',
  'test/track3/integration/standards-chromium.test.ts',
  'test/wave5-root-cause-regressions.test.ts',
])

const SSOT_OWNERS = {
  safeFsFlags: new Set(['runtime/safe-fs.ts']),
  urlSanitize: new Set(['core/url-sanitize.ts']),
  version: new Set(['core/version.ts']),
  ownedFns: new Map<string, string>([
    ['semanticTarget', 'report/diff-core.ts'],
    ['sameTarget', 'report/diff-core.ts'],
    ['viewSlotKey', 'report/diff-core.ts'],
    ['verifyExtendedTargetIdentity', 'report/diff-core.ts'],
    ['verifyProvenancePair', 'report/diff-core.ts'],
    ['evaluateViewCoverageSignature', 'report/diff-core.ts'],
    ['computeClippedUnionArea', 'core/geometry.ts'],
    ['formatSpecViolationSummary', 'report/standards/tokens.ts'],
    ['isSameOriginStylesheet', 'adapters/web/page-shared/state.ts'],
    ['hasFourVisibleBorders', 'adapters/web/page-shared/paint.ts'],
  ]),
}

const SENSITIVE_PARAM_TOKEN_RE =
  /(?:^|[^a-zA-Z0-9_])(access_token|id_token|api_?key|token|secret|password|pass|pwd|auth|authorization|otp|pin|session|sid|cookie|jwt|bearer|sig|nonce|csrf|xsrf|oauth|refresh|ssn|hmac|ticket|grant|cred)(?=$|[^a-zA-Z0-9_])/gi

const EXACT_SENSITIVE_PARAM_NAME =
  /^(?:access_token|id_token|api_?key|token|secret|password|pass|pwd|auth|authorization|otp|pin|session|sid|cookie|jwt|bearer|sig|nonce|csrf|xsrf|oauth|refresh|ssn|hmac|ticket|grant|cred)$/i

export function countLines(text: string): number {
  if (text.length === 0) return 0
  return text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length
}

function loadWireLimitNames(root: string): Set<string> {
  const limitsPath = join(root, 'src', 'adapters', 'web', 'extractor', 'wire', 'limits.ts')
  const names = new Set<string>(['MAX_DIRECT_CHILD_SCAN', 'MAX_COVER_LINES'])
  if (!existsSync(limitsPath)) return names
  const sf = ts.createSourceFile(limitsPath, readFileSync(limitsPath, 'utf8'), ts.ScriptTarget.Latest, true)
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue
    if (!stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name)) names.add(decl.name.text)
    }
  }
  return names
}

function distinctSensitiveTokenCount(text: string): number {
  const seen = new Set<string>()
  for (const match of text.matchAll(SENSITIVE_PARAM_TOKEN_RE)) {
    if (match[1]) seen.add(match[1].toLowerCase())
  }
  return seen.size
}

function isSensitiveQueryPattern(text: string): boolean {
  if (distinctSensitiveTokenCount(text) >= 4) return true
  const hasQueryDelimiter = /\[\s*\?&\s*\]|\[\s*&\?\s*\]|\\?\?[^/]*=/.test(text) && /=/.test(text)
  if (!hasQueryDelimiter) return false
  const matches = text.match(
    /(?:^|[^a-zA-Z0-9_])(?:access_token|id_token|api_?key|token|secret|password|auth|authorization|session|jwt|bearer|sig|nonce)(?=$|[^a-zA-Z0-9_])/gi,
  )
  return (
    (matches?.length ?? 0) >= 2 ||
    /(?:^|[^a-zA-Z0-9_])(?:access_token|id_token|api_?key|secret|password)(?=$|[^a-zA-Z0-9_])/i.test(text)
  )
}

function unwrapExpr(expr: ts.Expression): ts.Expression {
  let cur: ts.Expression = expr
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur) ||
    ts.isTypeAssertionExpression(cur) ||
    ts.isNonNullExpression(cur)
  ) {
    cur = cur.expression
  }
  return cur
}

function loadRegisteredPrograms(root: string): Set<string> {
  const linkerPath = join(root, 'scripts', 'link-browser.cjs')
  if (!existsSync(linkerPath)) return new Set()
  try {
    const mod = createRequire(import.meta.url)(linkerPath) as { names?: readonly string[] }
    return new Set((mod.names ?? []).map((name) => `adapters/web/programs/${name}.ts`))
  } catch {
    return new Set()
  }
}

function isAllowedProgramCreateRequire(node: ts.Node): boolean {
  if (ts.isImportSpecifier(node.parent) && node.parent.name === node) {
    const decl = node.parent.parent?.parent?.parent
    return (
      Boolean(decl) &&
      ts.isImportDeclaration(decl) &&
      ts.isStringLiteralLike(decl.moduleSpecifier) &&
      decl.moduleSpecifier.text === 'node:module'
    )
  }
  const call = node.parent
  if (
    !ts.isCallExpression(call) ||
    call.expression !== node ||
    call.arguments.length !== 1 ||
    !ts.isPropertyAccessExpression(call.arguments[0]) ||
    call.arguments[0].name.text !== 'url' ||
    !ts.isMetaProperty(call.arguments[0].expression)
  ) {
    return false
  }
  const outer = call.parent
  return (
    ts.isCallExpression(outer) &&
    outer.expression === call &&
    outer.arguments.length === 1 &&
    ts.isStringLiteralLike(outer.arguments[0]) &&
    outer.arguments[0].text === LINKER_SPEC
  )
}

export function violations(root:string) {
  const src=realpathSync(join(root,'src'))
  const fail:string[]=[]
  const key=(f:string)=>relative(src,f).split(sep).join('/')
  const group=(id:string)=>id.split('/')[0]
  const config=ts.readConfigFile(join(root,'tsconfig.json'),ts.sys.readFile)
  if (config.error) throw Error('invalid tsconfig')
  const opts=ts.parseJsonConfigFileContent(config.config,ts.sys,root).options
  const moduleResolutionCache=ts.createModuleResolutionCache(root,(s)=>s,opts)
  const realpathMemo=new Map<string,string>()
  const cachedRealpath=(p:string)=>{
    let r=realpathMemo.get(p)
    if (r===undefined) {r=realpathSync(p); realpathMemo.set(p,r)}
    return r
  }
  const registeredPrograms = loadRegisteredPrograms(root)
  const wireLimitNames = loadWireLimitNames(root)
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

  // Enforce <= 800 lines recursively across all test/**/*.test.ts (except frozen legacy list)
  const testDir = join(root, 'test')
  if (existsSync(testDir)) {
    const scanTests = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          scanTests(full)
          continue
        }
        if (!entry.isFile() || !entry.name.endsWith('.test.ts')) continue
        const relPath = relative(root, full).split(sep).join('/')
        if (LEGACY_LONG_TEST_FILES.has(relPath)) continue
        const testLines = countLines(readFileSync(full, 'utf8'))
        if (testLines > 800) fail.push(`${relPath} lines ${testLines}`)
      }
    }
    scanTests(testDir)
  }

  const browser=/^adapters\/web\/(?:[\w-]+\/page\/|page-shared\/|extractor\/wire\/limits\.ts$)/
  for (const [id,edges] of graph) {
    const path=resolve(src,id), layer=group(id), refs=allowed[layer]
    const code=readFileSync(path,'utf8')
    const report=(s:string)=>fail.push(id+' '+s)
    if (!Object.hasOwn(allowed,layer)) {report('unclassified'); continue}
    const lines=countLines(code)
    if (lines>800) report('lines '+lines)
    const sf=ts.createSourceFile(path,code,ts.ScriptTarget.Latest,true)
    if (sf.referencedFiles.length || sf.typeReferenceDirectives.length || sf.libReferenceDirectives.length)
      report('triple slash reference')
    const isRegisteredProgram = registeredPrograms.has(id)
    const isRequestModule = /^interfaces\/(requests\/|request-schema\.ts$)/.test(id)

    type ScopeBinding =
      | { readonly kind: 'string'; readonly value: string }
      | { readonly kind: 'fs-namespace' }
      | { readonly kind: 'fs-constants' }
      | { readonly kind: 'other' }

    const scopes: Array<Map<string, ScopeBinding>> = []
    const currentScope = () => scopes[scopes.length - 1]!
    const lookupBinding = (name: string): ScopeBinding | undefined => {
      for (let i = scopes.length - 1; i >= 0; i--) {
        const hit = scopes[i]!.get(name)
        if (hit !== undefined) return hit
      }
      return undefined
    }
    const bindPatternOther = (name: ts.BindingName, target: Map<string, ScopeBinding>) => {
      if (ts.isIdentifier(name)) {
        target.set(name.text, { kind: 'other' })
      } else {
        for (const el of name.elements) {
          if (ts.isOmittedExpression(el)) continue
          bindPatternOther(el.name, target)
        }
      }
    }
    const getStaticString = (expr: ts.Expression): string | null => {
      const cur = unwrapExpr(expr)
      if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur)) return cur.text
      if (ts.isIdentifier(cur)) {
        const binding = lookupBinding(cur.text)
        return binding?.kind === 'string' ? binding.value : null
      }
      return null
    }
    const isResolvedStaticString = (expr: ts.Expression): boolean => getStaticString(expr) !== null
    const isFsNamespaceExpr = (expr: ts.Expression): boolean => {
      const cur = unwrapExpr(expr)
      return ts.isIdentifier(cur) && lookupBinding(cur.text)?.kind === 'fs-namespace'
    }
    const isFsConstantsExpr = (expr: ts.Expression): boolean => {
      const cur = unwrapExpr(expr)
      if (ts.isIdentifier(cur)) return lookupBinding(cur.text)?.kind === 'fs-constants'
      if (ts.isPropertyAccessExpression(cur) && cur.name.text === 'constants') {
        return isFsNamespaceExpr(cur.expression)
      }
      if (ts.isElementAccessExpression(cur) && getStaticString(cur.argumentExpression) === 'constants') {
        return isFsNamespaceExpr(cur.expression)
      }
      return false
    }
    const isProcessExpr = (expr: ts.Expression): boolean => {
      const cur = unwrapExpr(expr)
      if (ts.isIdentifier(cur) && cur.text === 'process') {
        return lookupBinding('process') === undefined
      }
      if (
        ts.isPropertyAccessExpression(cur) &&
        cur.name.text === 'process' &&
        ts.isIdentifier(unwrapExpr(cur.expression)) &&
        (unwrapExpr(cur.expression) as ts.Identifier).text === 'globalThis'
      ) {
        return true
      }
      return false
    }
    const isDetectorVersionPropName = (name: ts.PropertyName): boolean => {
      if (ts.isIdentifier(name)) return name.text === 'detectorVersion'
      if (ts.isStringLiteralLike(name)) return name.text === 'detectorVersion'
      if (ts.isComputedPropertyName(name)) return getStaticString(name.expression) === 'detectorVersion'
      return false
    }
    const classifyVarDecl = (decl: ts.VariableDeclaration, target: Map<string, ScopeBinding>) => {
      if (!decl.initializer) {
        bindPatternOther(decl.name, target)
        return
      }
      if (ts.isIdentifier(decl.name)) {
        const strVal = getStaticString(decl.initializer)
        if (strVal !== null) {
          target.set(decl.name.text, { kind: 'string', value: strVal })
        } else if (isFsNamespaceExpr(decl.initializer)) {
          target.set(decl.name.text, { kind: 'fs-namespace' })
        } else if (isFsConstantsExpr(decl.initializer)) {
          target.set(decl.name.text, { kind: 'fs-constants' })
        } else {
          target.set(decl.name.text, { kind: 'other' })
        }
      } else if (ts.isObjectBindingPattern(decl.name)) {
        const fromFs = isFsNamespaceExpr(decl.initializer)
        for (const el of decl.name.elements) {
          const propName = el.propertyName
            ? ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName)
              ? el.propertyName.text
              : ts.isComputedPropertyName(el.propertyName)
                ? getStaticString(el.propertyName.expression)
                : null
            : ts.isIdentifier(el.name)
              ? el.name.text
              : null
          if (fromFs && propName === 'constants' && ts.isIdentifier(el.name)) {
            target.set(el.name.text, { kind: 'fs-constants' })
          } else {
            bindPatternOther(el.name, target)
          }
        }
      } else {
        bindPatternOther(decl.name, target)
      }
    }
    const registerBlockStatements = (
      stmts: ts.NodeArray<ts.Statement>,
      target: Map<string, ScopeBinding>,
    ) => {
      // Pass 1: imports, function/class declarations, and non-const declarations (lexical shadowing)
      for (const stmt of stmts) {
        if (ts.isImportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteralLike(stmt.moduleSpecifier)) {
          const mod = stmt.moduleSpecifier.text
          const isFs = mod === 'node:fs' || mod === 'node:fs/promises'
          const ic = stmt.importClause
          if (ic?.name) {
            target.set(ic.name.text, isFs ? { kind: 'fs-namespace' } : { kind: 'other' })
          }
          if (ic?.namedBindings) {
            if (ts.isNamespaceImport(ic.namedBindings)) {
              target.set(
                ic.namedBindings.name.text,
                isFs ? { kind: 'fs-namespace' } : { kind: 'other' },
              )
            } else if (ts.isNamedImports(ic.namedBindings)) {
              for (const el of ic.namedBindings.elements) {
                const importedName = el.propertyName ? el.propertyName.text : el.name.text
                target.set(
                  el.name.text,
                  isFs && importedName === 'constants'
                    ? { kind: 'fs-constants' }
                    : { kind: 'other' },
                )
              }
            }
          }
        } else if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) && stmt.name) {
          target.set(stmt.name.text, { kind: 'other' })
        } else if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            bindPatternOther(decl.name, target)
          }
        }
      }
      // Pass 2 & 3 (fixed-point for same-block const chains, strictly local to this lexical block)
      for (let pass = 0; pass < 2; pass++) {
        for (const stmt of stmts) {
          if (!ts.isVariableStatement(stmt)) continue
          const isConst = Boolean(stmt.declarationList.flags & ts.NodeFlags.Const)
          if (!isConst) continue
          for (const decl of stmt.declarationList.declarations) {
            classifyVarDecl(decl, target)
          }
        }
      }
    }

    function edge(spec:string, erased=false) {
      if (!/^\.{1,2}\//.test(spec)) {
        if (browser.test(id)) {report('browser external '+spec);return}
        if (spec.startsWith('node:')) {
          if (layer === 'core') {
            if (spec === 'node:zlib') return
            report('external ' + spec); return
          }
          if (layer === 'report') {
            if (spec === 'node:path') return
            report('report external ' + spec); return
          }
          if (isRequestModule && (spec === 'node:fs' || spec.startsWith('node:fs/'))) {
            report('request external ' + spec); return
          }
          return
        }
        if (spec==='playwright') {
          if (/^adapters\/web\//.test(id) || layer==='interfaces') return
          report('external playwright'); return
        }
        report('external '+spec);return
      }
      const found=ts.resolveModuleName(spec,path,opts,ts.sys,moduleResolutionCache).resolvedModule
      if (!found) {report('unresolved '+spec);return}
      const dest=key(cachedRealpath(found.resolvedFileName))
      if (!graph.has(dest) || !refs.includes(group(dest))) report('forbidden -> '+dest)
      if (browser.test(id) && !erased && !browser.test(dest)) report('browser leak '+dest)
      edges.add(dest)
    }
    function visit(n:ts.Node) {
      let pushedScope = false
      if (ts.isSourceFile(n) || ts.isBlock(n) || ts.isModuleBlock(n)) {
        const frame = new Map<string, ScopeBinding>()
        scopes.push(frame)
        pushedScope = true
        registerBlockStatements(n.statements, frame)
      } else if (ts.isCaseClause(n) || ts.isDefaultClause(n)) {
        const frame = new Map<string, ScopeBinding>()
        scopes.push(frame)
        pushedScope = true
        registerBlockStatements(n.statements, frame)
      } else if (ts.isFunctionLike(n)) {
        const frame = new Map<string, ScopeBinding>()
        if ((ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) && n.name) {
          frame.set(n.name.text, { kind: 'other' })
        }
        for (const param of n.parameters) {
          bindPatternOther(param.name, frame)
        }
        scopes.push(frame)
        pushedScope = true
      } else if (ts.isCatchClause(n)) {
        const frame = new Map<string, ScopeBinding>()
        if (n.variableDeclaration) bindPatternOther(n.variableDeclaration.name, frame)
        scopes.push(frame)
        pushedScope = true
      } else if (ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n)) {
        const frame = new Map<string, ScopeBinding>()
        if (n.initializer && ts.isVariableDeclarationList(n.initializer)) {
          for (const decl of n.initializer.declarations) {
            bindPatternOther(decl.name, frame)
          }
        }
        scopes.push(frame)
        pushedScope = true
      }
      try {
      if (ts.isVariableDeclaration(n) && n.parent && ts.isVariableDeclarationList(n.parent)) {
        const isConst = Boolean(n.parent.flags & ts.NodeFlags.Const)
        if (!isConst) classifyVarDecl(n, currentScope())
      }
      if (ts.isModuleDeclaration(n) && (ts.isStringLiteral(n.name)||(n.flags&ts.NodeFlags.GlobalAugmentation)))
        report('augmentation')
      if (ts.isImportDeclaration(n)) {
        const s=n.moduleSpecifier
        if (s && ts.isStringLiteralLike(s)) edge(s.text, !!n.importClause?.isTypeOnly)
      } else if (ts.isExportDeclaration(n)) {
        const s=n.moduleSpecifier
        if (s && ts.isStringLiteralLike(s)) edge(s.text, n.isTypeOnly)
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
      if (ts.isIdentifier(n) && FORBIDDEN_LOADERS.has(n.text)) {
        if (!(isRegisteredProgram && n.text === 'createRequire' && isAllowedProgramCreateRequire(n))) {
          report('dynamic loader ' + n.text)
        }
      }
      if (ts.isElementAccessExpression(n)) {
        const resolvedProp = getStaticString(n.argumentExpression)
        if (resolvedProp !== null && FORBIDDEN_LOADERS.has(resolvedProp)) {
          report('dynamic loader ' + resolvedProp)
        } else if (isProcessExpr(n.expression) && !ts.isStringLiteralLike(n.argumentExpression)) {
          report('dynamic loader process[computed]')
        }
      }
      if ((ts.isNewExpression(n)||ts.isCallExpression(n)) && ts.isIdentifier(n.expression)&&n.expression.text==='Function')
        report('Function constructor')
      if (ts.isMetaProperty(n)&&browser.test(id)) report('import.meta')
      // Zero-overhead SSOT anti-rot AST ownership rules
      const isNoFollowAccess =
        (ts.isPropertyAccessExpression(n) && n.name.text === 'O_NOFOLLOW') ||
        (ts.isElementAccessExpression(n) && getStaticString(n.argumentExpression) === 'O_NOFOLLOW') ||
        (ts.isBindingElement(n) &&
          ((n.propertyName &&
            ((ts.isIdentifier(n.propertyName) && n.propertyName.text === 'O_NOFOLLOW') ||
              (ts.isStringLiteralLike(n.propertyName) && n.propertyName.text === 'O_NOFOLLOW'))) ||
            (!n.propertyName && ts.isIdentifier(n.name) && n.name.text === 'O_NOFOLLOW')))
      if (isNoFollowAccess && !SSOT_OWNERS.safeFsFlags.has(id)) {
        report('ssot: O_NOFOLLOW fd I/O must go through runtime/safe-fs.ts')
      }
      // Block dynamic computed access `constants[flag]` / `fs.constants[flag]` / `fs["constants"][flag]` / alias[flag]
      if (
        !SSOT_OWNERS.safeFsFlags.has(id) &&
        ts.isElementAccessExpression(n) &&
        !ts.isStringLiteralLike(n.argumentExpression)
      ) {
        if (isFsConstantsExpr(n.expression)) {
          report('ssot: dynamic fs.constants access must go through runtime/safe-fs.ts')
        }
      }
      // Block hardcoded detectorVersion string literals (direct or lexical const) outside core/version.ts
      if (!SSOT_OWNERS.version.has(id)) {
        const isHardcodedDetectorVersion =
          (ts.isPropertyAssignment(n) &&
            isDetectorVersionPropName(n.name) &&
            isResolvedStaticString(n.initializer)) ||
          (ts.isPropertyDeclaration(n) &&
            isDetectorVersionPropName(n.name) &&
            Boolean(n.initializer) &&
            isResolvedStaticString(n.initializer!)) ||
          (ts.isVariableDeclaration(n) &&
            ts.isIdentifier(n.name) &&
            n.name.text === 'detectorVersion' &&
            Boolean(n.initializer) &&
            isResolvedStaticString(n.initializer!)) ||
          (ts.isBinaryExpression(n) &&
            n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            ((ts.isIdentifier(n.left) && n.left.text === 'detectorVersion') ||
              (ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'detectorVersion') ||
              (ts.isElementAccessExpression(n.left) &&
                getStaticString(n.left.argumentExpression) === 'detectorVersion')) &&
            isResolvedStaticString(n.right))
        if (isHardcodedDetectorVersion) {
          report('ssot: detectorVersion must reference UI_CALIPER_VERSION from core/version.ts')
        }
      }
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'LOCAL_CDP_HOSTS' && !SSOT_OWNERS.urlSanitize.has(id)) {
        report('ssot: LOCAL_CDP_HOSTS must be imported from core/url-sanitize.ts')
      }
      const isDevtoolsRegexLiteral =
        n.kind === ts.SyntaxKind.RegularExpressionLiteral &&
        /(?:\\\/|\/)?devtools(?:\\\/|\/)/i.test((n as ts.RegularExpressionLiteral).text)
      const isDevtoolsRegExpCtor =
        (ts.isNewExpression(n) || ts.isCallExpression(n)) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === 'RegExp' &&
        Boolean(n.arguments?.[0]) &&
        ((ts.isStringLiteralLike(n.arguments![0]) &&
          /devtools/i.test((n.arguments![0] as ts.StringLiteralLike).text)) ||
          (ts.isRegularExpressionLiteral(n.arguments![0]) &&
            /devtools/i.test(n.arguments![0].text)))
      if ((isDevtoolsRegexLiteral || isDevtoolsRegExpCtor) && !SSOT_OWNERS.urlSanitize.has(id)) {
        report('ssot: DevTools URL redaction regex must live in core/url-sanitize.ts')
      }
      const isSensitiveParamList =
        ts.isArrayLiteralExpression(n) &&
        (() => {
          const seen = new Set<string>()
          for (const el of n.elements) {
            if (ts.isStringLiteralLike(el) && EXACT_SENSITIVE_PARAM_NAME.test(el.text.trim())) {
              seen.add(el.text.trim().toLowerCase())
            }
          }
          return seen.size >= 4
        })()
      const isSensitiveQueryRegex =
        (n.kind === ts.SyntaxKind.RegularExpressionLiteral &&
          isSensitiveQueryPattern((n as ts.RegularExpressionLiteral).text)) ||
        ((ts.isNewExpression(n) || ts.isCallExpression(n)) &&
          ts.isIdentifier(n.expression) &&
          n.expression.text === 'RegExp' &&
          Boolean(n.arguments?.[0]) &&
          ((ts.isStringLiteralLike(n.arguments![0]) &&
            isSensitiveQueryPattern((n.arguments![0] as ts.StringLiteralLike).text)) ||
            (ts.isRegularExpressionLiteral(n.arguments![0]) &&
              isSensitiveQueryPattern(n.arguments![0].text)))) ||
        (ts.isVariableDeclaration(n) &&
          ts.isIdentifier(n.name) &&
          /^SENSITIVE_(?:QUERY_|PARAM_)/.test(n.name.text)) ||
        isSensitiveParamList
      if (isSensitiveQueryRegex && !SSOT_OWNERS.urlSanitize.has(id)) {
        report('ssot: sensitive query redaction regex must live in core/url-sanitize.ts')
      }
      if (ts.isFunctionDeclaration(n) && n.name) {
        const owner = SSOT_OWNERS.ownedFns.get(n.name.text)
        if (owner && id !== owner) report(`ssot: ${n.name.text} must live in ${owner}`)
      }
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        let init: ts.Expression = n.initializer
        while (ts.isParenthesizedExpression(init)) init = init.expression
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          const owner = SSOT_OWNERS.ownedFns.get(n.name.text)
          if (owner && id !== owner) report(`ssot: ${n.name.text} must live in ${owner}`)
        }
      }
      if (/^adapters\/web\/extractor\/wire\/(?:.+\/)?decode\.ts$/.test(id)) {
        const isJsonStringifyAccess =
          (ts.isPropertyAccessExpression(n) &&
            ts.isIdentifier(n.expression) &&
            n.expression.text === 'JSON' &&
            n.name.text === 'stringify') ||
          (ts.isElementAccessExpression(n) &&
            ts.isIdentifier(n.expression) &&
            n.expression.text === 'JSON' &&
            ts.isStringLiteralLike(n.argumentExpression) &&
            n.argumentExpression.text === 'stringify') ||
          (ts.isVariableDeclaration(n) &&
            ts.isObjectBindingPattern(n.name) &&
            Boolean(n.initializer) &&
            ts.isIdentifier(n.initializer!) &&
            n.initializer!.text === 'JSON' &&
            n.name.elements.some((el) => {
              if (el.propertyName) {
                return (
                  (ts.isIdentifier(el.propertyName) && el.propertyName.text === 'stringify') ||
                  (ts.isStringLiteralLike(el.propertyName) && el.propertyName.text === 'stringify')
                )
              }
              return ts.isIdentifier(el.name) && el.name.text === 'stringify'
            }))
        if (isJsonStringifyAccess) {
          report('ssot: wire decoders must use assertWirePayloadByteBudget from wire/record.ts instead of JSON.stringify')
        }
      }
      if (
        /^adapters\/web\/extractor\/(?:page\/|wire\/)/.test(id) &&
        id !== 'adapters/web/extractor/wire/limits.ts' &&
        ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        (/^(?:MAX_.*_WIRE|WIRE_CAP_|PAGE_MAX_)/.test(n.name.text) || wireLimitNames.has(n.name.text))
      ) {
        report(`ssot: wire limit ${n.name.text} must be defined in adapters/web/extractor/wire/limits.ts`)
      }
      ts.forEachChild(n,visit)
      } finally {
        if (pushedScope) scopes.pop()
      }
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
    if (/^core\/(rails[./]|rules\/|optical\/|attribution\/|types\/l0\/|(?:rule-catalog|rule-copy|finding-collector|crops|offscreen-redline|redline-badge-layout|pixel-fallback|spacing-rules|dom-rules|layer-rules|pill-optical)\.ts$)/.test(id)) return 0
    if (/^core\/(guidelines\/|types\/l1\/|(?:guideline-catalog|target-guidelines)\.ts$)/.test(id)) return 1
    if (/^core\/(tokens\/|types\/l2\/)/.test(id)) return 2
    if (/^core\/(advisories\/|types\/l3\/)/.test(id)) return 3
    return -1
  }
  const UNION_BARRIER = new Set(['core/types/analysis.ts', 'core/types/config.ts', 'core/pipeline/prepare.ts'])
  const reachableExcludingUnion = (start: string): Set<string> => {
    const out = new Set<string>()
    const queue = [...(graph.get(start) ?? [])]
    while (queue.length > 0) {
      const cur = queue.pop()!
      if (out.has(cur) || UNION_BARRIER.has(cur)) continue
      out.add(cur)
      for (const next of graph.get(cur) ?? []) queue.push(next)
    }
    return out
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
      if (tier(id)===0 && d==='core/dynamic/compare.ts')
        fail.push(id+' tier -> '+d)
    }
    if (id === 'core/guidelines.ts') {
      for (const d of reachableExcludingUnion(id)) {
        if (tier(d) === 3) fail.push(`${id} tier -> ${d}`)
      }
    }
    if (id === 'core/pipeline/run-l0.ts') {
      for (const d of reachableExcludingUnion(id)) {
        if (tier(d) >= 1 || d === 'core/dynamic/compare.ts') {
          fail.push(`${id} tier -> ${d}`)
        }
      }
    }
  }
  return [...new Set(fail)].sort()
}

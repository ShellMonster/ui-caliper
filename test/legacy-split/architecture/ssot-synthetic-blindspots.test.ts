import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { violations } from '../../support/architecture.js';

const REPO_ROOT = resolve(__dirname, '../../..');

describe('Architecture Guards — synthetic boundary & SSOT blindspots', () => {
  it('rejects report node:* builtins (except node:path), non-web playwright, tier re-exports, and unauthorized createRequire', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-arch-guard-'));
    try {
      const write = (relPath: string, content: string) => {
        const full = join(tmpRoot, relPath);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content);
      };
      write('AGENTS.md', '# tiny\n');
      write('tsconfig.json', JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
        },
      }));
      write('scripts/link-browser.cjs', "module.exports = { names: ['extractVisualAtomsInBrowser'] };\n");
      write('src/index.ts', 'export const ok = 1;\n');
      write('src/core/types/l1/guideline.ts', 'export type GuidelineProfile = "off";\n');
      write('src/core/rules/dom/analyze.ts', "export * from '../../types/l1/guideline.js';\n");
      write('src/core/rails/analyze.ts', "export * from '../types/l1/guideline.js';\n");
      write('src/core/rules/spacing/analyze.ts', "export { type GuidelineProfile } from '../../types/l1/guideline.js';\n");
      write('src/core/optical/analyze.ts', "export * from '../types/l1/guideline.js';\n");
      write('src/report/ok.ts', "import { basename } from 'node:path';\nexport const b = basename('a/b');\n");
      write('src/report/bad-fs.ts', "import { readFileSync } from 'node:fs';\nexport const r = readFileSync;\n");
      write('src/report/bad-reexport.ts', "export { readFileSync } from 'node:fs';\n");
      write('src/report/bad-os.ts', "import { tmpdir } from 'node:os';\nexport const t = tmpdir;\n");
      write('src/interfaces/requests/bad.ts', "import { readFileSync } from 'node:fs';\nexport const r = readFileSync;\n");
      write('src/adapters/android/bad.ts', "import { chromium } from 'playwright';\nexport const c = chromium;\n");
      write('src/adapters/ios/bad.ts', "import { chromium } from 'playwright';\nexport const c = chromium;\n");
      write('src/adapters/macos/bad.ts', "import { chromium } from 'playwright';\nexport const c = chromium;\n");
      write('src/adapters/web/ok-pw.ts', "import type { Page } from 'playwright';\nexport type P = Page;\n");
      write(
        'src/adapters/web/programs/extractVisualAtomsInBrowser.ts',
        "import { createRequire } from 'node:module';\nconst { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');\nexport const extractVisualAtomsInBrowser = load('extractVisualAtomsInBrowser');\n",
      );
      write(
        'src/adapters/web/programs/rogue.ts',
        "import { createRequire } from 'node:module';\nexport const x = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');\n",
      );
      write(
        'src/runtime/aliased-require.ts',
        "import { createRequire as cr } from 'node:module';\nexport const x = cr(import.meta.url);\n",
      );
      write(
        'src/runtime/bracket-require.ts',
        "import * as mod from 'node:module';\nexport const x = mod['createRequire'];\n",
      );

      const found = violations(tmpRoot);
      expect(found).toContain('core/rules/dom/analyze.ts tier -> core/types/l1/guideline.ts');
      expect(found).toContain('core/rails/analyze.ts tier -> core/types/l1/guideline.ts');
      expect(found).toContain('core/rules/spacing/analyze.ts tier -> core/types/l1/guideline.ts');
      expect(found).toContain('core/optical/analyze.ts tier -> core/types/l1/guideline.ts');
      expect(found).toContain('report/bad-fs.ts report external node:fs');
      expect(found).toContain('report/bad-reexport.ts report external node:fs');
      expect(found).toContain('report/bad-os.ts report external node:os');
      expect(found).toContain('interfaces/requests/bad.ts request external node:fs');
      expect(found).toContain('adapters/android/bad.ts external playwright');
      expect(found).toContain('adapters/ios/bad.ts external playwright');
      expect(found).toContain('adapters/macos/bad.ts external playwright');
      expect(found).toContain('adapters/web/programs/rogue.ts dynamic loader createRequire');
      expect(found).toContain('runtime/aliased-require.ts dynamic loader createRequire');
      expect(found).toContain('runtime/bracket-require.ts dynamic loader createRequire');
      expect(found.some((v) => v.startsWith('report/ok.ts'))).toBe(false);
      expect(found.some((v) => v.startsWith('adapters/web/ok-pw.ts'))).toBe(false);
      expect(found.some((v) => v.startsWith('adapters/web/programs/extractVisualAtomsInBrowser.ts'))).toBe(false);

      // Even a registered program file cannot use createRequire for anything other than scripts/link-browser.cjs
      write(
        'src/adapters/web/programs/extractVisualAtomsInBrowser.ts',
        "import { createRequire } from 'node:module';\nexport const bad = createRequire(import.meta.url)('node:fs');\n",
      );
      expect(violations(tmpRoot)).toContain(
        'adapters/web/programs/extractVisualAtomsInBrowser.ts dynamic loader createRequire',
      );
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('keeps src/core/types/observation.ts tier-neutral so L2 tokens/v2 and L3 advisories can import ExtractedPageContext with zero violations', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-obs-tier-'));
    try {
      const write = (relPath: string, content: string) => {
        const full = join(tmpRoot, relPath);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content);
      };
      write('AGENTS.md', '# tiny\n');
      write('tsconfig.json', JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
        },
      }));
      write('scripts/link-browser.cjs', 'module.exports = { names: [] };\n');
      write('src/index.ts', 'export const ok = 1;\n');
      for (const file of [
        'base.ts',
        'bounds.ts',
        'scope.ts',
        'atom.ts',
        'signals.ts',
        'paint.ts',
        'observation.ts',
      ]) {
        write(
          `src/core/types/${file}`,
          readFileSync(join(REPO_ROOT, 'src/core/types', file), 'utf8'),
        );
      }
      write(
        'src/core/advisories/run.ts',
        "import type { ExtractedPageContext } from '../types/observation.js';\nexport function runAdvisories(ctx: ExtractedPageContext): number { return ctx.atoms.length; }\n",
      );
      write(
        'src/core/tokens/v2/evaluate.ts',
        "import type { ExtractedPageContext } from '../../types/observation.js';\nexport function evaluateTokensV2(ctx: ExtractedPageContext): number { return ctx.atoms.length; }\n",
      );
      expect(violations(tmpRoot)).toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('catches all 8 v0.9.2 AST & SSOT blind spots on synthetic violations while allowing clean counterparts', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'ui-caliper-arch-blindspots-'));
    const write = (rel: string, content: string) => {
      const abs = join(tmpRoot, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, 'utf8');
    };
    const makeBaseRepo = () => {
      write('AGENTS.md', '# tmp\n');
      write('tsconfig.json', JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
        },
      }));
      write('scripts/link-browser.cjs', 'module.exports = { names: [] };\n');
      write('src/index.ts', 'export const ok = 1;\n');
      write('src/core/version.ts', "export const UI_CALIPER_VERSION = '0.9.2';\n");
      write('src/core/advisories/run.ts', 'export const advisory = 1;\n');
      write('src/core/dynamic/compare.ts', 'export const compared = 1;\n');
      write('src/core/guidelines.ts', 'export const g = 1;\n');
      write('src/core/pipeline/run-l0.ts', 'export const l0 = 1;\n');
      write('src/core/rules/spacing/check.ts', 'export const s = 1;\n');
      write('src/core/url-sanitize.ts', "export const PAT = /(?:token|secret|password|apikey)/i;\n");
      write('src/runtime/safe-fs.ts', "import { constants } from 'node:fs';\nexport const f = constants.O_NOFOLLOW;\n");
      write('src/adapters/web/extractor/wire/limits.ts', 'export const MAX_COVER_LINES = 12;\n');
      write('src/adapters/web/extractor/wire/coverage/decode.ts', "import { MAX_COVER_LINES } from '../limits.js';\nexport const cap = MAX_COVER_LINES;\n");
    };

    try {
      makeBaseRepo();
      expect(violations(tmpRoot)).toEqual([]);

      // 1a. core/guidelines.ts reaching L3
      write('src/core/guidelines.ts', "import { advisory } from './advisories/run.js';\nexport const g = advisory;\n");
      // 1b. core/pipeline/run-l0.ts reaching L3
      write('src/core/pipeline/run-l0.ts', "import { advisory } from '../advisories/run.js';\nexport const l0 = advisory;\n");
      // 2. L0 rule reaching core/dynamic/compare.ts
      write('src/core/rules/spacing/check.ts', "import { compared } from '../../dynamic/compare.js';\nexport const s = compared;\n");
      // 3. process.getBuiltinModule bypass
      write('src/core/loader-bypass.ts', "export const osMod = process.getBuiltinModule('node:os');\n");
      // 4a. CR-only (\r) >800 line source file bypass
      write('src/core/cr-only-long.ts', Array.from({ length: 805 }, (_, i) => `const x${i} = ${i};`).join('\r'));
      // 4b. test/v092-*.test.ts >800 lines
      write('test/v092-too-long.test.ts', Array.from({ length: 805 }, () => '// line').join('\n'));
      // 5. hardcoded detectorVersion outside core/version.ts
      write('src/report/bad-version.ts', "export const meta = { detectorVersion: '0.9.1' };\n");
      // 6. dynamic fs.constants[flag] and constants[flag] outside runtime/safe-fs.ts
      write('src/runtime/bad-fs.ts', "import * as fs from 'node:fs';\nimport { constants } from 'node:fs';\nexport const a = (fs.constants as Record<string, number>)['O_' + 'NOFOLLOW'];\nexport const b = (constants as Record<string, number>)['O_' + 'NOFOLLOW'];\n");
      // 7. sensitive param regex & list without [?&]/= outside core/url-sanitize.ts
      write('src/report/bad-redact.ts', "export const r = /(?:token|secret|password|apikey)/i;\nexport const list = ['token', 'secret', 'password', 'session_id'];\n");
      // 8. local MAX_COVER_LINES redefinition inside extractor/wire/coverage/decode.ts
      write('src/adapters/web/extractor/wire/coverage/decode.ts', 'const MAX_COVER_LINES = 12;\nexport const cap = MAX_COVER_LINES;\n');

      const found = violations(tmpRoot);
      expect(found).toContain('core/guidelines.ts tier -> core/advisories/run.ts');
      expect(found).toContain('core/pipeline/run-l0.ts tier -> core/advisories/run.ts');
      expect(found).toContain('core/rules/spacing/check.ts tier -> core/dynamic/compare.ts');
      expect(found.some((v) => v.includes('core/loader-bypass.ts') && v.includes('getBuiltinModule'))).toBe(true);
      expect(found.some((v) => v.includes('core/cr-only-long.ts lines 805'))).toBe(true);
      expect(found).toContain('test/v092-too-long.test.ts lines 805');
      expect(found.some((v) => v.includes('report/bad-version.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(found.some((v) => v.includes('runtime/bad-fs.ts') && v.includes('dynamic fs.constants'))).toBe(true);
      expect(found.some((v) => v.includes('report/bad-redact.ts') && v.includes('sensitive query redaction'))).toBe(true);
      expect(found.some((v) => v.includes('wire/coverage/decode.ts') && v.includes('MAX_COVER_LINES'))).toBe(true);

      // Clean counterparts using SSOT imports / compliant files must return to zero violations
      rmSync(join(tmpRoot, 'src/core/loader-bypass.ts'));
      rmSync(join(tmpRoot, 'src/core/cr-only-long.ts'));
      rmSync(join(tmpRoot, 'test/v092-too-long.test.ts'));
      write('src/report/bad-version.ts', "import { UI_CALIPER_VERSION } from '../core/version.js';\nexport const meta = { detectorVersion: UI_CALIPER_VERSION };\n");
      write('src/runtime/bad-fs.ts', "import { f } from './safe-fs.js';\nexport const readFlag = () => f;\n");
      write('src/report/bad-redact.ts', "import { PAT } from '../core/url-sanitize.js';\nexport const r = PAT;\n");
      makeBaseRepo();
      expect(violations(tmpRoot)).toEqual([]);

      // Additional bypass variants hardened in PR 4 review:
      const longTestBody = Array.from({ length: 801 }, () => '// line').join('\n');
      write('test/new-case.test.ts', longTestBody);
      write('test/track3/node/v092-deep.test.ts', longTestBody);
      write('src/core/proc-alias.ts', 'const op = "getBuiltinModule" as const;\nexport const m = (process as unknown as Record<string, (s: string) => unknown>)[op]("node:os");\n');
      write('src/core/proc-computed.ts', 'export const pick = (k: string) => (process as unknown as Record<string, unknown>)[k];\n');
      write('src/runtime/fs-bracket.ts', 'import * as fs from "node:fs";\nexport const read = (flag: string) => (fs["constants"] as unknown as Record<string, number>)[flag];\n');
      write('src/runtime/fs-alias.ts', 'import { constants } from "node:fs";\nconst fsBits = constants;\nexport const read = (flag: string) => (fsBits as unknown as Record<string, number>)[flag];\n');
      write('src/report/ver-bracket.ts', 'export const meta: Record<string, string> = {};\nmeta["detectorVersion"] = "0.9.2";\n');
      write('src/report/ver-computed.ts', 'export const meta = { ["detectorVersion"]: "0.9.2" };\n');
      write('src/report/ver-class.ts', 'export class Meta { detectorVersion = "0.9.2"; }\n');

      const bypasses = violations(tmpRoot);
      expect(bypasses).toContain('test/new-case.test.ts lines 801');
      expect(bypasses).toContain('test/track3/node/v092-deep.test.ts lines 801');
      expect(bypasses.some((v) => v.includes('core/proc-alias.ts') && v.includes('getBuiltinModule'))).toBe(true);
      expect(bypasses.some((v) => v.includes('core/proc-computed.ts') && v.includes('process[computed]'))).toBe(true);
      expect(bypasses.some((v) => v.includes('runtime/fs-bracket.ts') && v.includes('dynamic fs.constants'))).toBe(true);
      expect(bypasses.some((v) => v.includes('runtime/fs-alias.ts') && v.includes('dynamic fs.constants'))).toBe(true);
      expect(bypasses.some((v) => v.includes('report/ver-bracket.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(bypasses.some((v) => v.includes('report/ver-computed.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(bypasses.some((v) => v.includes('report/ver-class.ts') && v.includes('detectorVersion'))).toBe(true);

      // Lexical scope stack precision (4 positive/negative pairs):
      for (const rel of [
        'test/new-case.test.ts',
        'test/track3/node/v092-deep.test.ts',
        'src/core/proc-alias.ts',
        'src/core/proc-computed.ts',
        'src/runtime/fs-bracket.ts',
        'src/runtime/fs-alias.ts',
        'src/report/ver-bracket.ts',
        'src/report/ver-computed.ts',
        'src/report/ver-class.ts',
      ]) {
        rmSync(join(tmpRoot, rel));
      }
      expect(violations(tmpRoot)).toEqual([]);

      write(
        'src/report/scope-outer-bad.ts',
        'const k = "detectorVersion";\nexport const meta = { [k]: "0.9.2" };\nexport function title() { const k = "title"; return k; }\n',
      );
      write(
        'src/report/scope-outer-clean.ts',
        'const k = "title";\nexport const meta = { [k]: "0.9.2" };\nexport function inner() { const k = "detectorVersion"; return k; }\n',
      );
      write(
        'src/runtime/scope-param-shadow.ts',
        'import { constants as values } from "node:fs";\nexport const keep = Boolean(values);\nexport function pick(values: number[], i: number) { return values[i]; }\n',
      );
      write(
        'src/runtime/scope-param-unshadowed.ts',
        'import { constants as values } from "node:fs";\nexport function leak(i: string) { return (values as unknown as Record<string, number>)[i]; }\n',
      );
      write(
        'src/report/scope-const-val-bad.ts',
        'const v = "0.9.2" as const;\nexport const meta = { detectorVersion: v };\n',
      );
      write(
        'src/report/scope-const-val-clean.ts',
        'import { UI_CALIPER_VERSION } from "../core/version.js";\nexport const meta = { detectorVersion: UI_CALIPER_VERSION };\n',
      );

      const scoped = violations(tmpRoot);
      expect(scoped.some((v) => v.includes('report/scope-outer-bad.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(scoped.some((v) => v.includes('report/scope-const-val-bad.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(scoped.some((v) => v.includes('runtime/scope-param-unshadowed.ts') && v.includes('dynamic fs.constants'))).toBe(true);
      expect(scoped.some((v) => v.includes('report/scope-outer-clean.ts'))).toBe(false);
      expect(scoped.some((v) => v.includes('runtime/scope-param-shadow.ts'))).toBe(false);
      expect(scoped.some((v) => v.includes('report/scope-const-val-clean.ts'))).toBe(false);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

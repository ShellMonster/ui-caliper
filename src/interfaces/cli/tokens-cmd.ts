import { validateTokenImportCliOptions } from '../requests/standards/options.js';
import { importTokens } from '../tokens/import.js';

/**
 * CLI handler for:
 *   `caliper tokens import <file.tokens.json> --mapping <mapping.json> --out <spec.json> [--json]`
 */
export async function runTokensSubcommand(rest: readonly string[]): Promise<void> {
  if (rest.length === 0 || rest[0] !== 'import') {
    throw new RangeError(
      'Usage: caliper tokens import <file.tokens.json> --mapping <mapping.json> --out <spec.json> [--json]',
    );
  }

  let tokensPath: string | undefined;
  let mappingPath: string | undefined;
  let outPath: string | undefined;
  let asJson = false;

  for (let i = 1; i < rest.length; i++) {
    const arg = rest[i];
    const consumeValue = (flag: string): string => {
      const next = rest[i + 1];
      if (next === undefined || !next.trim() || next.startsWith('-')) {
        throw new RangeError(`Missing value for ${flag}`);
      }
      i++;
      return next;
    };

    if (arg === '--mapping') {
      mappingPath = consumeValue(arg);
    } else if (arg === '--out') {
      outPath = consumeValue(arg);
    } else if (arg === '--json') {
      asJson = true;
    } else if (!arg.startsWith('-')) {
      if (tokensPath !== undefined) {
        throw new RangeError(`Unexpected positional argument for tokens import: ${arg}`);
      }
      tokensPath = arg;
    } else {
      throw new RangeError(`Unknown flag for caliper tokens import: ${arg}`);
    }
  }

  const validated = validateTokenImportCliOptions({
    tokensPath,
    mappingPath,
    outPath,
  });

  const result = await importTokens(validated);
  if (asJson) {
    console.log(
      JSON.stringify(
        {
          outPath: result.outPath,
          version: result.spec.version,
          formatVersion: result.formatVersion,
          ruleCount: result.spec.rules?.length ?? 0,
          designTokenSetCount: result.spec.designTokens?.length ?? 0,
          matchedTokenCount: result.matchedTokenCount,
          totalSourceTokens: result.totalSourceTokens,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `[caliper tokens import] wrote LayoutSpec (${result.spec.designTokens?.length ?? 0} token set(s), ${result.matchedTokenCount}/${result.totalSourceTokens} token(s)) -> ${result.outPath}`,
    );
  }
}

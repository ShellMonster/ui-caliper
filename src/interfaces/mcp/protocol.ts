import type { LayoutSpec } from '../../core/types/l2/spec.js';
import type { GuidelineProfile } from '../../core/types/l1/guideline.js';

export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const MAX_MCP_REQUEST_BYTES = 1024 * 1024;
/** Pull one line at a time. No pending promise chain or queue of parsed requests. */
export const MAX_MCP_QUEUE_BYTES = MAX_MCP_REQUEST_BYTES;

export interface JsonRpcRequest {
  readonly jsonrpc?: unknown;
  readonly id?: unknown;
  readonly method?: unknown;
  readonly params?: unknown;
}

export interface McpStandardsParams {
  readonly guidelines?: GuidelineProfile;
  readonly layoutSpec?: LayoutSpec;
}

export interface McpPaginationParams {
  readonly maxFindings?: number;
  readonly findingOffset?: number;
}

export class McpInvalidParamsError extends Error {}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function requireRecord(value: unknown, fieldName: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new McpInvalidParamsError(`${fieldName} must be an object`);
  }
  return value;
}

export function optionalMcpString(
  args: Record<string, unknown>,
  fieldName: string,
): string | undefined {
  const desc = Object.getOwnPropertyDescriptor(args, fieldName);
  if (!desc) return undefined;
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new McpInvalidParamsError(`Accessor property "${fieldName}" is not allowed`);
  }
  const value = desc.value;
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    throw new McpInvalidParamsError(`${fieldName} must be a non-empty string`);
  }
  return value;
}

export function optionalMcpBoolean(
  args: Record<string, unknown>,
  fieldName: string,
): boolean | undefined {
  const desc = Object.getOwnPropertyDescriptor(args, fieldName);
  if (!desc) return undefined;
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new McpInvalidParamsError(`Accessor property "${fieldName}" is not allowed`);
  }
  const value = desc.value;
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new McpInvalidParamsError(`${fieldName} must be a boolean`);
  }
  return value;
}

export function withInvalidParams<T>(parse: () => T): T {
  try {
    return parse();
  } catch (err) {
    if (err instanceof McpInvalidParamsError) throw err;
    throw new McpInvalidParamsError(err instanceof Error ? err.message : String(err));
  }
}

import { validateGuidelineProfile } from '../../core/guidelines.js';
import { parseLayoutSpec } from '../../core/tokens/v2/validate.js';
import { parseBoundedNumber } from '../request-schema.js';
import { UI_CALIPER_VERSION } from '../../core/version.js';
import { handleDiff } from './diff/handle.js';
import { MCP_DIFF_TOOL_SCHEMA } from './diff/schema.js';
import { runDoctor } from './doctor.js';
import {
  isRecord,
  MCP_PROTOCOL_VERSION,
  McpInvalidParamsError,
  requireRecord,
  withInvalidParams,
  type JsonRpcRequest,
} from './protocol.js';
import { MCP_TOOLS } from './schemas.js';
import { executeMcpMacOSScanTool } from './tools/macos.js';
import { executeMcpMobileScanTool } from './tools/mobile.js';
import { executeMcpWebScanTool } from './tools/scan.js';

export async function handleMcpJsonRpc(req: unknown): Promise<Record<string, unknown> | null> {
  if (!isRecord(req)) {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }
  const request = req as JsonRpcRequest;
  const id = request.id;
  const method = typeof request.method === 'string' ? request.method : '';

  // Notifications have no id and expect no response
  if (id === undefined) {
    return null;
  }

  if (
    (request.jsonrpc !== undefined && request.jsonrpc !== '2.0') ||
    (id !== null && typeof id !== 'string' && typeof id !== 'number')
  ) {
    return {
      jsonrpc: '2.0',
      id: id === undefined ? null : id,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'ui-caliper', version: UI_CALIPER_VERSION },
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: [...MCP_TOOLS, MCP_DIFF_TOOL_SCHEMA] } };
    }

    if (method === 'tools/call') {
      const params = requireRecord(request.params ?? {}, 'params');
      const toolName = params.name;
      if (typeof toolName !== 'string' || !toolName) {
        throw new McpInvalidParamsError('params.name must be a non-empty string');
      }
      const args = requireRecord(params.arguments ?? {}, 'params.arguments');

      if (toolName === 'layout_probe_doctor') {
        const diag = await runDoctor();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(diag) }],
            isError: !diag.ok,
          },
        };
      }

      if (toolName === 'layout_probe_diff') {
        return await handleDiff(id, args);
      }

      const standards = withInvalidParams(() => {
        const { guidelines, layoutSpec } = args;
        if (guidelines !== undefined) validateGuidelineProfile(guidelines);
        const parsedSpec = layoutSpec !== undefined ? parseLayoutSpec(layoutSpec) : undefined;
        return { guidelines, layoutSpec: parsedSpec };
      });
      const pagination = withInvalidParams(() => ({
        maxFindings: parseBoundedNumber(args.maxFindings, 'maxFindings', 1, 10000, true),
        findingOffset: parseBoundedNumber(
          args.findingOffset,
          'findingOffset',
          0,
          Number.MAX_SAFE_INTEGER,
          true,
        ),
      }));

      if (toolName === 'layout_probe_scan') {
        return await executeMcpWebScanTool(id, args, standards, pagination);
      }

      if (toolName === 'layout_probe_mobile_scan') {
        return await executeMcpMobileScanTool(id, args, standards, pagination);
      }

      if (toolName === 'layout_probe_macos_scan') {
        return await executeMcpMacOSScanTool(id, args, standards, pagination);
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: err instanceof McpInvalidParamsError ? -32602 : -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

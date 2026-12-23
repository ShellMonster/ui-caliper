import type { Readable, Writable } from 'node:stream';
import { handleMcpJsonRpc } from './handlers.js';
import { MAX_MCP_QUEUE_BYTES, MAX_MCP_REQUEST_BYTES } from './protocol.js';

export async function startStdioMcpServer(
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Promise<void> {
  const line = Buffer.alloc(MAX_MCP_QUEUE_BYTES);
  let length = 0;
  let oversized = false;
  // Exactly one write can be pending. A successful write() return only reports
  // buffer capacity, so even the last line must also await its completion callback.
  let failure: Error | undefined;
  let rejectWrite: ((err: Error) => void) | undefined;
  const fail = (err: Error) => {
    failure ??= err;
    rejectWrite?.(failure);
    input.destroy();
  };
  const closed = () => fail(new Error('MCP output closed before completion'));
  const write = async (payload: string) => {
    if (failure) throw failure;
    if (output.destroyed || output.writableEnded) throw new Error('MCP output is closed');
    let drained = false;
    let completed = false;
    let onDrain: () => void;
    try {
      await new Promise<void>((resolve, reject) => {
        rejectWrite = reject;
        onDrain = () => {
          drained = true;
          if (completed) resolve();
        };
        output.once('drain', onDrain);
        const accepted = output.write(payload, (err) => {
          // Writable emits 'error' after this callback. Reject from that event so
          // the listener stays installed through asynchronous stream destruction.
          if (err) return;
          completed = true;
          if (drained) resolve();
        });
        if (accepted) onDrain();
      });
    } finally {
      rejectWrite = undefined;
      output.off('drain', onDrain!);
    }
  };
  const processLine = async (): Promise<void> => {
    if (failure) throw failure;
    let response: Record<string, unknown> | null;
    if (oversized) {
      response = {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: `Request exceeds the ${MAX_MCP_REQUEST_BYTES}-byte limit`,
        },
      };
    } else {
      const text = line.toString('utf8', 0, length).trim();
      if (!text) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
        response = await handleMcpJsonRpc(parsed);
      } catch {
        const error =
          parsed === undefined
            ? { code: -32700, message: 'Parse error' }
            : { code: -32603, message: 'Internal error' };
        response = { jsonrpc: '2.0', id: null, error };
      }
    }
    if (response) await write(`${JSON.stringify(response)}\n`);
  };

  output.on('error', fail);
  output.on('close', closed);
  try {
    if (output.destroyed || output.writableEnded) closed();
    // Keep stdin in paused (pull) mode. The stream's high water mark bounds read-ahead
    // while a scan is running or stdout is waiting for drain.
    input.pause();
    for await (const raw of input) {
      const chunk: Buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        const end = newline < 0 ? chunk.length : newline;
        if (length + end - start > MAX_MCP_QUEUE_BYTES) oversized = true;
        if (!oversized) length += chunk.copy(line, length, start, end);
        if (newline < 0) break;
        await processLine();
        length = 0;
        oversized = false;
        start = end + 1;
      }
    }
    if (oversized || length) await processLine();
    if (failure) throw failure;
  } catch (err) {
    throw failure ?? err;
  } finally {
    output.off('error', fail);
    output.off('close', closed);
  }
}

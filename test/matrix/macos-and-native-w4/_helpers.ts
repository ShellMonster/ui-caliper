import { buildMacOSSnapshot } from '../../../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import type {
  MacOSAdaptOptions,
  MacOSCaptureResponse,
  MacOSCaptureSnapshot,
} from '../../../src/adapters/macos/types.js';
import {
  buildMacOSCapturePayload,
  type BuildMacOSPayloadOptions,
  type MacOSNodeInput,
} from '../../kit/native-builders/index.js';
import { box } from '../../kit/primitives/rect.js';

export { box };
export type MacNodeInput = MacOSNodeInput;
export type MacPayloadOptions = BuildMacOSPayloadOptions;

export function makeMacOSPayload(opts: MacPayloadOptions): MacOSCaptureResponse {
  return buildMacOSCapturePayload({
    title: 'MacOS Wave4 Harness',
    appName: 'Wave4MacApp',
    bundleId: 'dev.uicaliper.wave4.macos',
    pid: 4201,
    windowId: 9101,
    ...opts,
  });
}

export function parseAndBuildMacOS(
  payload: MacOSCaptureResponse,
  adaptOptions?: MacOSAdaptOptions,
): MacOSCaptureSnapshot {
  const parsed = parseMacOSCaptureResponse(JSON.stringify(payload), {
    redactInputValues: adaptOptions?.redactInputValues ?? true,
  });
  return buildMacOSSnapshot(parsed, adaptOptions);
}

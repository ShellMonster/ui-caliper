import type { MacOSCaptureResponse } from '../../../src/adapters/macos/types.js';
import { emitAndroidUiAutomatorXml } from './emit-android.js';
import { emitIosAccessibilityJson, emitIosAccessibilityTree, type IosEmittedPayload } from './emit-ios.js';
import { emitMacOSCaptureJson, emitMacOSCaptureResponse } from './emit-macos.js';
import { emitWebHtml } from './emit-web.js';
import type { SceneSpec } from './types.js';

export * from './types.js';
export { emitWebHtml } from './emit-web.js';
export { emitIosAccessibilityTree, emitIosAccessibilityJson } from './emit-ios.js';
export type { IosEmittedFrame, IosEmittedNode, IosEmittedPayload } from './emit-ios.js';
export { emitAndroidUiAutomatorXml } from './emit-android.js';
export { emitMacOSCaptureResponse, emitMacOSCaptureJson } from './emit-macos.js';

export interface CompiledSceneBundle {
  readonly scene: SceneSpec;
  readonly webHtml: string;
  readonly iosTree: IosEmittedPayload;
  readonly iosJson: string;
  readonly androidXml: string;
  readonly macosCapture: MacOSCaptureResponse;
  readonly macosJson: string;
}

/** Deterministically compiles one `SceneSpec` into all four platform inputs at once. */
export function compileSceneAllPlatforms(
  scene: SceneSpec,
  options: { readonly androidDensity?: number } = {},
): CompiledSceneBundle {
  const webHtml = emitWebHtml(scene);
  const iosTree = emitIosAccessibilityTree(scene);
  const iosJson = JSON.stringify(iosTree, null, 2);
  const androidXml = emitAndroidUiAutomatorXml(scene, options.androidDensity);
  const macosCapture = emitMacOSCaptureResponse(scene);
  const macosJson = JSON.stringify(macosCapture, null, 2);
  return {
    scene,
    webHtml,
    iosTree,
    iosJson,
    androidXml,
    macosCapture,
    macosJson,
  };
}

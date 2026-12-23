export {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  MAX_MACOS_ATOMS,
  MAX_MACOS_CAPTURE_BYTES,
  MAX_MACOS_DISPLAYS,
  MAX_MACOS_TREE_DEPTH,
  MAX_MACOS_TREE_NODES,
  MAX_MACOS_WARNINGS,
  MacOSCaptureAdapterError,
  type MacOSAdaptOptions,
  type MacOSAdaptResult,
  type MacOSAdapterErrorCode,
  type MacOSAXNodeSnapshot,
  type MacOSAXRoleCategory,
  type MacOSCaptureError,
  type MacOSCaptureErrorCode,
  type MacOSCaptureRequest,
  type MacOSCaptureResponse,
  type MacOSCaptureSnapshot,
  type MacOSCaptureStats,
  type MacOSCaptureStatus,
  type MacOSCaptureWarning,
  type MacOSClippedEdgeOverflow,
  type MacOSClippedNodeEvidence,
  type MacOSCoordinateSpaceInfo,
  type MacOSDisplayMetadata,
  type MacOSHelperPermissionsResponse,
  type MacOSHelperVersionResponse,
  type MacOSOfflineLoadOptions,
  type MacOSParseProtocolOptions,
  type MacOSPermissionStatus,
  type MacOSPointPt,
  type MacOSPrivacyEvidence,
  type MacOSScreenshotInfo,
  type MacOSScreenshotStatus,
  type MacOSSizePt,
  type MacOSSizePx,
  type MacOSSnapshotEvidence,
  type MacOSTruncationEvidence,
  type MacOSTruncationReason,
  type MacOSWindowMetadata,
} from './types.js';

export { parseMacOSCaptureResponse } from './protocol/parse.js';

export { extractMacOSAtoms } from './mapper/atoms.js';
export {
  validateExplicitMacOSScreenshotPng,
  type ValidatedMacOSScreenshot,
} from './mapper/png.js';
export {
  adaptMacOSCaptureResponse,
  buildMacOSSnapshot,
  loadMacOSOfflineSnapshot,
} from './mapper/snapshot.js';

export {
  captureMacOSWindow,
  captureMacOSWindowSnapshot,
  checkMacOSCapturePermissions,
  getMacOSCaptureHelperVersion,
  type MacOSHelperClientOptions,
  type MacOSHelperExecFn,
  type MacOSLiveCaptureOptions,
} from './helper-client.js';

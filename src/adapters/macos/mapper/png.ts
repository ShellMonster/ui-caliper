import { round2 } from '../../../core/geometry.js';
import { decodePng, MAX_PNG_INPUT_BYTES, type PixelImage } from '../../../core/png-codec.js';
import {
  MacOSCaptureAdapterError,
  type MacOSCaptureResponse,
  type MacOSWindowMetadata,
} from '../types.js';

const PHYSICAL_PIXEL_ROUNDING_TOLERANCE_PX = 2;
const LOGICAL_SIZE_TOLERANCE_PT = 0.5;

export interface ValidatedMacOSScreenshot {
  readonly decoded: PixelImage;
  readonly scaleFactor: number;
  readonly screenSizePx: { readonly width: number; readonly height: number };
}

function assertPhysicalPixelsMatchScale(
  widthPx: number,
  heightPx: number,
  window: MacOSWindowMetadata,
  expectedScale: number,
  sourceLabel: string,
  scaleLabel: string,
): void {
  const expectedW = window.frameLocalPt.width * expectedScale;
  const expectedH = window.frameLocalPt.height * expectedScale;
  if (
    Math.abs(widthPx - expectedW) > PHYSICAL_PIXEL_ROUNDING_TOLERANCE_PX ||
    Math.abs(heightPx - expectedH) > PHYSICAL_PIXEL_ROUNDING_TOLERANCE_PX
  ) {
    throw new MacOSCaptureAdapterError(
      'screenshot_dimension_mismatch',
      `${sourceLabel} dimensions ${widthPx}x${heightPx}px do not match ${scaleLabel} (${expectedScale}x on ${window.frameLocalPt.width}x${window.frameLocalPt.height}pt -> expected ~${Math.round(expectedW)}x${Math.round(expectedH)}px)`,
      {
        details: {
          actualWidth: String(widthPx),
          actualHeight: String(heightPx),
          expectedWidth: String(Math.round(expectedW)),
          expectedHeight: String(Math.round(expectedH)),
          expectedScale: String(expectedScale),
        },
      },
    );
  }
}

export function validateScreenshotMetadataAgainstWindow(
  response: MacOSCaptureResponse,
  window: MacOSWindowMetadata,
): void {
  const windowScale = window.coordinateSpace.scaleFactor;
  const logicalSize = response.screenshot.logicalSizePt;
  if (logicalSize) {
    if (
      Math.abs(logicalSize.width - window.frameLocalPt.width) > LOGICAL_SIZE_TOLERANCE_PT ||
      Math.abs(logicalSize.height - window.frameLocalPt.height) > LOGICAL_SIZE_TOLERANCE_PT
    ) {
      throw new MacOSCaptureAdapterError(
        'screenshot_dimension_mismatch',
        `Screenshot logicalSizePt ${logicalSize.width}x${logicalSize.height}pt does not match window frameLocalPt ${window.frameLocalPt.width}x${window.frameLocalPt.height}pt`,
        {
          details: {
            screenshotWidthPt: String(logicalSize.width),
            screenshotHeightPt: String(logicalSize.height),
            windowWidthPt: String(window.frameLocalPt.width),
            windowHeightPt: String(window.frameLocalPt.height),
          },
        },
      );
    }
  }

  const declaredPx = response.screenshot.physicalSizePx;
  if (declaredPx) {
    assertPhysicalPixelsMatchScale(
      declaredPx.width,
      declaredPx.height,
      window,
      windowScale,
      'Screenshot metadata physicalSizePx',
      'window coordinateSpace.scaleFactor',
    );
  }

  const declaredScale = response.screenshot.scaleFactor;
  if (declaredScale !== null) {
    const scaledW = Math.round(window.frameLocalPt.width * declaredScale);
    const scaledH = Math.round(window.frameLocalPt.height * declaredScale);
    assertPhysicalPixelsMatchScale(
      scaledW,
      scaledH,
      window,
      windowScale,
      'Screenshot metadata scaleFactor',
      'window coordinateSpace.scaleFactor',
    );
  }
}

/**
 * Validates an explicitly caller-supplied PNG buffer against the macOS window's logical pt bounds,
 * `window.coordinateSpace.scaleFactor`, and any declared screenshot physical dimensions in the protocol payload.
 */
export function validateExplicitMacOSScreenshotPng(
  pngBuffer: Buffer,
  response: MacOSCaptureResponse,
): ValidatedMacOSScreenshot {
  if (!Buffer.isBuffer(pngBuffer) || pngBuffer.byteLength === 0) {
    throw new MacOSCaptureAdapterError(
      'invalid_screenshot_png',
      'Explicit screenshot PNG buffer must be a non-empty Buffer',
    );
  }
  if (pngBuffer.byteLength > MAX_PNG_INPUT_BYTES) {
    throw new MacOSCaptureAdapterError(
      'invalid_screenshot_png',
      `Explicit screenshot PNG size ${pngBuffer.byteLength} bytes exceeds limit ${MAX_PNG_INPUT_BYTES} bytes`,
    );
  }

  let decoded: PixelImage;
  try {
    decoded = decodePng(pngBuffer);
  } catch (err) {
    throw new MacOSCaptureAdapterError(
      'invalid_screenshot_png',
      `Failed to decode explicit screenshot PNG: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }

  const window = response.window;
  if (!window) {
    throw new MacOSCaptureAdapterError(
      'invalid_payload',
      'Cannot validate screenshot PNG without window metadata',
    );
  }

  validateScreenshotMetadataAgainstWindow(response, window);

  const declaredPx = response.screenshot.physicalSizePx;
  if (
    declaredPx &&
    (decoded.width !== declaredPx.width || decoded.height !== declaredPx.height)
  ) {
    throw new MacOSCaptureAdapterError(
      'screenshot_dimension_mismatch',
      `Explicit PNG dimensions ${decoded.width}x${decoded.height}px do not match capture metadata ${declaredPx.width}x${declaredPx.height}px`,
      {
        details: {
          actualWidth: String(decoded.width),
          actualHeight: String(decoded.height),
          expectedWidth: String(declaredPx.width),
          expectedHeight: String(declaredPx.height),
        },
      },
    );
  }

  const logicalW = window.frameLocalPt.width;
  const logicalH = window.frameLocalPt.height;
  const scaleX = decoded.width / logicalW;
  const scaleY = decoded.height / logicalH;

  if (
    !Number.isFinite(scaleX) ||
    !Number.isFinite(scaleY) ||
    scaleX <= 0 ||
    scaleX > 10 ||
    scaleY <= 0 ||
    scaleY > 10
  ) {
    throw new MacOSCaptureAdapterError(
      'screenshot_dimension_mismatch',
      `Derived PNG scale (${round2(scaleX)}x, ${round2(scaleY)}x) is outside valid range (0, 10]`,
    );
  }

  const windowScale = window.coordinateSpace.scaleFactor;
  assertPhysicalPixelsMatchScale(
    decoded.width,
    decoded.height,
    window,
    windowScale,
    'Explicit PNG',
    'window coordinateSpace.scaleFactor',
  );

  if (response.screenshot.scaleFactor !== null) {
    assertPhysicalPixelsMatchScale(
      decoded.width,
      decoded.height,
      window,
      response.screenshot.scaleFactor,
      'Explicit PNG',
      'screenshot.scaleFactor',
    );
  }

  return {
    decoded,
    scaleFactor: round2(scaleX),
    screenSizePx: { width: decoded.width, height: decoded.height },
  };
}

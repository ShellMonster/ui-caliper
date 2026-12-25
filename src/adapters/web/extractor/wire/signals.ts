import {
  MAX_CONTAINER_OVERFLOWS,
  MAX_DISTORTED_IMAGES,
  MAX_HEALTHY_IMAGES,
  MAX_OCCLUDED_CONTROLS,
  MAX_SEPARATOR_RECTS,
  MAX_TABLE_DRIFTS,
} from './limits.js';
import { array, boolean, box, count, finite, oneOf, record, side, string } from './record.js';

export const pageSignalsCheck = record(
  {},
  {
    horizontalOverflowPx: finite,
    horizontalOverflowSelector: string,
    horizontalOverflowLabel: string,
    horizontalOverflowRect: box,
    hasDockedSidebar: boolean,
    scopedToModal: boolean,
    watermarksIsolated: count,
    separatorRects: array(box, MAX_SEPARATOR_RECTS),
    tableColumnDrifts: array(
      record({
        tableSelector: string,
        tableLabel: string,
        columnIndex: count,
        headerLabel: string,
        headerRect: box,
        cellRect: box,
        leftDeltaPx: finite,
        rightDeltaPx: finite,
      }),
      MAX_TABLE_DRIFTS,
    ),
    distortedImages: array(
      record({
        selector: string,
        label: string,
        rect: box,
        naturalWidth: finite,
        naturalHeight: finite,
        renderedWidth: finite,
        renderedHeight: finite,
        broken: boolean,
        aspectRatioFactor: finite,
      }),
      MAX_DISTORTED_IMAGES,
    ),
    healthyImages: array(
      record({
        selector: string,
        label: string,
      }),
      MAX_HEALTHY_IMAGES,
    ),
    imagesTruncated: boolean,
    containerOverflows: array(
      record({
        kind: oneOf('text-protrusion', 'row-protrusion', 'silent-clip'),
        containerSelector: string,
        containerLabel: string,
        containerRect: box,
        offenderSelector: string,
        offenderLabel: string,
        offenderRect: box,
        direction: side,
        overflowPx: finite,
      }),
      MAX_CONTAINER_OVERFLOWS,
    ),
    occludedControls: array(
      record({
        occluderSelector: string,
        occluderLabel: string,
        occluderRect: box,
        occludedSelector: string,
        occludedLabel: string,
        occludedRect: box,
        overlapRect: box,
        overlapDepthPx: finite,
        reason: oneOf('sticky-header', 'fixed-overlay', 'stacking-context'),
      }),
      MAX_OCCLUDED_CONTROLS,
    ),
  },
);

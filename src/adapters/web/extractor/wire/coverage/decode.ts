import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { PaintRef, Witness } from '../../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../../core/types/scope.js';
import {
  MAX_ACTION_LINES,
  MAX_ACTION_WITNESSES,
  MAX_BREAK_LINES,
  MAX_BREAK_WITNESSES,
  MAX_BUTTON_CORNERS,
  MAX_COVER_LINES,
  MAX_COVER_RAYS,
  MAX_COVER_RAYS_PER_WITNESS,
  MAX_COVER_WITNESSES,
  MAX_COVERAGE_JSON_BYTES,
  MAX_FRAME_SKIPS,
  MAX_PIN_WITNESSES,
  MAX_PLOT_EXCLUDE_BOXES,
  MAX_PLOT_WITNESSES,
  MAX_RECALL_FACTS,
  MAX_SCOPE_DEPTH,
  MAX_SCOPES,
  MAX_TOKEN_RANGE_PROBES,
  MAX_WIRE_BREAK_LEN,
  MAX_WIRE_LABEL_LEN,
  MAX_WIRE_STRING_LEN,
  MAX_WITNESSES_TOTAL,
} from '../limits.js';
import {
  array,
  assertObjectByteBudget,
  assertWirePayloadByteBudget,
  boolean,
  boundedCount,
  boundedInt,
  box,
  finite,
  oneOf,
  readOwnDataProp,
  record,
  string,
  type Check,
} from '../record.js';

export {
  MAX_ACTION_WITNESSES,
  MAX_BREAK_WITNESSES,
  MAX_BUTTON_CORNERS,
  MAX_COVER_WITNESSES,
  MAX_COVERAGE_JSON_BYTES,
  MAX_FRAME_SKIPS,
  MAX_PIN_WITNESSES,
  MAX_PLOT_WITNESSES,
  MAX_RECALL_FACTS,
  MAX_SCOPE_DEPTH,
  MAX_SCOPES,
  MAX_WITNESSES_TOTAL,
};

export interface WireFourCornerRadii {
  readonly tl: number;
  readonly tr: number;
  readonly br: number;
  readonly bl: number;
}

export interface WireButtonCornerFact {
  readonly scope: string;
  readonly selector: string;
  readonly rect: BoxRect;
  readonly radii: WireFourCornerRadii;
  readonly hasDistinctSurface: boolean;
  readonly hasFourVisibleBorders: boolean;
  readonly inTabOrRadioGroup: boolean;
  readonly isPaginationItem: boolean;
  readonly parentSelector: string;
}

export interface WireEnhancedRecallFact {
  readonly id: string;
  readonly kind:
    | 'li-card'
    | 'full-card-link'
    | 'custom-element-host'
    | 'tall-cta-link'
    | 'multiline-textarea'
    | 'heading-h4-or-aria'
    | 'aria-table';
  readonly selector: string;
  readonly rect: BoxRect;
  readonly headingLevel?: number;
  readonly multiline?: boolean;
  readonly role?: string;
}

export interface WireModalScope {
  readonly scopedToModal: boolean;
  readonly modalKind: 'centered-dialog' | 'side-drawer' | 'edge-sheet' | 'none';
  readonly selector?: string;
  readonly rect?: BoxRect;
  readonly hasBackdrop: boolean;
}

export interface WireFrameSkip {
  readonly selector: string;
  readonly reason: 'cross-origin' | 'rotated-or-perspective' | 'depth-limit' | 'frame-limit' | 'hidden';
}

export interface WireCoverageBudgets {
  readonly coverCandidates: number;
  readonly coverRays: number;
  readonly tokenRangeProbes: number;
  readonly truncated: boolean;
  readonly truncatedChannels: readonly string[];
}

export interface DecodedCoveragePayload {
  readonly frameId: string;
  readonly scopes: readonly ObservationScope[];
  readonly witnesses: readonly Witness[];
  readonly buttonCorners: readonly WireButtonCornerFact[];
  readonly recallFacts: readonly WireEnhancedRecallFact[];
  readonly modalScope: WireModalScope;
  readonly frameSkips: readonly WireFrameSkip[];
  readonly budgets: WireCoverageBudgets;
}

const boundedString: Check = (value, path) => {
  if (!string(value, path)) return false;
  if ((value as string).length > MAX_WIRE_STRING_LEN) {
    throw new RangeError(`${path} exceeds max string length ${MAX_WIRE_STRING_LEN}`);
  }
  return true;
};

const nonEmptyString: Check = (value, path) =>
  boundedString(value, path) && (value as string).length > 0;

const nonNegativeFinite: Check = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const boundedLabelString: Check = (value, path) => {
  if (!string(value, path)) return false;
  if ((value as string).length > MAX_WIRE_LABEL_LEN) {
    throw new RangeError(`${path} exceeds max label length ${MAX_WIRE_LABEL_LEN}`);
  }
  return true;
};

const paintRefCheck = record(
  {
    id: nonEmptyString,
    scope: nonEmptyString,
    container: boundedString,
    selector: nonEmptyString,
    rect: box,
  },
  {
    atomId: nonEmptyString,
    label: boundedLabelString,
    labelTruncated: boolean,
  },
);

const scopeTriggerCheck = record({
  scope: nonEmptyString,
  id: nonEmptyString,
});

const scopeCheck = record(
  {
    id: nonEmptyString,
    kind: oneOf('document', 'shadow', 'frame', 'layer', 'portal', 'native-window'),
    compareGroup: nonEmptyString,
    transform: array(finite, 6, true),
    clip: box,
  },
  {
    parent: nonEmptyString,
    trigger: scopeTriggerCheck,
  },
);

const coverWitnessCheck = record({
  kind: oneOf('cover'),
  frameId: nonEmptyString,
  subject: paintRefCheck,
  front: paintRefCheck,
  lines: array(box, MAX_COVER_LINES),
  overlap: box,
  rays: boundedCount(MAX_COVER_RAYS_PER_WITNESS),
  sameFront: boundedCount(MAX_COVER_RAYS_PER_WITNESS),
  opaque: oneOf('solid', 'decoded-alpha'),
});

const rgbByteTupleCheck = array(boundedInt(0, 255), 3, true);

const actionWitnessCheck = record(
  {
    kind: oneOf('action'),
    frameId: nonEmptyString,
    subject: paintRefCheck,
    lines: array(box, MAX_ACTION_LINES),
    size: nonNegativeFinite,
    weight: boundedCount(1000),
    wall: boolean,
    enabled: boolean,
  },
  {
    colorRgb: rgbByteTupleCheck,
    cssBgRgb: rgbByteTupleCheck,
  },
);

const plotWitnessCheck = record({
  kind: oneOf('plot'),
  frameId: nonEmptyString,
  subject: paintRefCheck,
  plot: box,
  ticks: boundedCount(512),
  legend: boolean,
  axis: oneOf('dom', 'svg', 'raster-confirmed', 'explicit'),
  empty: oneOf('yes', 'no', 'unknown'),
  exclude: array(box, MAX_PLOT_EXCLUDE_BOXES),
});

const breakWitnessCheck = record({
  kind: oneOf('break'),
  frameId: nonEmptyString,
  subject: paintRefCheck,
  token: oneOf('date', 'number', 'currency', 'semver', 'unit-quantity'),
  length: boundedCount(MAX_WIRE_BREAK_LEN),
  offset: boundedCount(MAX_WIRE_BREAK_LEN),
  lines: array(box, MAX_BREAK_LINES),
});

const pinWitnessCheck = record({
  kind: oneOf('pin'),
  frameId: nonEmptyString,
  subject: paintRefCheck,
  pin: paintRefCheck,
  side: oneOf('left', 'right'),
  run: box,
  cut: box,
  scroll: finite,
  extent: nonNegativeFinite,
});

const witnessCheck: Check = (value, path) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    return false;
  }
  const desc = Object.getOwnPropertyDescriptor(value, 'kind');
  if (!desc || typeof desc.get === 'function' || typeof desc.set === 'function') {
    throw new TypeError(`Invalid accessor or missing kind at ${path}`);
  }
  // Strictly check primitive string BEFORE touching value so malicious `{ toString() {} }` is never invoked!
  if (typeof desc.value !== 'string') {
    throw new TypeError(`Invalid witness kind type at ${path}: ${typeof desc.value}`);
  }
  switch (desc.value) {
    case 'cover':
      return coverWitnessCheck(value, path);
    case 'action':
      return actionWitnessCheck(value, path);
    case 'plot':
      return plotWitnessCheck(value, path);
    case 'break':
      return breakWitnessCheck(value, path);
    case 'pin':
      return pinWitnessCheck(value, path);
    default:
      throw new TypeError(`Unknown witness kind at ${path}`);
  }
};

const radiiCheck = record({
  tl: nonNegativeFinite,
  tr: nonNegativeFinite,
  br: nonNegativeFinite,
  bl: nonNegativeFinite,
});

const buttonCornerCheck = record({
  scope: nonEmptyString,
  selector: nonEmptyString,
  rect: box,
  radii: radiiCheck,
  hasDistinctSurface: boolean,
  hasFourVisibleBorders: boolean,
  inTabOrRadioGroup: boolean,
  isPaginationItem: boolean,
  parentSelector: boundedString,
});

const recallFactCheck = record(
  {
    id: nonEmptyString,
    kind: oneOf(
      'li-card',
      'full-card-link',
      'custom-element-host',
      'tall-cta-link',
      'multiline-textarea',
      'heading-h4-or-aria',
      'aria-table',
    ),
    selector: nonEmptyString,
    rect: box,
  },
  {
    headingLevel: boundedInt(1, 6),
    multiline: boolean,
    role: boundedString,
  },
);

const modalScopeCheck = record(
  {
    scopedToModal: boolean,
    modalKind: oneOf('centered-dialog', 'side-drawer', 'edge-sheet', 'none'),
    hasBackdrop: boolean,
  },
  {
    selector: nonEmptyString,
    rect: box,
  },
);

const frameSkipCheck = record({
  selector: nonEmptyString,
  reason: oneOf('cross-origin', 'rotated-or-perspective', 'depth-limit', 'frame-limit', 'hidden'),
});

const budgetsCheck = record({
  coverCandidates: boundedCount(MAX_COVER_WITNESSES),
  coverRays: boundedCount(MAX_COVER_RAYS),
  tokenRangeProbes: boundedCount(MAX_TOKEN_RANGE_PROBES),
  truncated: boolean,
  truncatedChannels: array(
    oneOf('dom-walk', 'paint', 'action', 'chart', 'token', 'sticky', 'recall', 'frames', 'facts'),
    16,
  ),
});

const payloadCheck = record({
  frameId: nonEmptyString,
  scopes: array(scopeCheck, MAX_SCOPES),
  witnesses: array(witnessCheck, MAX_WITNESSES_TOTAL),
  buttonCorners: array(buttonCornerCheck, MAX_BUTTON_CORNERS),
  recallFacts: array(recallFactCheck, MAX_RECALL_FACTS),
  modalScope: modalScopeCheck,
  frameSkips: array(frameSkipCheck, MAX_FRAME_SKIPS),
  budgets: budgetsCheck,
});

function validateScopesAndReferences(payload: DecodedCoveragePayload): void {
  const scopeById = new Map<string, ObservationScope>();
  for (const s of payload.scopes) {
    if (scopeById.has(s.id)) {
      throw new TypeError(`Duplicate scope id: ${s.id}`);
    }
    scopeById.set(s.id, s);
  }
  if (scopeById.size === 0) {
    throw new TypeError('Coverage payload must contain at least one scope');
  }

  const knownIdsInScope = new Map<string, Set<string>>();
  for (const s of payload.scopes) {
    knownIdsInScope.set(s.id, new Set<string>());
  }

  for (const s of payload.scopes) {
    const visited = new Set<string>([s.id]);
    let cur = readOwnDataProp<string>(s, 'parent');
    let depth = 0;
    while (cur !== undefined) {
      depth++;
      if (depth > MAX_SCOPE_DEPTH) {
        throw new RangeError(`Scope parent chain exceeds max depth ${MAX_SCOPE_DEPTH}`);
      }
      if (visited.has(cur)) {
        throw new TypeError(`Cyclic scope parent chain at ${cur}`);
      }
      const parentScope = scopeById.get(cur);
      if (!parentScope) {
        throw new TypeError(`Unknown scope parent reference: ${cur}`);
      }
      visited.add(cur);
      cur = readOwnDataProp<string>(parentScope, 'parent');
    }
  }

  const counts = { cover: 0, action: 0, plot: 0, break: 0, pin: 0 };
  let totalCoverRays = 0;
  const seenSubjectIds = new Set<string>();

  const checkPaintRef = (ref: PaintRef, label: string, registerTriggerSubject = false): void => {
    if (!scopeById.has(ref.scope)) {
      throw new TypeError(`${label} references unknown scope "${ref.scope}"`);
    }
    // Only register verified witness subject IDs (NEVER untrusted self-supplied `ref.atomId`!).
    if (registerTriggerSubject) {
      knownIdsInScope.get(ref.scope)?.add(ref.id);
    }
  };

  for (let i = 0; i < payload.witnesses.length; i++) {
    const w = payload.witnesses[i];
    if (w.frameId !== payload.frameId) {
      throw new TypeError(
        `witnesses[${i}].frameId "${w.frameId}" mismatches payload frameId "${payload.frameId}"`,
      );
    }
    if (seenSubjectIds.has(w.subject.id)) {
      throw new TypeError(`Duplicate witness subject id "${w.subject.id}"`);
    }
    seenSubjectIds.add(w.subject.id);
    checkPaintRef(w.subject, `witnesses[${i}].subject`, w.kind === 'action');

    counts[w.kind]++;
    if (w.kind === 'cover') {
      if (counts.cover > MAX_COVER_WITNESSES) {
        throw new RangeError(`cover witness count exceeds limit ${MAX_COVER_WITNESSES}`);
      }
      checkPaintRef(w.front, `witnesses[${i}].front`);
      if (w.front.scope !== w.subject.scope) {
        throw new TypeError(
          `witnesses[${i}].front scope "${w.front.scope}" mismatches subject scope "${w.subject.scope}"`,
        );
      }
      if (w.sameFront > w.rays) {
        throw new RangeError(
          `witnesses[${i}].sameFront (${w.sameFront}) cannot exceed rays (${w.rays})`,
        );
      }
      totalCoverRays += w.rays;
    } else if (w.kind === 'action') {
      if (counts.action > MAX_ACTION_WITNESSES) {
        throw new RangeError(`action witness count exceeds limit ${MAX_ACTION_WITNESSES}`);
      }
    } else if (w.kind === 'plot') {
      if (counts.plot > MAX_PLOT_WITNESSES) {
        throw new RangeError(`plot witness count exceeds limit ${MAX_PLOT_WITNESSES}`);
      }
    } else if (w.kind === 'break') {
      if (counts.break > MAX_BREAK_WITNESSES) {
        throw new RangeError(`break witness count exceeds limit ${MAX_BREAK_WITNESSES}`);
      }
      if (w.length === 0 || w.offset <= 0 || w.offset >= w.length) {
        throw new RangeError(
          `witnesses[${i}] invalid break offset ${w.offset} for length ${w.length}`,
        );
      }
    } else if (w.kind === 'pin') {
      if (counts.pin > MAX_PIN_WITNESSES) {
        throw new RangeError(`pin witness count exceeds limit ${MAX_PIN_WITNESSES}`);
      }
      checkPaintRef(w.pin, `witnesses[${i}].pin`);
      if (w.pin.scope !== w.subject.scope) {
        throw new TypeError(
          `witnesses[${i}].pin scope "${w.pin.scope}" mismatches subject scope "${w.subject.scope}"`,
        );
      }
    }
  }

  // Budget accounting integrity: reported hits/witnesses cannot exceed declared budgets!
  if (counts.cover > payload.budgets.coverCandidates) {
    throw new RangeError(
      `cover witness count (${counts.cover}) exceeds budgets.coverCandidates (${payload.budgets.coverCandidates})`,
    );
  }
  if (totalCoverRays > payload.budgets.coverRays) {
    throw new RangeError(
      `sum of cover witness rays (${totalCoverRays}) exceeds budgets.coverRays (${payload.budgets.coverRays})`,
    );
  }

  // Validate scope.trigger references: trigger.scope must exist AND trigger.id must exist in that scope!
  for (const s of payload.scopes) {
    const trigger = readOwnDataProp<ObservationScope['trigger']>(s, 'trigger');
    if (!trigger) continue;
    if (!scopeById.has(trigger.scope)) {
      throw new TypeError(`scope "${s.id}" trigger references unknown scope "${trigger.scope}"`);
    }
    const idsInTriggerScope = knownIdsInScope.get(trigger.scope);
    if (!idsInTriggerScope || !idsInTriggerScope.has(trigger.id)) {
      throw new TypeError(
        `scope "${s.id}" trigger references non-existent id "${trigger.id}" in scope "${trigger.scope}"`,
      );
    }
  }

  // Validate required buttonCorner scope references.
  for (let i = 0; i < payload.buttonCorners.length; i++) {
    const bcScope = payload.buttonCorners[i].scope;
    if (!scopeById.has(bcScope)) {
      throw new TypeError(`buttonCorners[${i}].scope references unknown scope "${bcScope}"`);
    }
  }

  // Ensure recall fact IDs are unique.
  const seenRecallIds = new Set<string>();
  for (const rf of payload.recallFacts) {
    if (seenRecallIds.has(rf.id)) {
      throw new TypeError(`Duplicate recall fact id "${rf.id}"`);
    }
    seenRecallIds.add(rf.id);
  }
}

/**
 * Strictly decodes and validates a coverage payload from JSON string or plain object.
 */
export function decodeCoverage(input: unknown): DecodedCoveragePayload {
  const raw =
    typeof input === 'string'
      ? assertWirePayloadByteBudget(input, MAX_COVERAGE_JSON_BYTES, 'Coverage wire payload')
      : input;
  if (!payloadCheck(raw, 'coverage')) {
    throw new TypeError('Invalid coverage wire payload');
  }
  if (typeof input !== 'string') {
    assertObjectByteBudget(raw, MAX_COVERAGE_JSON_BYTES, 'Coverage wire payload');
  }
  const decoded = raw as DecodedCoveragePayload;
  validateScopesAndReferences(decoded);
  return decoded;
}

import { createSeededRng } from './prng.js';
import type {
  EvaluationPlatform,
  GroundTruthElement,
  GroundTruthScene,
  InvariantKind,
  ScenarioPairSpec,
} from './types.js';

const ALL_PLATFORMS: readonly EvaluationPlatform[] = ['web', 'android', 'ios', 'macos'];
const MOBILE_PLATFORMS: readonly EvaluationPlatform[] = ['android', 'ios'];
const ALL_INVARIANTS: readonly InvariantKind[] = [
  'base',
  'translation',
  'enumeration-order',
  'density-scale',
  'mirror-x',
];

function defaultViewport(platform: EvaluationPlatform): {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  readonly buttonHeight: number;
} {
  if (platform === 'android') {
    return { width: 412, height: 915, scaleFactor: 3, buttonHeight: 48 };
  }
  if (platform === 'ios') {
    return { width: 393, height: 852, scaleFactor: 3, buttonHeight: 44 };
  }
  if (platform === 'macos') {
    return { width: 1280, height: 800, scaleFactor: 2, buttonHeight: 40 };
  }
  return { width: 1280, height: 800, scaleFactor: 1, buttonHeight: 40 };
}

function makeCardViewportLayout(
  platform: EvaluationPlatform,
  cardWidth: number,
  cardHeight: number,
  topY: number,
): {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scaleFactor: number;
  readonly buttonHeight: number;
  readonly cardX: number;
  readonly cardY: number;
} {
  const vp = defaultViewport(platform);
  const clampedCardWidth = Math.min(cardWidth, vp.width - 48);
  const cardX = Math.round((vp.width - clampedCardWidth) / 2);
  return {
    viewport: { width: vp.width, height: vp.height },
    scaleFactor: vp.scaleFactor,
    buttonHeight: vp.buttonHeight,
    cardX,
    cardY: topY,
  };
}

/**
 * Built-in independent ground-truth scenario catalog.
 * Every scenario constructs a clean scene and mutates exactly ONE variable for its paired fault scene.
 * Ground truth is derived purely from scene parameters, never from engine outputs.
 */
export const SCENARIO_CATALOG: readonly ScenarioPairSpec[] = [
  // 1. Geometry: X-rail left drift on variable-width stacked buttons
  // Note: `mirror-x` is intentionally excluded because rails.ts skips right-edge drift checks
  // on variable-width controls (`|w1 - w2| > xCaptureRadiusPx`), which is LTR variable-width policy.
  {
    scenarioId: 'geom-x-rail-left-drift',
    category: 'geometry',
    targetRule: 'x-rail-left-drift',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ['base', 'translation', 'enumeration-order', 'density-scale'],
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:geom-x-rail-left-drift`);
      const pad = rng.int(20, 24);
      const gap = rng.int(14, 18);
      const drift = rng.int(4, 6);
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const cardW = platform === 'web' || platform === 'macos' ? 440 : 340;
      const cardH = pad * 2 + bh * 3 + gap * 2;
      const layout = makeCardViewportLayout(platform, cardW, cardH, rng.int(90, 120));

      // Distinct widths ensure ONLY the left edge forms a shared rail (single-variable fault).
      const widths = [120, 160, 200];
      const baseLeft = layout.cardX + pad;

      const makeElements = (faulted: boolean): GroundTruthElement[] => [
        {
          id: 'card_main',
          role: 'card',
          label: 'Actions Card',
          rect: { x: layout.cardX, y: layout.cardY, width: cardW, height: cardH },
          expectCaptured: true,
          style: { borderRadiusPx: 12, hasDistinctSurface: true },
        },
        {
          id: 'btn_top',
          role: 'button',
          label: 'Primary',
          parentId: 'card_main',
          rect: { x: baseLeft, y: layout.cardY + pad, width: widths[0]!, height: bh },
          expectCaptured: true,
        },
        {
          id: 'btn_mid',
          role: 'button',
          label: 'Secondary',
          parentId: 'card_main',
          rect: {
            x: baseLeft + (faulted ? drift : 0),
            y: layout.cardY + pad + bh + gap,
            width: widths[1]!,
            height: bh,
          },
          expectCaptured: true,
        },
        {
          id: 'btn_bot',
          role: 'button',
          label: 'Tertiary',
          parentId: 'card_main',
          rect: {
            x: baseLeft,
            y: layout.cardY + pad + (bh + gap) * 2,
            width: widths[2]!,
            height: bh,
          },
          expectCaptured: true,
        },
      ];

      const baseScene = {
        scenarioId: 'geom-x-rail-left-drift',
        category: 'geometry' as const,
        targetRule: 'x-rail-left-drift' as const,
        invariant: 'base' as const,
        seed,
        viewport: layout.viewport,
        scaleFactor: layout.scaleFactor,
        applicableInvariants: [
          'base',
          'translation',
          'enumeration-order',
          'density-scale',
        ] as readonly InvariantKind[],
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_geom-x-rail-left-drift_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_geom-x-rail-left-drift_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_x_left_drift',
              rule: 'x-rail-left-drift',
              category: 'geometry',
              subjectId: 'btn_mid',
              allowedAnchorIds: ['btn_top', 'btn_bot'],
              direction: 'left',
              expectedDeltaPx: drift,
              requiredCapturedIds: ['btn_top', 'btn_mid', 'btn_bot'],
              description: `Middle button shifted +${drift} units off shared left rail`,
            },
          ],
        },
      };
    },
  },

  // 2. Geometry: Y-rail row misalignment (2-button row so a single adjacent pair fires)
  {
    scenarioId: 'geom-y-rail-row-misalign',
    category: 'geometry',
    targetRule: 'y-rail-row-misalign',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:geom-y-rail-row-misalign`);
      const gap = rng.int(18, 24);
      const drift = rng.int(4, 6);
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const bw = platform === 'web' || platform === 'macos' ? 140 : 120;
      const rowW = bw * 2 + gap;
      const startX = Math.round((vp.width - rowW) / 2);
      const baseY = rng.int(120, 160);

      const makeElements = (faulted: boolean): GroundTruthElement[] => [
        {
          id: 'btn_left',
          role: 'button',
          label: 'Back',
          rect: { x: startX, y: baseY, width: bw, height: bh },
          expectCaptured: true,
        },
        {
          id: 'btn_right',
          role: 'button',
          label: 'Next',
          rect: {
            x: startX + bw + gap,
            y: baseY + (faulted ? drift : 0),
            width: bw,
            height: bh,
          },
          expectCaptured: true,
        },
      ];

      const baseScene = {
        scenarioId: 'geom-y-rail-row-misalign',
        category: 'geometry' as const,
        targetRule: 'y-rail-row-misalign' as const,
        invariant: 'base' as const,
        seed,
        viewport: { width: vp.width, height: vp.height },
        scaleFactor: vp.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_geom-y-rail-row-misalign_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_geom-y-rail-row-misalign_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_y_row_misalign',
              rule: 'y-rail-row-misalign',
              category: 'geometry',
              subjectId: 'btn_right',
              anchorId: 'btn_left',
              symmetricPair: true,
              direction: 'vertical',
              expectedDeltaPx: drift,
              requiredCapturedIds: ['btn_left', 'btn_right'],
              description: `Right button shifted +${drift} units vertically off row baseline`,
            },
          ],
        },
      };
    },
  },

  // 3. Geometry: Row height inconsistency (2-button row, symmetric expansion keeps midY aligned)
  {
    scenarioId: 'geom-row-height-inconsistent',
    category: 'geometry',
    targetRule: 'row-height-inconsistent',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:geom-row-height-inconsistent`);
      const padX = 20;
      const padY = 24;
      const gap = 20;
      // Even delta so symmetric vertical expansion preserves exact midY.
      const deltaH = rng.pick([4, 6]);
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const bw = platform === 'web' || platform === 'macos' ? 140 : 120;
      const cardW = padX * 2 + bw * 2 + gap;
      const cardH = padY * 2 + bh;
      const layout = makeCardViewportLayout(platform, cardW, cardH, rng.int(100, 140));
      const baseY = layout.cardY + padY;

      const makeElements = (faulted: boolean): GroundTruthElement[] => [
        {
          id: 'card_heights',
          role: 'card',
          label: 'Height Row Card',
          rect: { x: layout.cardX, y: layout.cardY, width: cardW, height: cardH },
          expectCaptured: true,
          style: { borderRadiusPx: 12, hasDistinctSurface: true },
        },
        {
          id: 'btn_h1',
          role: 'button',
          label: 'Alpha',
          parentId: 'card_heights',
          rect: { x: layout.cardX + padX, y: baseY, width: bw, height: bh },
          expectCaptured: true,
        },
        {
          id: 'btn_h2',
          role: 'button',
          label: 'Beta',
          parentId: 'card_heights',
          rect: {
            x: layout.cardX + padX + bw + gap,
            y: baseY - (faulted ? deltaH / 2 : 0),
            width: bw,
            height: bh + (faulted ? deltaH : 0),
          },
          expectCaptured: true,
        },
      ];

      const baseScene = {
        scenarioId: 'geom-row-height-inconsistent',
        category: 'geometry' as const,
        targetRule: 'row-height-inconsistent' as const,
        invariant: 'base' as const,
        seed,
        viewport: layout.viewport,
        scaleFactor: layout.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_geom-row-height-inconsistent_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_geom-row-height-inconsistent_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_row_height',
              rule: 'row-height-inconsistent',
              category: 'geometry',
              subjectId: 'btn_h2',
              anchorId: 'btn_h1',
              symmetricPair: true,
              direction: 'size',
              expectedDeltaPx: deltaH,
              requiredCapturedIds: ['btn_h1', 'btn_h2'],
              description: `Right button height increased by +${deltaH} units with shared midY`,
            },
          ],
        },
      };
    },
  },

  // 4. Spacing: Sibling gap inconsistency (vertical stack of 4 uniform controls -> 3 gaps [g, g, g + d])
  {
    scenarioId: 'spacing-sibling-gap-inconsistent',
    category: 'spacing',
    targetRule: 'sibling-gap-inconsistent',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:spacing-sibling-gap-inconsistent`);
      const pad = 20;
      const baseGap = rng.int(12, 16);
      const extraGap = rng.int(8, 12);
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const cardW = platform === 'web' || platform === 'macos' ? 400 : 340;
      const itemW = cardW - pad * 2;
      const cleanCardH = pad * 2 + bh * 4 + baseGap * 3;
      const faultCardH = cleanCardH + extraGap;
      const layout = makeCardViewportLayout(platform, cardW, faultCardH, rng.int(80, 110));

      const makeElements = (faulted: boolean): GroundTruthElement[] => {
        const cardH = faulted ? faultCardH : cleanCardH;
        const y1 = layout.cardY + pad;
        const y2 = y1 + bh + baseGap;
        const y3 = y2 + bh + baseGap;
        const y4 = y3 + bh + baseGap + (faulted ? extraGap : 0);
        return [
          {
            id: 'card_stack',
            role: 'card',
            label: 'Stack Card',
            rect: { x: layout.cardX, y: layout.cardY, width: cardW, height: cardH },
            expectCaptured: true,
            style: { borderRadiusPx: 12, hasDistinctSurface: true },
          },
          {
            id: 'btn_s1',
            role: 'button',
            label: 'Option One',
            parentId: 'card_stack',
            rect: { x: layout.cardX + pad, y: y1, width: itemW, height: bh },
            expectCaptured: true,
          },
          {
            id: 'btn_s2',
            role: 'button',
            label: 'Option Two',
            parentId: 'card_stack',
            rect: { x: layout.cardX + pad, y: y2, width: itemW, height: bh },
            expectCaptured: true,
          },
          {
            id: 'btn_s3',
            role: 'button',
            label: 'Option Three',
            parentId: 'card_stack',
            rect: { x: layout.cardX + pad, y: y3, width: itemW, height: bh },
            expectCaptured: true,
          },
          {
            id: 'btn_s4',
            role: 'button',
            label: 'Option Four',
            parentId: 'card_stack',
            rect: { x: layout.cardX + pad, y: y4, width: itemW, height: bh },
            expectCaptured: true,
          },
        ];
      };

      const baseScene = {
        scenarioId: 'spacing-sibling-gap-inconsistent',
        category: 'spacing' as const,
        targetRule: 'sibling-gap-inconsistent' as const,
        invariant: 'base' as const,
        seed,
        viewport: layout.viewport,
        scaleFactor: layout.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_spacing-sibling-gap-inconsistent_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_spacing-sibling-gap-inconsistent_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_sibling_gap',
              rule: 'sibling-gap-inconsistent',
              category: 'spacing',
              subjectId: 'btn_s4',
              anchorId: 'btn_s3',
              symmetricPair: true,
              direction: 'vertical',
              expectedDeltaPx: extraGap,
              requiredCapturedIds: ['btn_s1', 'btn_s2', 'btn_s3', 'btn_s4'],
              description: `Third vertical sibling gap increased by +${extraGap} units above median gap ${baseGap}`,
            },
          ],
        },
      };
    },
  },

  // 5. Spacing: Card horizontal padding asymmetry
  {
    scenarioId: 'spacing-card-padding-asymmetry',
    category: 'spacing',
    targetRule: 'card-padding-asymmetry',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:spacing-card-padding-asymmetry`);
      const padX = rng.int(20, 24);
      const padY = 20;
      const shiftX = rng.int(6, 8);
      const expectedAsymmetry = shiftX * 2;
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const cardW = platform === 'web' || platform === 'macos' ? 400 : 340;
      const childW = cardW - padX * 2;
      const gap = 16;
      const cardH = padY * 2 + bh * 2 + gap;
      const layout = makeCardViewportLayout(platform, cardW, cardH, rng.int(100, 140));

      const makeElements = (faulted: boolean): GroundTruthElement[] => [
        {
          id: 'card_pad',
          role: 'card',
          label: 'Form Card',
          rect: { x: layout.cardX, y: layout.cardY, width: cardW, height: cardH },
          expectCaptured: true,
          style: { borderRadiusPx: 12, hasDistinctSurface: true },
        },
        {
          id: 'field_email',
          role: 'field',
          label: 'Email',
          parentId: 'card_pad',
          rect: {
            x: layout.cardX + padX + (faulted ? shiftX : 0),
            y: layout.cardY + padY,
            width: childW,
            height: bh,
          },
          expectCaptured: true,
        },
        {
          id: 'btn_submit',
          role: 'button',
          label: 'Submit',
          parentId: 'card_pad',
          rect: {
            x: layout.cardX + padX + (faulted ? shiftX : 0),
            y: layout.cardY + padY + bh + gap,
            width: childW,
            height: bh,
          },
          expectCaptured: true,
        },
      ];

      const baseScene = {
        scenarioId: 'spacing-card-padding-asymmetry',
        category: 'spacing' as const,
        targetRule: 'card-padding-asymmetry' as const,
        invariant: 'base' as const,
        seed,
        viewport: layout.viewport,
        scaleFactor: layout.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_spacing-card-padding-asymmetry_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_spacing-card-padding-asymmetry_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_card_pad_asym',
              rule: 'card-padding-asymmetry',
              category: 'spacing',
              subjectId: 'card_pad',
              anchorId: 'card_pad',
              direction: 'horizontal',
              expectedDeltaPx: expectedAsymmetry,
              requiredCapturedIds: ['card_pad', 'field_email', 'btn_submit'],
              description: `Card inner content shifted by ${shiftX}, creating ${expectedAsymmetry} horizontal padding asymmetry`,
            },
          ],
        },
      };
    },
  },

  // 6. Spacing: Block gap collapsed between two distinct cards
  {
    scenarioId: 'spacing-block-gap-collapsed',
    category: 'spacing',
    targetRule: 'block-gap-collapsed',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:spacing-block-gap-collapsed`);
      const pad = 20;
      const cleanBlockGap = rng.int(16, 22);
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const cardW = platform === 'web' || platform === 'macos' ? 420 : 340;
      const innerGap = 14;
      const childW = (cardW - pad * 2 - innerGap) / 2;
      const cardH = pad * 2 + bh;
      const layout = makeCardViewportLayout(platform, cardW, cardH * 2 + cleanBlockGap, rng.int(90, 120));

      const makeElements = (faulted: boolean): GroundTruthElement[] => {
        const card2Y = layout.cardY + cardH + (faulted ? 0 : cleanBlockGap);
        return [
          {
            id: 'card_upper',
            role: 'card',
            label: 'Upper Card',
            rect: { x: layout.cardX, y: layout.cardY, width: cardW, height: cardH },
            expectCaptured: true,
            style: { borderRadiusPx: 12, hasDistinctSurface: true },
          },
          {
            id: 'btn_u1',
            role: 'button',
            label: 'Upper A',
            parentId: 'card_upper',
            rect: { x: layout.cardX + pad, y: layout.cardY + pad, width: childW, height: bh },
            expectCaptured: true,
          },
          {
            id: 'btn_u2',
            role: 'button',
            label: 'Upper B',
            parentId: 'card_upper',
            rect: { x: layout.cardX + pad + childW + innerGap, y: layout.cardY + pad, width: childW, height: bh },
            expectCaptured: true,
          },
          {
            id: 'card_lower',
            role: 'card',
            label: 'Lower Card',
            rect: { x: layout.cardX, y: card2Y, width: cardW, height: cardH },
            expectCaptured: true,
            style: { borderRadiusPx: 12, hasDistinctSurface: true },
          },
          {
            id: 'btn_l1',
            role: 'button',
            label: 'Lower A',
            parentId: 'card_lower',
            rect: { x: layout.cardX + pad, y: card2Y + pad, width: childW, height: bh },
            expectCaptured: true,
          },
          {
            id: 'btn_l2',
            role: 'button',
            label: 'Lower B',
            parentId: 'card_lower',
            rect: { x: layout.cardX + pad + childW + innerGap, y: card2Y + pad, width: childW, height: bh },
            expectCaptured: true,
          },
        ];
      };

      const baseScene = {
        scenarioId: 'spacing-block-gap-collapsed',
        category: 'spacing' as const,
        targetRule: 'block-gap-collapsed' as const,
        invariant: 'base' as const,
        seed,
        viewport: layout.viewport,
        scaleFactor: layout.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_spacing-block-gap-collapsed_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_spacing-block-gap-collapsed_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_block_gap_collapsed',
              rule: 'block-gap-collapsed',
              category: 'spacing',
              subjectId: 'card_lower',
              anchorId: 'card_upper',
              symmetricPair: true,
              direction: 'vertical',
              expectedDeltaPx: 0,
              requiredCapturedIds: ['card_upper', 'card_lower'],
              description: 'Vertical gap between stacked distinct cards collapsed to 0',
            },
          ],
        },
      };
    },
  },

  // 7. Collision: Element overlap (horizontal overlap between two sibling controls)
  {
    scenarioId: 'collision-element-overlap',
    category: 'collision',
    targetRule: 'element-overlap',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:collision-element-overlap`);
      const pad = 20;
      const cleanGap = 16;
      const overlap = rng.int(8, 14);
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const bw = platform === 'web' || platform === 'macos' ? 140 : 120;
      const cardW = pad * 2 + bw * 2 + cleanGap;
      const cardH = pad * 2 + bh;
      const layout = makeCardViewportLayout(platform, cardW, cardH, rng.int(100, 140));

      const makeElements = (faulted: boolean): GroundTruthElement[] => {
        const leftX = layout.cardX + pad;
        const rightX = faulted ? leftX + bw - overlap : leftX + bw + cleanGap;
        // Adjust card width symmetrically when faulted so card-padding-asymmetry does not also fire.
        const actualCardW = faulted ? pad * 2 + bw * 2 - overlap : cardW;
        const actualCardX = Math.round((layout.viewport.width - actualCardW) / 2);
        const shift = actualCardX - layout.cardX;
        return [
          {
            id: 'card_overlap',
            role: 'card',
            label: 'Overlap Card',
            rect: { x: actualCardX, y: layout.cardY, width: actualCardW, height: cardH },
            expectCaptured: true,
            style: { borderRadiusPx: 12, hasDistinctSurface: true },
          },
          {
            id: 'btn_ov_left',
            role: 'button',
            label: 'Cancel',
            parentId: 'card_overlap',
            rect: { x: leftX + shift, y: layout.cardY + pad, width: bw, height: bh },
            expectCaptured: true,
          },
          {
            id: 'btn_ov_right',
            role: 'button',
            label: 'Confirm',
            parentId: 'card_overlap',
            rect: { x: rightX + shift, y: layout.cardY + pad, width: bw, height: bh },
            expectCaptured: true,
          },
        ];
      };

      const baseScene = {
        scenarioId: 'collision-element-overlap',
        category: 'collision' as const,
        targetRule: 'element-overlap' as const,
        invariant: 'base' as const,
        seed,
        viewport: layout.viewport,
        scaleFactor: layout.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_collision-element-overlap_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_collision-element-overlap_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_overlap',
              rule: 'element-overlap',
              category: 'collision',
              subjectId: 'btn_ov_right',
              anchorId: 'btn_ov_left',
              symmetricPair: true,
              direction: 'horizontal',
              expectedDeltaPx: overlap,
              requiredCapturedIds: ['btn_ov_left', 'btn_ov_right'],
              description: `Two adjacent buttons overlap horizontally by ${overlap} units`,
            },
          ],
        },
      };
    },
  },

  // 8. Collision: Element crowded (gap shrunk to 1 unit)
  {
    scenarioId: 'collision-element-crowded',
    category: 'collision',
    targetRule: 'element-crowded',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:collision-element-crowded`);
      const pad = 20;
      const cleanGap = 16;
      const crowdedGap = 1;
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const bw = platform === 'web' || platform === 'macos' ? 140 : 120;
      const cleanCardW = pad * 2 + bw * 2 + cleanGap;
      const faultCardW = pad * 2 + bw * 2 + crowdedGap;
      const cardH = pad * 2 + bh;
      const topY = rng.int(100, 140);

      const makeElements = (faulted: boolean): GroundTruthElement[] => {
        const cardW = faulted ? faultCardW : cleanCardW;
        const cardX = Math.round((vp.width - cardW) / 2);
        const gap = faulted ? crowdedGap : cleanGap;
        return [
          {
            id: 'card_crowd',
            role: 'card',
            label: 'Crowded Card',
            rect: { x: cardX, y: topY, width: cardW, height: cardH },
            expectCaptured: true,
            style: { borderRadiusPx: 12, hasDistinctSurface: true },
          },
          {
            id: 'btn_cr_left',
            role: 'button',
            label: 'Edit',
            parentId: 'card_crowd',
            rect: { x: cardX + pad, y: topY + pad, width: bw, height: bh },
            expectCaptured: true,
          },
          {
            id: 'btn_cr_right',
            role: 'button',
            label: 'Share',
            parentId: 'card_crowd',
            rect: { x: cardX + pad + bw + gap, y: topY + pad, width: bw, height: bh },
            expectCaptured: true,
          },
        ];
      };

      const baseScene = {
        scenarioId: 'collision-element-crowded',
        category: 'collision' as const,
        targetRule: 'element-crowded' as const,
        invariant: 'base' as const,
        seed,
        viewport: { width: vp.width, height: vp.height },
        scaleFactor: vp.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_collision-element-crowded_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_collision-element-crowded_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_crowded',
              rule: 'element-crowded',
              category: 'collision',
              subjectId: 'btn_cr_right',
              anchorId: 'btn_cr_left',
              symmetricPair: true,
              direction: 'horizontal',
              expectedDeltaPx: crowdedGap,
              requiredCapturedIds: ['btn_cr_left', 'btn_cr_right'],
              description: `Horizontal gap between adjacent buttons shrunk to ${crowdedGap} unit`,
            },
          ],
        },
      };
    },
  },

  // 9. Collision / Overflow: Child button overflows enclosing card right edge
  {
    scenarioId: 'collision-content-overflow',
    category: 'collision',
    targetRule: 'content-clipped-or-overflow',
    applicablePlatforms: ALL_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:collision-content-overflow`);
      const pad = 20;
      const overflowPx = rng.int(12, 18);
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const cardW = platform === 'web' || platform === 'macos' ? 360 : 300;
      const childW = cardW - pad * 2;
      const gap = 16;
      const cardH = pad * 2 + bh * 2 + gap;
      const layout = makeCardViewportLayout(platform, cardW, cardH, rng.int(100, 140));

      const makeElements = (faulted: boolean): GroundTruthElement[] => [
        {
          id: 'card_bounds',
          role: 'card',
          label: 'Container Card',
          rect: { x: layout.cardX, y: layout.cardY, width: cardW, height: cardH },
          expectCaptured: true,
          style: { borderRadiusPx: 12, hasDistinctSurface: true },
        },
        {
          id: 'btn_inside',
          role: 'button',
          label: 'Normal Action',
          parentId: 'card_bounds',
          rect: { x: layout.cardX + pad, y: layout.cardY + pad, width: childW, height: bh },
          expectCaptured: true,
        },
        {
          id: 'btn_overflow',
          role: 'button',
          label: 'Overflow Action',
          parentId: 'card_bounds',
          rect: {
            x: layout.cardX + pad,
            y: layout.cardY + pad + bh + gap,
            width: faulted ? childW + pad + overflowPx : childW,
            height: bh,
          },
          expectCaptured: true,
        },
      ];

      const baseScene = {
        scenarioId: 'collision-content-overflow',
        category: 'collision' as const,
        targetRule: 'content-clipped-or-overflow' as const,
        invariant: 'base' as const,
        seed,
        viewport: layout.viewport,
        scaleFactor: layout.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_collision-content-overflow_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_collision-content-overflow_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_overflow',
              rule: 'content-clipped-or-overflow',
              category: 'collision',
              subjectId: 'btn_overflow',
              anchorId: 'card_bounds',
              direction: 'right',
              expectedDeltaPx: overflowPx,
              requiredCapturedIds: ['card_bounds', 'btn_overflow'],
              description: `Child button protrudes ${overflowPx} units past enclosing card right edge`,
            },
          ],
        },
      };
    },
  },

  // 10. Mobile Safe-Area: Non-nav interactive control intruding into top safe-area inset
  {
    scenarioId: 'mobile-safe-area-violation',
    category: 'mobile-safe-area',
    targetRule: 'safe-area-violation',
    applicablePlatforms: MOBILE_PLATFORMS,
    // Translation is intentionally excluded because shifting Y changes viewport safe-area intrusion.
    applicableInvariants: ['base', 'enumeration-order', 'density-scale', 'mirror-x'],
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:mobile-safe-area-violation`);
      const vp = defaultViewport(platform);
      const bh = vp.buttonHeight;
      const topInset = 44;
      const bottomInset = 34;
      const faultY = rng.int(12, 22);
      const intrusion = topInset - faultY;
      const margin = 24;
      const bw = vp.width - margin * 2;

      const makeElements = (faulted: boolean): GroundTruthElement[] => [
        // A clean bottom navigation bar with a nav button (must be exempted from safe-area-violation)
        {
          id: 'nav_bottom',
          role: 'nav',
          label: 'Bottom Nav',
          rect: { x: 0, y: vp.height - 64, width: vp.width, height: 64 },
          expectCaptured: false,
        },
        {
          id: 'btn_nav_home',
          role: 'button',
          label: 'Home',
          parentId: 'nav_bottom',
          rect: { x: margin, y: vp.height - 56, width: bw, height: bh },
          expectCaptured: true,
        },
        // Primary non-nav button: safely below topInset in clean scene, intruding in fault scene
        {
          id: 'btn_top_action',
          role: 'button',
          label: 'Quick Action',
          rect: { x: margin, y: faulted ? faultY : topInset + 24, width: bw, height: bh },
          expectCaptured: true,
        },
      ];

      const baseScene = {
        scenarioId: 'mobile-safe-area-violation',
        category: 'mobile-safe-area' as const,
        targetRule: 'safe-area-violation' as const,
        invariant: 'base' as const,
        seed,
        viewport: { width: vp.width, height: vp.height },
        scaleFactor: vp.scaleFactor,
        safeAreaInsets: { top: topInset, bottom: bottomInset },
        analyzerOptions: { safeAreaInsets: { top: topInset, bottom: bottomInset } },
        applicableInvariants: ['base', 'enumeration-order', 'density-scale', 'mirror-x'] as readonly InvariantKind[],
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_mobile-safe-area-violation_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_mobile-safe-area-violation_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_safe_area_top',
              rule: 'safe-area-violation',
              category: 'mobile-safe-area',
              subjectId: 'btn_top_action',
              anchorId: 'btn_top_action',
              direction: 'top',
              expectedDeltaPx: -intrusion,
              requiredCapturedIds: ['btn_top_action'],
              description: `Non-nav button intrudes ${intrusion} units into top safe area (${topInset})`,
            },
          ],
        },
      };
    },
  },

  // 11. Mobile Touch Target: Interactive button shrunk below platform minimum (48dp Android / 44pt iOS)
  {
    scenarioId: 'mobile-touch-target-too-small',
    category: 'mobile-safe-area',
    targetRule: 'touch-target-too-small',
    applicablePlatforms: MOBILE_PLATFORMS,
    applicableInvariants: ALL_INVARIANTS,
    buildPair(platform, seed) {
      const rng = createSeededRng(seed, `${platform}:mobile-touch-target-too-small`);
      const vp = defaultViewport(platform);
      const minTarget = platform === 'android' ? 48 : 44;
      const smallH = rng.int(28, 34);
      const shortfall = minTarget - smallH;
      const pad = 20;
      const gap = 18;
      const cardW = 340;
      const childW = cardW - pad * 2;
      const cleanCardH = pad * 2 + minTarget * 2 + gap;
      const faultCardH = pad * 2 + minTarget + smallH + gap;
      const layout = makeCardViewportLayout(platform, cardW, cleanCardH, rng.int(100, 140));

      const makeElements = (faulted: boolean): GroundTruthElement[] => [
        {
          id: 'card_touch',
          role: 'card',
          label: 'Controls Card',
          rect: {
            x: layout.cardX,
            y: layout.cardY,
            width: cardW,
            height: faulted ? faultCardH : cleanCardH,
          },
          expectCaptured: true,
          style: { borderRadiusPx: 12, hasDistinctSurface: true },
        },
        {
          id: 'btn_touch_ok',
          role: 'button',
          label: 'Continue',
          parentId: 'card_touch',
          rect: { x: layout.cardX + pad, y: layout.cardY + pad, width: childW, height: minTarget },
          expectCaptured: true,
        },
        {
          id: 'btn_touch_small',
          role: 'button',
          label: 'Tiny Action',
          parentId: 'card_touch',
          rect: {
            x: layout.cardX + pad,
            y: layout.cardY + pad + minTarget + gap,
            width: childW,
            height: faulted ? smallH : minTarget,
          },
          expectCaptured: true,
        },
      ];

      const baseScene = {
        scenarioId: 'mobile-touch-target-too-small',
        category: 'mobile-safe-area' as const,
        targetRule: 'touch-target-too-small' as const,
        invariant: 'base' as const,
        seed,
        viewport: layout.viewport,
        scaleFactor: layout.scaleFactor,
        applicableInvariants: ALL_INVARIANTS,
      };

      return {
        clean: {
          ...baseScene,
          sceneId: `${platform}_mobile-touch-target-too-small_clean_s${seed}`,
          variant: 'clean',
          elements: makeElements(false),
          expectedFaults: [],
        },
        fault: {
          ...baseScene,
          sceneId: `${platform}_mobile-touch-target-too-small_fault_s${seed}`,
          variant: 'fault',
          elements: makeElements(true),
          expectedFaults: [
            {
              id: 'fault_touch_small',
              rule: 'touch-target-too-small',
              category: 'mobile-safe-area',
              subjectId: 'btn_touch_small',
              anchorId: 'btn_touch_small',
              direction: 'size',
              expectedDeltaPx: -shortfall,
              requiredCapturedIds: ['btn_touch_small'],
              description: `Button height ${smallH} is ${shortfall} units below ${minTarget} platform minimum`,
            },
          ],
        },
      };
    },
  },
];

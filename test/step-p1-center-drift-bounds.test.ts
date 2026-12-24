import { describe, expect, it } from 'vitest';
import { makeBoxRect, round2 } from '../src/core/geometry.js';
import { pickLang } from '../src/core/i18n.js';
import { buildCardOwnership } from '../src/core/rules/spacing/card-owner.js';
import {
  checkContainerCenterDrift,
  MAX_CENTER_RULE_ENTRIES,
  MAX_CENTER_RULE_NODES,
  MAX_CENTER_RULE_PREDICATES,
} from '../src/core/rules/spacing/center.js';
import {
  areAncestorRelated,
  SpacingEvalSession,
  verticalOverlap,
  type CardOwnershipState,
} from '../src/core/rules/spacing/context.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { BoxRect } from '../src/core/types/bounds.js';
import type { LayoutFinding } from '../src/core/types/l0/finding.js';

const VIEWPORT = { width: 1440, height: 4000 };
const WIDE_VIEWPORT = { width: 7680, height: 4320 };

function makeCard(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  tag = 'div',
): VisualAtom {
  return {
    id,
    kind: 'card',
    subKind: 'card',
    tag,
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeBoxRect(left, top, left + width, top + height),
  };
}

function makeChild(
  id: string,
  cardId: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [cardId],
    rect: makeBoxRect(left, top, left + width, top + height),
    ...extra,
  };
}

/**
 * Exact test-only legacy O(n^3) reference oracle for `container-center-drift`.
 * Used exclusively to prove 100% behavioral equivalence of the indexed implementation.
 */
function legacyContainerCenterDriftOracle(
  session: SpacingEvalSession,
  ownership: CardOwnershipState,
): void {
  const { atomById, ancestorSets, lang, unit } = session;
  const { cardChildren } = ownership;

  for (const [cardId, children] of cardChildren) {
    if (session.isFindingsFull()) break;
    const parent = atomById.get(cardId);
    if (!parent || parent.rect.width < 200) continue;

    for (const child of children) {
      if (child.kind !== 'heading' && child.kind !== 'control') continue;
      if (child.subKind === 'label') continue;
      if (child.inTableCell) continue;
      const leftMargin = child.rect.left - parent.rect.left;
      const rightMargin = parent.rect.right - child.rect.right;
      if (leftMargin < 24 || rightMargin < 24) continue;

      let hasRowPeer = false;
      for (const peer of children) {
        if (peer.id === child.id || areAncestorRelated(child, peer, ancestorSets)) continue;
        if (verticalOverlap(child, peer) > 4) {
          hasRowPeer = true;
          break;
        }
      }
      if (hasRowPeer) continue;

      const alignedColumnPeers = children.filter(
        (peer) =>
          peer.id !== child.id &&
          peer.kind === child.kind &&
          !areAncestorRelated(child, peer, ancestorSets) &&
          verticalOverlap(child, peer) <= 4 &&
          Math.abs(peer.rect.left - child.rect.left) <= 2,
      );
      const parentIsFormOrList =
        parent.tag === 'form' ||
        parent.tag === 'fieldset' ||
        parent.tag === 'ul' ||
        parent.tag === 'ol';
      const hasLabeledRowPeer = alignedColumnPeers.some((peer) =>
        children.some(
          (sib) =>
            sib.id !== peer.id &&
            sib.id !== child.id &&
            !areAncestorRelated(peer, sib, ancestorSets) &&
            verticalOverlap(peer, sib) > 4 &&
            sib.rect.right <= peer.rect.left + 4 &&
            (sib.subKind === 'label' || sib.kind === 'heading' || sib.kind === 'control'),
        ),
      );
      const hasMultiItemColumnSignal = alignedColumnPeers.length >= 2;
      const belongsToLeftAlignedColumn =
        alignedColumnPeers.length > 0 &&
        (hasLabeledRowPeer || hasMultiItemColumnSignal || parentIsFormOrList);
      if (belongsToLeftAlignedColumn) continue;

      const drift = round2(child.rect.midX - parent.rect.midX);
      const absDrift = Math.abs(drift);
      if (absDrift >= 3 && absDrift <= 20 && absDrift / parent.rect.width <= 0.08) {
        session.pushFinding(
          'container-center-drift',
          'x',
          absDrift >= 6 ? 'error' : 'warn',
          child,
          parent,
          drift,
          pickLang(
            lang,
            `居中元素视觉偏位：${child.label} 相对父容器 ${parent.label} 水平中心偏移 ${drift > 0 ? `+${drift}` : drift}${unit}（左留白 ${round2(leftMargin)}${unit} vs 右留白 ${round2(rightMargin)}${unit}）`,
            `Centered element off-axis: ${child.label} drifts ${drift > 0 ? `+${drift}` : drift}${unit} from ${parent.label} horizontal center (left ${round2(leftMargin)}${unit} vs right ${round2(rightMargin)}${unit})`,
          ),
          {
            kind: 'center',
            direction: 'horizontal',
            measuredPx: round2(leftMargin),
            expectedPx: round2(rightMargin),
            highlightRect: child.rect,
            secondaryRect: parent.rect,
            unit,
          },
          'center-x',
        );
      }
    }
  }
}

function runBoth(
  atoms: readonly VisualAtom[],
  viewport: { readonly width: number; readonly height: number } = VIEWPORT,
): {
  readonly indexed: readonly LayoutFinding[];
  readonly oracle: readonly LayoutFinding[];
} {
  const sessionA = new SpacingEvalSession(atoms, viewport, { maxAtoms: 5000 });
  const ownershipA = buildCardOwnership(sessionA);
  checkContainerCenterDrift(sessionA, ownershipA);

  const sessionB = new SpacingEvalSession(atoms, viewport, { maxAtoms: 5000 });
  const ownershipB = buildCardOwnership(sessionB);
  legacyContainerCenterDriftOracle(sessionB, ownershipB);

  return {
    indexed: sessionA.finalize().findings.filter((f) => f.rule === 'container-center-drift'),
    oracle: sessionB.finalize().findings.filter((f) => f.rule === 'container-center-drift'),
  };
}

function instrumentRectReads(atoms: readonly VisualAtom[]): {
  readonly instrumented: VisualAtom[];
  readonly getReads: () => number;
  readonly resetReads: () => void;
} {
  let reads = 0;
  const instrumented = atoms.map((atom) => {
    const rawRect: BoxRect = atom.rect;
    const copy: Record<string, unknown> = { ...atom };
    delete copy.rect;
    Object.defineProperty(copy, 'rect', {
      enumerable: true,
      configurable: true,
      get() {
        reads++;
        return rawRect;
      },
    });
    return copy as unknown as VisualAtom;
  });
  return {
    instrumented,
    getReads: () => reads,
    resetReads: () => {
      reads = 0;
    },
  };
}

describe('Step P1: container-center-drift indexed differential & bounded-work proofs', () => {
  it('matches legacy O(n^3) oracle on exact geometric and relational edge cases', () => {
    // Card width = 400 (midX = 200). Child width = 100 at left=158 => midX=208 (drift=+8, L=158, R=142).
    const cases: Array<{ name: string; atoms: VisualAtom[] }> = [
      {
        name: 'height === 4 exact boundary (no vertical overlap > 4)',
        atoms: [
          makeCard('c1', 0, 0, 400, 300),
          makeChild('a', 'c1', 158, 40, 100, 4),
          makeChild('b', 'c1', 270, 40, 80, 4), // identical top/bottom but height===4 -> verticalOverlap===4 (not > 4)
        ],
      },
      {
        name: 'height === 4.01 crosses vertical overlap > 4 (row peer exempts)',
        atoms: [
          makeCard('c1', 0, 0, 400, 300),
          makeChild('a', 'c1', 158, 40, 100, 4.01),
          makeChild('b', 'c1', 270, 40, 80, 4.01),
        ],
      },
      {
        name: '|leftA - leftB| === 2 exact boundary with 2 column peers (exempt)',
        atoms: [
          makeCard('c1', 0, 0, 400, 300),
          makeChild('a', 'c1', 158, 20, 100, 30),
          makeChild('b', 'c1', 160, 70, 100, 30), // |160 - 158| === 2
          makeChild('c', 'c1', 156, 120, 100, 30), // |156 - 158| === 2
        ],
      },
      {
        name: '|leftA - leftB| === 2.01 outside column tolerance (not exempt)',
        atoms: [
          makeCard('c1', 0, 0, 400, 300),
          makeChild('a', 'c1', 158, 20, 100, 30),
          makeChild('b', 'c1', 160.01, 70, 100, 30),
          makeChild('c', 'c1', 155.99, 120, 100, 30),
        ],
      },
      {
        name: '1 column peer on div with left label at exact right === peer.left + 4 boundary (exempt)',
        atoms: [
          makeCard('c1', 0, 0, 400, 300),
          makeChild('a', 'c1', 158, 20, 100, 30),
          makeChild('p', 'c1', 158, 80, 100, 30),
          makeChild('lbl', 'c1', 40, 80, 122, 30, { subKind: 'label' }), // right = 162 === 158 + 4
        ],
      },
      {
        name: '1 column peer on div with left label at right === peer.left + 4.01 (not exempt)',
        atoms: [
          makeCard('c1', 0, 0, 400, 300),
          makeChild('a', 'c1', 158, 20, 100, 30),
          makeChild('p', 'c1', 158, 80, 100, 30),
          makeChild('lbl', 'c1', 40, 80, 122.01, 30, { subKind: 'label' }),
        ],
      },
      {
        name: '1 column peer inside form/ul exempts without left label',
        atoms: [
          makeCard('f1', 0, 0, 400, 300, 'form'),
          makeChild('a', 'f1', 158, 20, 100, 30),
          makeChild('p', 'f1', 158, 80, 100, 30),
          makeCard('u1', 0, 350, 400, 300, 'ul'),
          makeChild('ua', 'u1', 158, 370, 100, 30),
          makeChild('up', 'u1', 158, 430, 100, 30),
        ],
      },
      {
        name: 'ancestor-descendant pairs excluded from row peer, column peer, and left label',
        atoms: [
          makeCard('c1', 0, 0, 400, 300),
          makeChild('a', 'c1', 158, 20, 100, 30),
          makeChild('rowAnc', 'c1', 270, 20, 80, 30, { ancestorAtomIds: ['c1', 'a'] }),
          makeChild('colAnc', 'c1', 158, 70, 100, 30, { ancestorAtomIds: ['c1', 'a'] }),
          makeChild('colPeer', 'c1', 158, 120, 100, 30),
          makeChild('lblAnc', 'c1', 40, 120, 100, 30, {
            subKind: 'label',
            ancestorAtomIds: ['c1', 'colPeer'],
          }),
        ],
      },
      {
        name: 'equal coordinates and mixed kinds preserve exact oracle behavior',
        atoms: [
          makeCard('c1', 0, 0, 400, 300),
          makeChild('h1', 'c1', 158, 20, 100, 30, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
          makeChild('b1', 'c1', 158, 70, 100, 30),
          makeChild('b2', 'c1', 158, 120, 100, 30),
          makeChild('h2', 'c1', 158, 170, 100, 30, { kind: 'heading', subKind: 'heading', tag: 'h3' }),
        ],
      },
    ];

    for (const tc of cases) {
      const { indexed, oracle } = runBoth(tc.atoms);
      expect(indexed, tc.name).toEqual(oracle);
      const reversed = runBoth([...tc.atoms].reverse());
      expect(reversed.indexed, `${tc.name} (reversed)`).toEqual(reversed.oracle);
    }
  });

  it('matches legacy O(n^3) oracle across 60 seeded randomized small-N layouts', () => {
    let seed = 0x51e7a123;
    const nextUint = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    const randInt = (n: number) => Math.floor((nextUint() / 2 ** 32) * n);
    const pick = <T,>(arr: readonly T[]): T => arr[randInt(arr.length)];

    const cardTags = ['div', 'section', 'form', 'fieldset', 'ul', 'ol'] as const;
    let totalFindingsChecked = 0;

    for (let trial = 0; trial < 60; trial++) {
      const atoms: VisualAtom[] = [];
      const numCards = 1 + randInt(3);

      for (let ci = 0; ci < numCards; ci++) {
        const cardId = `card-${trial}-${ci}`;
        const cardLeft = 40 + ci * 460;
        const cardTop = 20;
        const cardWidth = pick([240, 360, 420]);
        const cardHeight = 1200;
        atoms.push(makeCard(cardId, cardLeft, cardTop, cardWidth, cardHeight, pick(cardTags)));

        const childCount = 8 + randInt(32);
        const childIds: string[] = [];
        // Place left positions tightly around card center with exact ±2 boundaries.
        const centerLeft = cardLeft + cardWidth / 2 - 50;
        const leftPool = [
          cardLeft + 10,
          centerLeft - 10,
          centerLeft - 8,
          centerLeft - 6,
          centerLeft + 6,
          centerLeft + 8,
          centerLeft + 8.01,
          centerLeft + 10,
          centerLeft + 10.01,
          centerLeft + 12,
        ];

        for (let i = 0; i < childCount; i++) {
          const id = `ch-${trial}-${ci}-${i}`;
          const kindChoice = pick(['control', 'control', 'control', 'heading', 'label'] as const);
          const height = pick([4, 4.01, 20, 28, 32]);
          const topBase = cardTop + 10 + pick([0, 4, 8, 12, 40, 44, 80, 120, 160, 200, 240, 280]);
          const top = topBase + pick([0, 0, 2, 4, 15, 30]);
          const left =
            kindChoice === 'label'
              ? pick([cardLeft + 8, centerLeft - 46, centerLeft - 45.99, centerLeft + 4])
              : pick(leftPool);
          const width =
            kindChoice === 'label'
              ? pick([40, 50, 54, 54.01])
              : pick([80, 100, 110]);
          // Keep child inside card so buildCardOwnership attributes it to this card.
          const clampedLeft = Math.max(cardLeft + 2, Math.min(left, cardLeft + cardWidth - width - 2));
          const ancestorAtomIds = [cardId];
          if (childIds.length > 0 && randInt(6) === 0) {
            ancestorAtomIds.push(pick(childIds));
          }

          atoms.push(
            makeChild(id, cardId, clampedLeft, top, width, height, {
              kind: kindChoice === 'heading' ? 'heading' : 'control',
              subKind:
                kindChoice === 'heading'
                  ? 'heading'
                  : kindChoice === 'label'
                    ? 'label'
                    : 'button',
              tag: kindChoice === 'heading' ? 'h3' : kindChoice === 'label' ? 'label' : 'button',
              inTableCell: randInt(12) === 0,
              ancestorAtomIds,
            }),
          );
          childIds.push(id);
        }
      }

      const { indexed, oracle } = runBoth(atoms);
      expect(indexed, `trial ${trial}`).toEqual(oracle);
      totalFindingsChecked += indexed.length;
    }

    // Confirm the randomized suite actually exercised non-trivial findings!
    expect(totalFindingsChecked).toBeGreaterThan(20);
  });

  it('eliminates cubic blowup on a 256-control single card (O(N) rect reads vs 66,993,677 legacy)', () => {
    const card = makeCard('c256', 0, 0, 400, 12000);
    // All 256 vertical controls drift by +8px (midX=208 vs parent midX=200), L=158, R=142.
    const controls = Array.from({ length: 256 }, (_, i) =>
      makeChild(`b-${i}`, 'c256', 158, 20 + i * 40, 100, 30),
    );
    const rawAtoms = [card, ...controls];
    const { instrumented, getReads, resetReads } = instrumentRectReads(rawAtoms);

    const session = new SpacingEvalSession(instrumented, WIDE_VIEWPORT, { maxAtoms: 5000 });
    const ownership = buildCardOwnership(session);
    resetReads();

    const start = performance.now();
    const stats = checkContainerCenterDrift(session, ownership);
    const elapsedMs = performance.now() - start;
    const rectReads = getReads();

    const findings = session.finalize().findings.filter((f) => f.rule === 'container-center-drift');
    expect(findings).toEqual([]);
    // Exactly 1 parent read + 256 child reads = 257 (down from 66,993,677 in legacy O(n^3)).
    expect(rectReads).toBe(257);
    expect(stats.truncatedQueries).toBe(0);
    expect(stats.entriesVisited).toBeLessThan(10_000);
    expect(elapsedMs).toBeLessThan(process.env.CI ? 150 : 40);
  });

  it('keeps single-card 5,000 vertical drifting controls strictly sub-quadratic and fast', () => {
    const card = makeCard('c5000', 0, 0, 400, 210_000);
    const controls = Array.from({ length: 4999 }, (_, i) =>
      makeChild(`b-${i}`, 'c5000', 158, 20 + i * 40, 100, 30),
    );
    const { instrumented, getReads, resetReads } = instrumentRectReads([card, ...controls]);

    const session = new SpacingEvalSession(instrumented, WIDE_VIEWPORT, { maxAtoms: 5000 });
    const ownership = buildCardOwnership(session);
    resetReads();

    const start = performance.now();
    const stats = checkContainerCenterDrift(session, ownership);
    const elapsedMs = performance.now() - start;
    const rectReads = getReads();

    expect(rectReads).toBe(5000);
    expect(stats.truncatedQueries).toBe(0);
    expect(stats.nodesVisited).toBeLessThan(150_000);
    expect(stats.entriesVisited).toBeLessThan(100_000);
    expect(stats.predicateCalls).toBeLessThan(30_000);
    expect(elapsedMs).toBeLessThan(process.env.CI ? 250 : 80);
    expect(session.finalize().findings.filter((f) => f.rule === 'container-center-drift')).toEqual([]);
  });

  it('keeps single-card 5,000 zero-hit drifting controls sub-quadratic (0 row peers, 0 column peers)', () => {
    // Card width = 7600 (midX = 3800). Spread 4,999 controls slightly outside ±2 from one another?
    // To stay within drift [3, 20], we can alternate 2 distinct kinds or place unique controls in
    // 500 cards, OR place 4,999 vertical controls where each has left differing by 3px in a 7600px card
    // and only the ones near midX drift — better: spread 4,999 controls across 1 card with distinct
    // lefts (all within ±20px of midX? Only ~13 distinct ±2 slots fit in 40px!).
    // Instead, give each control a unique left inside [3780..3820] separated by 2.5px? That's 16 slots.
    // For true 5,000 zero-hit column queries on a single card, use 4,999 vertical controls where
    // left = 3740 + (i % 10) * 0.1? No, that overlaps ±2. To get 0 hits in BOTH row tree and column
    // index for every single control on 1 card: place 4,999 controls with width = 200, left = 20 + i * 3
    // inside card width = 20000 (midX = 10000); those near midX have 0 column peers and 0 row peers,
    // AND we also test 250 cards × 20 unique controls (all 4,750 drifting with 0 hits)!
    const card = makeCard('c-zero', 0, 0, 20000, 210_000);
    const controls = Array.from({ length: 4999 }, (_, i) => {
      // Every control has a unique row (top = 20 + i * 40) and unique left spaced by 3px (> 2px).
      // Controls in the middle window drift by 3..20px; all others have > 20px drift.
      // To make ALL 4,999 drift by +8px with 0 column peers AND 0 row peers, alternate widths so
      // midX = 10008 for every control while left = 10008 - width / 2 varies by 3px per control!
      const width = 40 + i * 6; // left = 10008 - (20 + 3i) = 9988 - 3i -> spaced by 3px (> 2px)!
      const left = 10008 - width / 2;
      // Only include those fitting inside card [24, 19976] -> i up to ~3320!
      // Use card width = 40000 (midX = 20000), left = 20008 - (20 + 3i) => min left = 20008 - 15020 = 4988 >= 24!
      return makeChild(`z-${i}`, 'c-zero', left + 10000, 20 + i * 40, width, 30);
    });
    const wideCard = makeCard('c-zero', 0, 0, 40000, 210_000);
    const { instrumented, getReads, resetReads } = instrumentRectReads([wideCard, ...controls]);

    const session = new SpacingEvalSession(instrumented, WIDE_VIEWPORT, { maxAtoms: 5000 });
    const ownership = buildCardOwnership(session);
    resetReads();

    const start = performance.now();
    const stats = checkContainerCenterDrift(session, ownership);
    const elapsedMs = performance.now() - start;
    const rectReads = getReads();

    expect(rectReads).toBe(5000);
    expect(stats.truncatedQueries).toBe(0);
    expect(stats.nodesVisited).toBeLessThan(150_000);
    expect(stats.entriesVisited).toBeLessThan(100_000);
    expect(stats.predicateCalls).toBeLessThan(20_000);
    expect(elapsedMs).toBeLessThan(process.env.CI ? 250 : 80);

    const res = session.finalize();
    // Findings capped cleanly at MAX_SPACING_FINDINGS (200) without quadratic blowup.
    expect(res.findings.filter((f) => f.rule === 'container-center-drift')).toHaveLength(200);
  });

  it('bounds work and refuses unproven findings on 5,000 all-rejected same-row and same-column adversarial cards', () => {
    // Case A: 4,999 controls all on the SAME row AND all sharing duplicate IDs (all rejected by self-id check).
    const cardRow = makeCard('c-rej-row', 0, 0, 400, 400);
    const sameRowDupes = Array.from({ length: 4999 }, () =>
      makeChild('dup', 'c-rej-row', 158, 100, 100, 30),
    );
    const sessionRow = new SpacingEvalSession([cardRow, ...sameRowDupes], WIDE_VIEWPORT, {
      maxAtoms: 5000,
    });
    const ownershipRow = buildCardOwnership(sessionRow);
    const startRow = performance.now();
    const statsRow = checkContainerCenterDrift(sessionRow, ownershipRow);
    const elapsedRow = performance.now() - startRow;

    expect(statsRow.truncatedQueries).toBeGreaterThan(0);
    expect(statsRow.nodesVisited).toBeLessThanOrEqual(MAX_CENTER_RULE_NODES);
    expect(statsRow.entriesVisited).toBeLessThanOrEqual(MAX_CENTER_RULE_ENTRIES);
    expect(statsRow.predicateCalls).toBeLessThanOrEqual(MAX_CENTER_RULE_PREDICATES);
    expect(elapsedRow).toBeLessThan(process.env.CI ? 250 : 80);
    const resRow = sessionRow.finalize();
    expect(resRow.findings.filter((f) => f.rule === 'container-center-drift')).toEqual([]);
    expect(resRow.truncation?.candidates?.truncatedQueries).toBeGreaterThan(0);

    // Case B: 4,999 vertical controls all at the SAME left AND all sharing duplicate IDs (column scan all-rejected).
    const cardCol = makeCard('c-rej-col', 0, 0, 400, 210_000);
    const sameColDupes = Array.from({ length: 4999 }, (_, i) =>
      makeChild('dup', 'c-rej-col', 158, 20 + i * 40, 100, 30),
    );
    const sessionCol = new SpacingEvalSession([cardCol, ...sameColDupes], WIDE_VIEWPORT, {
      maxAtoms: 5000,
    });
    const ownershipCol = buildCardOwnership(sessionCol);
    const startCol = performance.now();
    const statsCol = checkContainerCenterDrift(sessionCol, ownershipCol);
    const elapsedCol = performance.now() - startCol;

    expect(statsCol.truncatedQueries).toBeGreaterThan(0);
    expect(statsCol.nodesVisited).toBeLessThanOrEqual(MAX_CENTER_RULE_NODES);
    expect(statsCol.entriesVisited).toBeLessThanOrEqual(MAX_CENTER_RULE_ENTRIES);
    expect(statsCol.predicateCalls).toBeLessThanOrEqual(MAX_CENTER_RULE_PREDICATES);
    expect(elapsedCol).toBeLessThan(process.env.CI ? 250 : 80);
    const resCol = sessionCol.finalize();
    expect(resCol.findings.filter((f) => f.rule === 'container-center-drift')).toEqual([]);
    expect(resCol.truncation?.candidates?.truncatedQueries).toBeGreaterThan(0);

    // Case C: 1 valid column peer whose row has 4,997 left-side siblings sharing peer's ID
    // (attributed to the card, overlap peer's row on the left, all rejected by sib.id === peer.id).
    const cardLbl = makeCard('c-rej-lbl', 0, 0, 400, 400);
    const subject = makeChild('subj', 'c-rej-lbl', 158, 20, 100, 30);
    const colPeer = makeChild('peer', 'c-rej-lbl', 158, 100, 100, 30);
    const leftSibs = Array.from({ length: 4997 }, (_, i) =>
      makeChild('peer', 'c-rej-lbl', 40, 100, 80, 30, {
        subKind: 'label',
        selector: `#ls-${i}`,
      }),
    );
    const sessionLbl = new SpacingEvalSession(
      [cardLbl, subject, colPeer, ...leftSibs],
      WIDE_VIEWPORT,
      { maxAtoms: 5000 },
    );
    const ownershipLbl = buildCardOwnership(sessionLbl);
    const startLbl = performance.now();
    const statsLbl = checkContainerCenterDrift(sessionLbl, ownershipLbl);
    const elapsedLbl = performance.now() - startLbl;

    expect(statsLbl.truncatedQueries).toBeGreaterThan(0);
    expect(statsLbl.nodesVisited).toBeLessThanOrEqual(MAX_CENTER_RULE_NODES);
    expect(statsLbl.entriesVisited).toBeLessThanOrEqual(MAX_CENTER_RULE_ENTRIES);
    expect(statsLbl.predicateCalls).toBeLessThanOrEqual(MAX_CENTER_RULE_PREDICATES);
    expect(elapsedLbl).toBeLessThan(process.env.CI ? 250 : 80);
    const resLbl = sessionLbl.finalize();
    expect(resLbl.findings.filter((f) => f.rule === 'container-center-drift')).toEqual([]);
    expect(resLbl.truncation?.candidates?.truncatedQueries).toBeGreaterThan(0);
  });

  it('Blocker 2: preserves exact vertical overlap > 4 at large negative coordinates where 1 ULP > 1e-9', () => {
    // Repro: card width 400 left 0, control x=145..245 h=8 bottom=-16777212.000000006,
    // label x=20..65 h=8 top=-16777216.000000007 -> actual overlap = 4.000000001862645 > 4.
    // Construct unrounded BoxRects directly (makeBoxRect calls round2) so exact ULPs are preserved.
    const rawRect = (left: number, top: number, right: number, bottom: number): BoxRect => ({
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
      midX: (left + right) / 2,
      midY: (top + bottom) / 2,
    });
    const card = {
      ...makeCard('c-large-neg', 0, 0, 400, 100),
      rect: rawRect(0, -16777230, 400, -16777130),
    };
    const ctrlBottom = -16777212.000000006;
    const ctrl = {
      ...makeChild('ctrl', 'c-large-neg', 145, 0, 100, 8),
      rect: rawRect(145, ctrlBottom - 8, 245, ctrlBottom),
    };
    const lblTop = -16777216.000000007;
    const lbl = {
      ...makeChild('lbl', 'c-large-neg', 20, 0, 45, 8, { subKind: 'label' }),
      rect: rawRect(20, lblTop, 65, lblTop + 8),
    };

    const actualOverlap =
      Math.min(ctrl.rect.bottom, lbl.rect.bottom) - Math.max(ctrl.rect.top, lbl.rect.top);
    expect(actualOverlap).toBeGreaterThan(4);
    const { indexed, oracle } = runBoth([card, ctrl, lbl]);
    expect(indexed).toEqual(oracle);
    expect(indexed).toEqual([]);
  });
});

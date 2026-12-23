import { normalizeDynamicId } from '../../page-shared/selectors.js';
import type { LayerProbeCommand, LayerStateSnapshot } from '../types.js';

type ReadStateCmd = Extract<LayerProbeCommand, { readonly op: 'read-state' }>;

export function readLayerState(cmd: ReadStateCmd): LayerStateSnapshot {
  const limit = 512;
  const bounded = (value: string | null) => {
    if (value && value.length > 1024) throw new Error('Layer state identity too long');
    return value;
  };
  const describe = (el: Element) =>
    [
      el.tagName,
      normalizeDynamicId(el.id || null),
      el.getAttribute('role'),
      el.getAttribute('aria-label'),
      normalizeDynamicId(el.getAttribute('aria-labelledby')),
      normalizeDynamicId(el.getAttribute('aria-controls')),
      el.getAttribute('data-testid'),
    ].map(bounded);
  const candidates = document.querySelectorAll(
    '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], ' +
      'dialog[open], :popover-open, [data-drawer-stack-layer="true"], ' +
      '[data-radix-popper-content-wrapper], .ant-select-dropdown, .el-select-dropdown, .MuiPopover-paper',
  );
  const tabs = document.querySelectorAll('[role="tab"]');
  const controls = document.querySelectorAll(
    '[aria-expanded="true"], [aria-haspopup="menu"], [aria-haspopup="listbox"], [role="combobox"], [aria-controls]',
  );
  if (tabs.length + controls.length + candidates.length > limit) {
    throw new Error('Layer state limit exceeded');
  }
  const surfaces = new Set(candidates);
  for (const selector of cmd.explicit) {
    let matches: NodeListOf<Element>;
    try {
      matches = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    if (matches.length > limit) throw new Error('Layer state limit exceeded');
    matches.forEach((el) => surfaces.add(el));
    if (tabs.length + controls.length + surfaces.size > limit) {
      throw new Error('Layer state limit exceeded');
    }
  }

  const { probe } = cmd;
  let trigger: Element | null = null;
  if (cmd.tabTrigger) {
    try {
      trigger = document.querySelector(cmd.tabTrigger);
    } catch {
      // ignore
    }
  }
  const groups = new Map<Element, Element[]>();
  for (const tab of tabs) {
    const group = tab.closest('[role="tablist"]') ?? tab.parentElement!;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(tab);
  }

  const selection: string[] = [];
  const groupKeys = new Set<string>();
  let ambiguous = false;
  if (probe) {
    probe.restoreTarget = undefined;
    if (!probe.nodes) {
      const nodes = new Set<Element>(tabs);
      for (const group of groups.keys()) {
        nodes.add(group);
        if (group.parentElement) nodes.add(group.parentElement);
      }
      probe.nodes = new Map(Array.from(nodes, (node, i) => [node, i]));
    }
  }
  for (const [group, members] of groups) {
    const owner =
      group.parentElement?.closest('[id], [aria-label], [aria-labelledby], [data-testid]') ??
      null;
    const keys = members.map((tab) =>
      JSON.stringify([
        describe(tab),
        bounded(tab.getAttribute('aria-haspopup')),
        bounded(tab.textContent)?.replace(/\s+/g, ' ').trim(),
      ]),
    );
    const key = JSON.stringify([
      probe?.nodes?.get(group),
      group.parentElement && probe?.nodes?.get(group.parentElement),
      owner && describe(owner),
      describe(group),
      [...keys].sort(),
    ]);
    const active = members.flatMap((tab, i) =>
      tab.getAttribute('aria-selected') === 'true' ? [i] : [],
    );
    const duplicates = new Set(keys).size !== keys.length;
    if (groupKeys.has(key) || duplicates) ambiguous = true;
    groupKeys.add(key);
    selection.push(
      JSON.stringify([
        key,
        active.map((i) => [keys[i], duplicates && probe?.nodes?.get(members[i])]),
      ]),
    );

    if (probe && trigger && members.includes(trigger)) {
      if (active.length > 1) throw new Error('Ambiguous active tab in target group');
      if (active.length && members[active[0]] !== trigger) {
        probe.original = {
          group,
          key,
          tab: members[active[0]],
          trigger,
          tabKey: keys[active[0]],
          triggerKey: keys[members.indexOf(trigger)],
        };
      }
      continue;
    }
    const original = probe?.original;
    if (
      !probe ||
      !original ||
      original.group !== group ||
      original.key !== key ||
      active.length !== 1
    ) {
      continue;
    }
    const resolve = (node: Element, identity: string) => {
      const index = members.indexOf(node);
      if (index >= 0) return keys[index] === identity ? node : undefined;
      const match = keys.indexOf(identity);
      if (node.isConnected || match < 0 || keys.lastIndexOf(identity) !== match) return;
      const replacement = members[match];
      if (!probe.nodes?.has(replacement)) return replacement;
    };
    const target = resolve(original.tab, original.tabKey);
    if (
      target?.getAttribute('aria-selected') === 'false' &&
      members[active[0]] === resolve(original.trigger, original.triggerKey)
    ) {
      probe.restoreTarget = target;
    }
  }
  const visible = Array.from(surfaces).filter((el) => {
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  return {
    url: location.href,
    selection: JSON.stringify(selection.sort()),
    ambiguous,
    controls: JSON.stringify(
      Array.from(controls, (el) => [
        describe(el),
        el.getAttribute('aria-expanded') === 'true',
        bounded(el.textContent)?.replace(/\s+/g, ' ').trim(),
      ]),
    ),
    surfaces: JSON.stringify(visible.map(describe)),
    canRestore: Boolean(probe?.restoreTarget),
    triggerFocused: probe?.original?.trigger === document.activeElement,
  };
}

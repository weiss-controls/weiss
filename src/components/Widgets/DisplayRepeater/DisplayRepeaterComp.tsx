// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import React, { useMemo, useRef } from "react";
import type { InstanceEntry, Widget, WidgetUpdate } from "@src/types/widgets";
import { useUIStore } from "@src/stores/uiStore";
import { useEditorStore } from "@src/stores/editorStore";
import {
  applyDisplayLayout,
  assignNewIds,
  computeInstanceCells,
  macrosToKey,
  resolveEmbedMacros,
  type DisplayContent,
} from "@components/Widgets/shared/embeddedContent";
import { useEmbeddedContent } from "@components/Widgets/shared/useEmbeddedContent";
import { Placeholder } from "@components/Widgets/shared/Placeholder";

function normalizeInstances(raw: unknown): InstanceEntry[] {
  return Array.isArray(raw) ? (raw as InstanceEntry[]) : [];
}

/**
 * Embeds the same display once per entry of `instances`, laid out in a grid. Each copy gets the
 * shared macros overridden by its own, and is scaled into its cell keeping its aspect ratio
 * (with `embedScaling`) or placed at the cell's top-left corner at its original size.
 */
const DisplayRepeaterComp: React.FC<WidgetUpdate> = ({ data }) => {
  const inEditMode = useUIStore((s) => s.inEditMode);
  const postRuleMacros = useEditorStore((s) => s.postRuleMacros);
  const p = data.editableProperties;

  const sharedMacros = p.macros?.value;
  const instances = useMemo(() => normalizeInstances(p.instances?.value), [p.instances?.value]);
  const x = p.x?.value ?? 0;
  const y = p.y?.value ?? 0;
  const width = p.width?.value ?? 100;
  const height = p.height?.value ?? 70;
  const fit = p.embedScaling?.value ?? true;
  const horizontal = p.horizontal?.value ?? true;
  const gap = Math.max(p.instanceGap?.value ?? 0, 0);
  const wrapCount = Math.max(Math.floor(p.instanceWrapCount?.value ?? 0), 0);

  const cells = useMemo(
    () =>
      computeInstanceCells({ x, y, width, height }, instances.length, horizontal, gap, wrapCount),
    [x, y, width, height, instances.length, horizontal, gap, wrapCount],
  );
  const inheritedMacros = data.inheritedMacros;
  const instanceMacros = useMemo(
    () =>
      instances.map((inst) =>
        resolveEmbedMacros({ ...sharedMacros, ...inst.macros }, postRuleMacros, inheritedMacros),
      ),
    [instances, sharedMacros, postRuleMacros, inheritedMacros],
  );
  const layoutKey = JSON.stringify([
    cells,
    fit,
    instanceMacros.map((m) => macrosToKey(m.effective)),
  ]);

  const copiesRef = useRef<{ content: DisplayContent | null; widgets: Widget[][] }>({
    content: null,
    widgets: [],
  });
  const copyFor = (content: DisplayContent, index: number): DisplayContent => {
    const copies = copiesRef.current;
    if (copies.content !== content) copiesRef.current = { content, widgets: [] };
    const widgets = copiesRef.current.widgets;
    widgets[index] ??= index === 0 ? content.baseWidgets : content.baseWidgets.map(assignNewIds);
    return { ...content, baseWidgets: widgets[index] };
  };

  const resolvedPath = useEmbeddedContent(data.id, p.displayPath?.value, layoutKey, (content) =>
    cells.flatMap((cell, i) =>
      applyDisplayLayout(copyFor(content, i), cell, instanceMacros[i], fit),
    ),
  );

  const hasChildren = (data.children?.length ?? 0) > 0;
  if (hasChildren || !inEditMode) return null;

  const label = resolvedPath ? "Loading…" : "No display selected";
  if (cells.length === 0) return <Placeholder label="No instances" />;
  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      {cells.map((cell, i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            left: cell.x - x,
            top: cell.y - y,
            width: cell.width,
            height: cell.height,
          }}
        >
          <Placeholder label={i === 0 ? label : `#${i + 1}`} />
        </div>
      ))}
    </div>
  );
};

export { DisplayRepeaterComp };

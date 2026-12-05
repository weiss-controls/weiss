// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import { memo, useMemo, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import WidgetRegistry from "@components/WidgetRegistry/WidgetRegistry";
import type { Widget } from "@src/types/widgets";
import type { PVData } from "@src/types/epicsWS";
import { usePVStore } from "@src/stores/pvStore";
import { widgetSubscriptionPVs } from "@src/utils/macros";
import { applyWidgetPVData } from "./widgetRenderUtils";

/**
 * Renders a single widget's content by subscribing only to the PV(s) that
 * widget actually uses.  React.memo + the per-PV Zustand selector guarantee
 * that this component re-renders only when:
 *   1. Its own PV data changes, or
 *   2. Its base widget object changes (widget config / grid-macro change), or
 *   3. postRuleMacros change (navigation or rule macros), or
 *   4. Its parent re-renders with new children (containers only).
 *
 * All other PV ticks in the system are invisible to this component.
 */
const LiveWidget = memo(function WidgetRenderItem({
  w,
  postRuleMacros,
  children,
}: {
  w: Widget;
  postRuleMacros: Record<string, string>;
  /** Rendered after the widget content */
  children?: ReactNode;
}) {
  const pvNames = useMemo(() => [...new Set(widgetSubscriptionPVs(w))], [w]);

  // Subscribe (from Zustand store) only to this widget's relevant PVs.
  // `useShallow` ensures re-render only when any selected value changes by reference.
  const relevantPvs = usePVStore(
    useShallow((state) => {
      if (!pvNames.length) return {};
      const result: Record<string, PVData> = {};
      for (const pv of pvNames) {
        const d = state.pvs[pv];
        if (d) result[pv] = d;
      }
      return result;
    }),
  );

  // Inject pvData + runtime macros + rule overrides.
  const mergedWidget = useMemo(
    () => applyWidgetPVData(w, relevantPvs, postRuleMacros),
    [w, relevantPvs, postRuleMacros],
  );

  if (mergedWidget.editableProperties.visible?.value === false) return null;
  const Comp = WidgetRegistry[w.widgetName]?.component;
  return (
    <>
      {Comp && <Comp data={mergedWidget} />}
      {children}
    </>
  );
});

export default LiveWidget;

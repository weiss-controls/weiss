// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import React, { useEffect, useMemo, useState } from "react";
import Box from "@mui/material/Box";
import Tabs from "@mui/material/Tabs";
import Tab from "@mui/material/Tab";
import type { TabEntry, WidgetUpdate } from "@src/types/widgets";
import { useEditorStore } from "@src/stores/editorStore";
import {
  applyDisplayLayout,
  macrosToKey,
  resolveEmbedMacros,
  type TargetBox,
} from "@components/Widgets/shared/embeddedContent";
import { useEmbeddedContent } from "@components/Widgets/shared/useEmbeddedContent";
import { COLORS } from "@src/constants/constants";

function normalizeTabs(raw: unknown): TabEntry[] {
  if (!Array.isArray(raw) || raw.length === 0)
    return [{ label: "Tab 1", displayPath: "", macros: {} }];
  return raw as TabEntry[];
}

const NavigationTabsComp: React.FC<WidgetUpdate> = ({ data }) => {
  const postRuleMacros = useEditorStore((s) => s.postRuleMacros);
  const p = data.editableProperties;

  const tabs = useMemo(() => normalizeTabs(p.tabs?.value), [p.tabs?.value]);
  const orientation = p.tabOrientation?.value ?? "horizontal";
  const isVertical = orientation === "vertical";
  const tabBarSize = isVertical ? 80 : 40;

  const x = p.x?.value ?? 0;
  const y = p.y?.value ?? 0;
  const width = p.width?.value ?? 100;
  const height = p.height?.value ?? 70;
  const fit = p.embedScaling?.value ?? true;

  const backgroundColor = p.backgroundColor?.value;
  const activeTabColor = p.activeTabColor?.value ?? COLORS.midDarkBlue;
  const textColor = p.textColor?.value;
  const fontSize = p.fontSize?.value;
  const fontFamily = p.fontFamily?.value;
  const fontBold = p.fontBold?.value;
  const fontItalic = p.fontItalic?.value;

  const [activeTab, setActiveTab] = useState(0);
  useEffect(() => {
    setActiveTab((prev) => Math.min(prev, tabs.length - 1));
  }, [tabs.length]);

  const activeEntry = tabs[activeTab];
  const contentBox: TargetBox = isVertical
    ? { x: x + tabBarSize, y, width: Math.max(width - tabBarSize, 0), height }
    : { x, y: y + tabBarSize, width, height: Math.max(height - tabBarSize, 0) };

  const inheritedMacros = data.inheritedMacros;
  const macros = useMemo(
    () => resolveEmbedMacros(activeEntry?.macros, postRuleMacros, inheritedMacros),
    [activeEntry?.macros, postRuleMacros, inheritedMacros],
  );
  const layoutKey = `${contentBox.x}|${contentBox.y}|${contentBox.width}|${contentBox.height}|${fit}|${macrosToKey(macros.effective)}`;

  // Only the active tab's content is loaded, as `data.children`.
  useEmbeddedContent(data.id, activeEntry?.displayPath, layoutKey, (content) =>
    applyDisplayLayout(content, contentBox, macros, fit),
  );

  return (
    <Box
      sx={{
        width: "100%",
        height: "100%",
        position: "relative",
        backgroundColor,
        borderRadius: p.borderRadius?.value,
        borderStyle: p.borderStyle?.value,
        borderWidth: p.borderWidth?.value,
        borderColor: p.borderColor?.value,
        boxSizing: "border-box",
      }}
    >
      <Box
        sx={{
          position: "absolute",
          top: 0,
          left: 0,
          ...(isVertical
            ? { width: tabBarSize, height: "100%", borderRight: 1 }
            : { height: tabBarSize, width: "100%", borderBottom: 1 }),
          borderColor: "divider",
        }}
      >
        <Tabs
          orientation={isVertical ? "vertical" : "horizontal"}
          variant="scrollable"
          scrollButtons={false}
          value={activeTab}
          onChange={(_, newValue: number) => setActiveTab(newValue)}
          sx={{
            width: "100%",
            height: "100%",
            minHeight: isVertical ? undefined : tabBarSize,
            "& .MuiTabs-indicator": { backgroundColor: activeTabColor },
            "& .MuiTab-root": {
              color: textColor,
              fontSize,
              fontFamily,
              fontWeight: fontBold ? "bold" : "normal",
              fontStyle: fontItalic ? "italic" : "normal",
              minHeight: isVertical ? undefined : tabBarSize,
            },
          }}
        >
          {tabs.map((tab, index) => (
            <Tab
              key={index}
              label={tab.label || `Tab ${index + 1}`}
              sx={{ textTransform: "none", "&.Mui-selected": { color: activeTabColor } }}
            />
          ))}
        </Tabs>
      </Box>
      {/* Active tab's content is injected as `data.children` and rendered separately by WidgetRenderer. */}
    </Box>
  );
};

export { NavigationTabsComp };

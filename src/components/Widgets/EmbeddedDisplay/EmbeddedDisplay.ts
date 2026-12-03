// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import { EmbeddedDisplayComp } from "./EmbeddedDisplayComp.tsx";
import { PROPERTY_SCHEMAS } from "@src/types/widgetProperties";
import type { WidgetDefinition } from "@src/types/widgets";
import ScreenshotMonitorIcon from "@mui/icons-material/ScreenshotMonitor";

export const EmbeddedDisplay: WidgetDefinition = {
  component: EmbeddedDisplayComp,
  widgetName: "EmbeddedDisplay",
  widgetIcon: ScreenshotMonitorIcon,
  widgetLabel: "Embedded Display",
  category: "Layout",
  defaultProperties: {
    alias: PROPERTY_SCHEMAS.alias,
    x: PROPERTY_SCHEMAS.x,
    y: PROPERTY_SCHEMAS.y,
    width: { ...PROPERTY_SCHEMAS.width, value: 300 },
    height: { ...PROPERTY_SCHEMAS.height, value: 210 },
    tooltip: { ...PROPERTY_SCHEMAS.tooltip, value: "" },
    visible: PROPERTY_SCHEMAS.visible,
    displayPath: PROPERTY_SCHEMAS.displayPath,
    macros: PROPERTY_SCHEMAS.macros,
    embedScaling: PROPERTY_SCHEMAS.embedScaling,
  },
};

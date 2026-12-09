// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import React, { useMemo, useRef } from "react";
import { Sketch, hexToHsva, rgbaStringToHsva, type HsvaColor } from "@uiw/react-color";
import { COLORS } from "@src/constants/constants";

let canvasCtx: CanvasRenderingContext2D | null = null;

/** Converts any CSS color (hex, rgb[a], hsl[a], named, transparent) to HSVA. */
function cssColorToHsva(css: string | undefined): HsvaColor | undefined {
  if (!css || !CSS.supports("color", css)) return undefined;
  canvasCtx ??= document.createElement("canvas").getContext("2d");
  if (!canvasCtx) return undefined;
  // The canvas normalizes the color to "#rrggbb" or "rgba(r, g, b, a)".
  canvasCtx.fillStyle = css;
  const normalized = canvasCtx.fillStyle;
  return normalized.startsWith("#") ? hexToHsva(normalized) : rgbaStringToHsva(normalized);
}

interface ColorPickerProps {
  color: string | undefined;
  onChange: (color: string) => void;
  format?: "rgba" | "hexa";
}

/**
 * Sketch picker that accepts any CSS color. Sketch only reads hex strings or HSVA objects and
 * otherwise shows its default color (#93BEE6).
 */
const ColorPicker: React.FC<ColorPickerProps> = ({ color, onChange, format = "rgba" }) => {
  const lastEmitted = useRef<string | undefined>(undefined);

  // Values the picker emitted itself are not fed back: the round trip through RGB loses the hue of
  // greys and would move the hue slider while dragging.
  const hsva = useMemo(
    () => (color === lastEmitted.current ? undefined : cssColorToHsva(color)),
    [color],
  );

  return (
    <Sketch
      color={hsva}
      presetColors={Object.values(COLORS)}
      onChange={(c) => {
        const { r, g, b, a } = c.rgba;
        const value = format === "hexa" ? c.hexa : `rgba(${r}, ${g}, ${b}, ${a})`;
        lastEmitted.current = value;
        onChange(value);
      }}
    />
  );
};

export default ColorPicker;

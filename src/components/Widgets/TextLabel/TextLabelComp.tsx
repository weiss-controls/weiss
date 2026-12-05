// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import React, { useState, useEffect, useRef } from "react";
import type { WidgetUpdate } from "@src/types/widgets";
import type { CSSProperties } from "@mui/material";
import { useUIStore } from "@src/stores/uiStore";
import { useEditorStore } from "@src/stores/editorStore";

const TextLabelComp: React.FC<WidgetUpdate> = ({ data }) => {
  const inEditMode = useUIStore((s) => s.inEditMode);
  const { updateWidgetProperties } = useEditorStore.getState();
  const p = data.editableProperties;

  const [editing, setEditing] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);

  // While editing, the browser owns the text node: React renders no children and the
  // label is read back from the DOM on input.
  useEffect(() => {
    const el = textRef.current;
    if (!editing || !el) return;
    el.textContent =
      useEditorStore.getState().widgetIdMap.get(data.id)?.editableProperties.label?.value ?? "";
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const { setTextEditingId } = useUIStore.getState();
    setTextEditingId(data.id);
    return () => {
      if (useUIStore.getState().textEditingId === data.id) setTextEditingId(null);
    };
  }, [editing, data.id]);

  const showEditableInput = inEditMode && editing;

  return (
    <div
      className="textInputWrapper"
      title={p.tooltip?.value ?? ""}
      style={{
        width: "100%",
        height: "100%",
        boxSizing: "border-box",
        display: "flex",
        alignItems:
          p.textVAlign?.value === "top"
            ? "flex-start"
            : p.textVAlign?.value === "bottom"
              ? "flex-end"
              : "center",
        backgroundColor: p.backgroundColor?.value,
        borderRadius: p.borderRadius?.value,
        borderStyle: p.borderStyle?.value,
        borderWidth: p.borderWidth?.value,
        borderColor: p.borderColor?.value,
        overflow: "hidden",
      }}
    >
      <div
        className="textLabelText"
        ref={textRef}
        tabIndex={showEditableInput ? 0 : -1}
        contentEditable={showEditableInput ? "plaintext-only" : false}
        suppressContentEditableWarning
        onMouseDown={(e) => {
          if (!showEditableInput) e.preventDefault();
        }}
        onDoubleClick={() => {
          if (inEditMode) setEditing(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onBlur={() => setEditing(false)}
        onInput={(e) => updateWidgetProperties(data.id, { label: e.currentTarget.innerText })}
        style={{
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
          width: "100%",
          maxHeight: "100%",
          overflow: "hidden",
          lineHeight: "normal",
          textAlign: (p.textHAlign?.value ?? "left") as CSSProperties["textAlign"],
          pointerEvents: inEditMode ? "auto" : "none",
          cursor: showEditableInput ? "text" : undefined,
          fontSize: p.fontSize?.value,
          fontFamily: p.fontFamily?.value,
          fontWeight: p.fontBold?.value ? "bold" : "normal",
          fontStyle: p.fontItalic?.value ? "italic" : "normal",
          textDecoration: p.fontUnderlined?.value ? "underline" : "none",
          color: p.textColor?.value,
          outline: "none",
        }}
      >
        {showEditableInput ? null : p.label?.value}
      </div>
    </div>
  );
};

export { TextLabelComp };

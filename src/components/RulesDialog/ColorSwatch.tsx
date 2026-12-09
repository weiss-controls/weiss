// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import React, { useState } from "react";
import { Box, Popover } from "@mui/material";
import { COLORS } from "@src/constants/constants";
import ColorPicker from "@components/ColorPicker/ColorPicker";

export interface ColorSwatchProps {
  value: string;
  onChange: (color: string) => void;
}

const ColorSwatch: React.FC<ColorSwatchProps> = ({ value, onChange }) => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [local, setLocal] = useState(value);

  const handleClose = () => {
    setAnchor(null);
    if (local !== value) onChange(local);
  };

  return (
    <>
      <Box
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{
          width: 28,
          height: 28,
          border: `1px solid ${COLORS.lightGray}`,
          borderRadius: "4px",
          backgroundColor: local,
          cursor: "pointer",
          flexShrink: 0,
        }}
      />
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={handleClose}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
      >
        <ColorPicker color={local} onChange={setLocal} />
      </Popover>
    </>
  );
};

export default ColorSwatch;

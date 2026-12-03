// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import type { PVData, PVValue } from "@src/types/epicsWS";

/** Prefix of a local constant: a value written in place of a PV name, never sent to epicsWS */
export const LOCAL_CONSTANT_PREFIX = "=";

export function isLocalConstant(name: string): boolean {
  return name.startsWith(LOCAL_CONSTANT_PREFIX);
}

/**
 * Value of a local constant (`=<value>`): a number, a JSON array of numbers (as a
 * `Float64Array`, like arrays received from epicsWS) or of strings, a quoted string, or else the
 * text itself. Undefined when empty or when a macro is left unresolved.
 */
export function parseLocalConstant(name: string): PVValue | undefined {
  const text = name.slice(LOCAL_CONSTANT_PREFIX.length).trim();
  if (!text || text.includes("$(")) return undefined;

  const num = Number(text);
  if (Number.isFinite(num)) return num;

  if (text.startsWith("[") || text.startsWith('"')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return text;
    }
    if (typeof parsed === "string") return parsed;
    if (Array.isArray(parsed)) {
      if (parsed.every((v) => typeof v === "number")) return Float64Array.from(parsed);
      if (parsed.every((v) => typeof v === "string")) return parsed;
    }
  }
  return text;
}

/** PV data served for a local constant, without alarm or metadata */
export function localConstantData(name: string): PVData | undefined {
  const value = parseLocalConstant(name);
  if (value === undefined) return undefined;
  const now = Date.now();
  return {
    pv: name,
    value,
    alarm: { severity: 0, status: 0, message: "" },
    timeStamp: {
      secondsPastEpoch: Math.floor(now / 1000),
      nanoseconds: (now % 1000) * 1e6,
      userTag: 0,
    },
  };
}

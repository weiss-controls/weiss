// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import { flattenWidgetTree } from "@src/stores/widgetHelpers";
import type { PVData } from "@src/types/epicsWS";
import type {
  PropertyKey,
  PropertyValue,
  Rule,
  Widget,
  WidgetProperties,
  WidgetProperty,
} from "@src/types/widgets";
import { evaluateRules } from "./ruleEngine";
import { collectRulePVNames } from "./ruleCompatibility";

const MACRO_TOKEN_PATTERN = /^\$\([^)]+\)$/;

function normalizeMacroKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return trimmed;
  return MACRO_TOKEN_PATTERN.test(trimmed) ? trimmed : `$(${trimmed})`;
}

function isConcreteMacroValue(value: string): boolean {
  return !value.includes("$(");
}

/** A macro token with no other token inside it: `$(NAME)` or `$(NAME=default)`. */
const INNERMOST_MACRO_PATTERN = /\$\(([^()$=]+)(?:=([^()$]*))?\)/g;

/** Caps the substitution passes when macros reference each other in a cycle. */
const MAX_MACRO_PASSES = 10;

/**
 * Substitute $(MACRO_NAME) patterns in a single string using a macros map.
 * Tokens are resolved innermost first, so nested names like `$(A_$(N))` and macro values that
 * contain macros are expanded. `$(NAME=default)` falls back to `default` when NAME is undefined.
 * Unresolved macros (no matching key and no default) are left as-is.
 */
export function substituteMacroInStr(str: string, macros: Record<string, string>): string {
  if (!str.includes("$(")) return str; // skip regex search if str has no macros at all
  let result = str;
  for (let pass = 0; pass < MAX_MACRO_PASSES; pass++) {
    const next = result.replace(
      INNERMOST_MACRO_PATTERN,
      (match, name: string, fallback: string | undefined) =>
        macros[`$(${name})`] ?? fallback ?? match,
    );
    if (next === result) break;
    result = next;
  }
  return result;
}

/**
 * Substitute $(MACRO_NAME) patterns in every value of a macro record (e.g. a
 * widget's own local macro table) against an outer macros map. Used both for
 * the "macros" property (embedded screens) and for resolving a linked
 * display's local macros against app-level global macros.
 */
export function resolveMacroRecord(
  record: Record<string, string>,
  macros: Record<string, string>,
): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    resolved[key] = substituteMacroInStr(value, macros);
  }
  return resolved;
}

/**
 * Build the forwarded navigation macro layer from the macros inherited from
 * earlier navigation steps and a clicked button's own macro map.
 *
 * - Inherited macros are forwarded by default.
 * - New button entries override duplicates when they resolve to concrete values.
 * - If a new value remains unresolved (e.g. "$(A)"), it does not clobber an
 *   already concrete value for that key.
 */
export function composeForwardNavigationMacros(
  inheritedMacros: Record<string, string>,
  buttonMacros: Record<string, string>,
): Record<string, string> {
  const forwarded: Record<string, string> = { ...inheritedMacros };

  for (const [rawKey, rawValue] of Object.entries(buttonMacros)) {
    const normalizedKey = normalizeMacroKey(rawKey);
    if (!normalizedKey) continue;

    const previousValue = forwarded[normalizedKey];
    const resolvedValue = substituteMacroInStr(rawValue, forwarded);
    const unresolvedIncoming = !isConcreteMacroValue(resolvedValue);
    const hadConcreteValue =
      typeof previousValue === "string" && isConcreteMacroValue(previousValue);

    if (unresolvedIncoming && hadConcreteValue) {
      continue;
    }

    forwarded[normalizedKey] = resolvedValue;
  }

  return forwarded;
}

/**
 * Build the built-in per-widget macro map from runtime PV data.
 * Keys follow the same $(NAME) convention as user macros so they flow
 * through substituteMacroInStr / substituteTextProps unchanged.
 * e.g.: $(pvname), $(pvdesc), $(pvvalue)
 *
 * @param substitutedPVName The widget's PV name after user macros are applied.
 * @param pvData            Resolved PV data for this widget (may be undefined).
 */
export function buildPVMacros(
  substitutedPVName: string | undefined,
  pvData: PVData | undefined,
): Record<string, string> {
  const macros: Record<string, string> = {};
  macros["$(pvname)"] = substitutedPVName ?? "Unknown PV name";
  macros["$(pvdesc)"] = pvData?.display?.description ?? "";
  macros["$(pvunits)"] = pvData?.display?.units ?? "";
  if (pvData?.value !== undefined)
    macros["$(pvvalue)"] =
      Array.isArray(pvData.value) || ArrayBuffer.isView(pvData.value)
        ? "pvvalue macro not supported for arrays"
        : String(pvData.value);
  else {
    macros["$(pvvalue)"] = "";
  }
  return macros;
}

/** Macros seen by one widget: the global macros plus its PV macros ($(pvname), ...). */
export function buildWidgetMacros(
  globalMacros: Record<string, string>,
  pvName: string | undefined,
  pvData: PVData | undefined,
): Record<string, string> {
  return { ...globalMacros, ...buildPVMacros(pvName, pvData) };
}

/**
 * Return a copy of the given properties with macros substituted in every
 * property whose selType is "text".  All other properties are returned
 * unchanged (same object references).
 */
export function substituteTextProps(
  props: WidgetProperties,
  macros: Record<string, string>,
): WidgetProperties {
  if (Object.keys(macros).length === 0) return props;

  const result: WidgetProperties = {};
  const resultRecord = result as Record<PropertyKey, WidgetProperty>;
  let changed = false;
  for (const key of Object.keys(props) as PropertyKey[]) {
    const prop = props[key];
    if (!prop) {
      continue;
    }
    if (key === "macros") {
      // Substitute possible macros in the macros values (e.g. embedded screens)
      const original = prop.value as Record<string, string>;
      const substituted = resolveMacroRecord(original, macros);
      const macrosChanged = Object.keys(original).some((k) => substituted[k] !== original[k]);
      resultRecord[key] = macrosChanged ? { ...prop, value: substituted } : prop;
      changed ||= macrosChanged;
    } else if (prop.selType === "text" && typeof prop.value === "string") {
      const substituted = substituteMacroInStr(prop.value, macros);
      if (substituted !== prop.value) {
        resultRecord[key] = { ...prop, value: substituted };
        changed = true;
      } else {
        resultRecord[key] = prop;
      }
    } else if (prop.selType === "strList" && Array.isArray(prop.value)) {
      const original = prop.value as string[];
      const substituted = original.map((s) => substituteMacroInStr(s, macros));
      if (substituted.some((s, i) => s !== original[i])) {
        resultRecord[key] = { ...prop, value: substituted };
        changed = true;
      } else {
        resultRecord[key] = prop;
      }
    } else {
      resultRecord[key] = prop;
    }
  }
  return changed ? result : props;
}

/** Rule value with macros substituted in a string or in the values of a macro record */
function substituteRuleValue(value: PropertyValue, macros: Record<string, string>): PropertyValue {
  if (typeof value === "string") return substituteMacroInStr(value, macros);
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const substituted = resolveMacroRecord(value, macros);
    return sameRecord(substituted, value) ? value : substituted;
  }
  return value;
}

/** Rule with macros substituted in its PV names and values; an unchanged rule keeps its reference. */
function substituteRuleMacros(rule: Rule, macros: Record<string, string>): Rule {
  let changed = false;
  const rulesets = rule.rulesets.map((ruleset) => {
    const conditions = ruleset.conditions.map((c) => {
      const pvName = substituteMacroInStr(c.pvName, macros);
      return pvName === c.pvName ? c : { ...c, pvName };
    });
    const pvNames = ruleset.pvNames.map((pv) => substituteMacroInStr(pv, macros));
    const value = substituteRuleValue(ruleset.value, macros);
    const unchanged =
      value === ruleset.value &&
      sameList(pvNames, ruleset.pvNames) &&
      conditions.every((c, i) => c === ruleset.conditions[i]);
    if (unchanged) return ruleset;
    changed = true;
    return { ...ruleset, conditions, pvNames, value };
  });
  return changed ? { ...rule, rulesets } : rule;
}

/**
 * Substitutes macros in a widget subtree (properties, rules, children), e.g. embedded content.
 * Unchanged widgets keep their reference.
 */
export function substituteMacrosInWidgetTree(
  widgets: Widget[],
  macros: Record<string, string>,
): Widget[] {
  if (Object.keys(macros).length === 0) return widgets;

  let anyChanged = false;
  const updatedWidgets = widgets.map((w) => {
    const editableProperties = substituteTextProps(w.editableProperties, macros);
    const rules = w.rules?.map((r) => substituteRuleMacros(r, macros));
    const rulesChanged = !!rules && rules.some((r, i) => r !== w.rules![i]);
    const children = w.children && substituteMacrosInWidgetTree(w.children, macros);

    if (editableProperties === w.editableProperties && !rulesChanged && children === w.children)
      return w;
    anyChanged = true;
    return { ...w, editableProperties, rules: rulesChanged ? rules : w.rules, children };
  });

  return anyChanged ? updatedWidgets : widgets;
}

/**
 * Evaluates the `globalMacros` rules of every widget in the tree (nested ones included) against
 * the current PV state and merges their values; later widgets win. Embedded widgets take part as
 * widgets of the screen that embeds them.
 */
export function collectRuleMacros(
  widgets: Widget[],
  pvState: Record<string, PVData>,
  screenMacros: Record<string, string>,
): Record<string, string> {
  let ruleMacros: Record<string, string> = {};
  for (const w of flattenWidgetTree(widgets)) {
    if (!w.rules?.some((r) => r.targetProperty === "globalMacros")) continue;
    const pvName = w.runtimePVName;
    const widgetMacros = buildWidgetMacros(
      screenMacros,
      pvName,
      pvName ? pvState[pvName] : undefined,
    );
    const { globalMacros } = evaluateRules(w.rules, pvState, widgetMacros);
    if (globalMacros && typeof globalMacros === "object") {
      ruleMacros = { ...ruleMacros, ...(globalMacros as Record<string, string>) };
    }
  }
  return ruleMacros;
}

/** Macro-resolved values of the widget's PV-valued properties (`isPV`), by property name */
function resolveAuxPVs(
  w: Widget,
  macros: Record<string, string>,
): Record<string, string> | undefined {
  let resolved: Record<string, string> | undefined;
  for (const [name, prop] of Object.entries(w.editableProperties ?? {})) {
    if (!prop?.isPV || typeof prop.value !== "string" || !prop.value) continue;
    resolved ??= {};
    resolved[name] = substituteMacroInStr(prop.value, macros);
  }
  return resolved;
}

function sameRecord(a: Record<string, string> | undefined, b: Record<string, string> | undefined) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

function sameList(a: string[] | undefined, b: string[] | undefined) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** PV names a rule reads (condition PVs) or can switch the widget to (`pvName`/`pvNames` values) */
function ruleSubscriptionPVs(rule: Rule): string[] {
  const pvs = collectRulePVNames(rule);
  for (const ruleset of rule.rulesets) {
    if (rule.targetProperty === "pvName" && typeof ruleset.value === "string") {
      pvs.push(ruleset.value);
    } else if (rule.targetProperty === "pvNames" && Array.isArray(ruleset.value)) {
      pvs.push(...ruleset.value.filter((pv): pv is string => typeof pv === "string"));
    }
  }
  return pvs;
}

/**
 * Macro-resolved PV names of the widget's rules. `$(pvname)` resolves to the widget's PV, as in
 * rule evaluation; without a widget PV it resolves to an empty name, which is skipped.
 */
function resolveRulePVs(
  w: Widget,
  macros: Record<string, string>,
  runtimePVName: string | undefined,
): string[] | undefined {
  if (!w.rules?.length) return undefined;
  const ruleMacros = { ...macros, "$(pvname)": runtimePVName ?? "" };
  const resolved = new Set<string>();
  for (const rule of w.rules) {
    for (const pv of ruleSubscriptionPVs(rule)) {
      const resolvedPV = substituteMacroInStr(pv, ruleMacros);
      if (resolvedPV) resolved.add(resolvedPV);
    }
  }
  return resolved.size > 0 ? [...resolved] : undefined;
}

/**
 * Stamps the macro-resolved PV names of a widget and its children (`runtimePVName`,
 * `runtimePVNames`, `runtimeAuxPVs`, `runtimeRulePVs`); unchanged widgets keep their reference.
 */
export function stampRuntimePVs(w: Widget, macros: Record<string, string>): Widget {
  const pvName = w.editableProperties?.pvName?.value;
  const pvNames = w.editableProperties?.pvNames?.value;

  const runtimePVName = pvName ? substituteMacroInStr(pvName, macros) : undefined;
  const runtimePVNames = pvNames?.map((name) => substituteMacroInStr(name, macros));
  const runtimeAuxPVs = resolveAuxPVs(w, macros);
  const runtimeRulePVs = resolveRulePVs(w, macros, runtimePVName);
  const children = w.children?.map((c) => stampRuntimePVs(c, macros));

  const pvNameUnchanged = runtimePVName === w.runtimePVName;
  const pvNamesUnchanged = sameList(runtimePVNames, w.runtimePVNames);
  const auxPVsUnchanged = sameRecord(runtimeAuxPVs, w.runtimeAuxPVs);
  const rulePVsUnchanged = sameList(runtimeRulePVs, w.runtimeRulePVs);
  const childrenUnchanged = !children || children.every((c, i) => c === w.children![i]);

  if (
    pvNameUnchanged &&
    pvNamesUnchanged &&
    auxPVsUnchanged &&
    rulePVsUnchanged &&
    childrenUnchanged
  )
    return w;

  return {
    ...w,
    ...(runtimePVName !== undefined ? { runtimePVName } : {}),
    ...(runtimePVNames !== undefined ? { runtimePVNames } : {}),
    ...(auxPVsUnchanged ? {} : { runtimeAuxPVs }),
    ...(rulePVsUnchanged ? {} : { runtimeRulePVs }),
    ...(children ? { children } : {}),
  };
}

/** Stamped PV names a widget needs data for, without its auxiliary PVs */
export function widgetSubscriptionPVs(w: Widget): string[] {
  return [
    ...(w.runtimePVName ? [w.runtimePVName] : []),
    ...(w.runtimePVNames ?? []),
    ...(w.runtimeRulePVs ?? []),
  ];
}

/** Deduplicated stamped PV names of the whole tree (see `stampRuntimePVs`), to subscribe to */
export function collectResolvedPVs(widgets: Widget[]): string[] {
  const pvSet = new Set<string>();
  for (const w of flattenWidgetTree(widgets)) {
    for (const pv of widgetSubscriptionPVs(w)) pvSet.add(pv);
    for (const pv of Object.values(w.runtimeAuxPVs ?? {})) pvSet.add(pv);
  }
  return [...pvSet];
}

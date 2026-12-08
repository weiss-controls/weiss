// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import ArchiverNavBar from "@components/ArchiverNavBar/ArchiverNavBar";
import "../App.css";
import ReactEChartsCore from "echarts-for-react/esm/core";
import { echarts, type ECOption } from "@src/utils/eChartsMinified";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { COLORS } from "@src/constants/constants";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import { useSearchParams } from "react-router-dom";
import Typography from "@mui/material/Typography";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import ToggleButton from "@mui/material/ToggleButton";
import PvSearchBox from "@src/components/PvSearchBox/PvSearchBox";
import Skeleton from "@mui/material/Skeleton";
import Checkbox from "@mui/material/Checkbox";
import FormControlLabel from "@mui/material/FormControlLabel";
import Box from "@mui/material/Box";
import ShowChartIcon from "@mui/icons-material/ShowChart";
import FiberManualRecordIcon from "@mui/icons-material/FiberManualRecord";

const MS_IN_MINUTE = 60000;
const GRID_SIDE_MARGIN = 60;
const GRID_TOP = 60;
const GRID_BOTTOM = 80;
// Space between stacked Y axes
const Y_AXIS_OFFSET = 70;
const LIVE_INTERVAL_MS = 2000;
// Each live query starts this much before the end of the previous one; repeated samples are dropped
// This ensures that no data is missed between consecutive live queries.
const LIVE_OVERLAP_MS = 1000;
// Square outline of the MUI SettingsOverscan icon: ECharts fits the path's bounding box into
// the toolbox item size, so a square path matches the size of the built-in icons
const AUTOSCALE_ICON = "path://M1 1h22v22H1zM12 5l-3 3h6zM12 19l-3-3h6zM5 12l3-3v6zM19 12l-3-3v6z";
// Control heights follow the viewport height, within these bounds
const FIELD_HEIGHT = "clamp(40px, 6vh, 50px)";
// Height of the fixed ArchiverNavBar
const NAV_BAR_HEIGHT = "56px";

interface ArchiverData {
  millis: number;
  val: number;
}

interface ArchiverPv {
  meta: {
    name: string;
    EGU: string;
  };
  data: ArchiverData[];
}

interface PlotPv {
  name: string;
  unit: string;
  points: [number, number][];
}

/** Query and time range of the data currently plotted */
interface LoadedRange {
  pvKey: string;
  start: string;
  end: string;
}

// datetime-local inputs use local time without a zone; the URL keeps UTC ISO strings
const toLocalInput = (iso: string) => {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * MS_IN_MINUTE)
    .toISOString()
    .slice(0, 19);
};

async function fetchArchiverData(
  pvNames: string[],
  from: string,
  to: string,
  fetchLatestMetadata: boolean,
): Promise<{ pvs: PlotPv[]; failed: string[] }> {
  const failed: string[] = [];
  const requests = pvNames.map(async (pvName) => {
    // TODO: evaluate using optimisation options, for now we just fetch the raw data
    const query = new URLSearchParams({ pv: pvName, from, to });
    if (fetchLatestMetadata) query.set("fetchLatestMetadata", "true");
    try {
      const response = await fetch(
        `${import.meta.env.VITE_EPICS_ARCHIVER_RETRIEVAL_URL}/data/getData.qw?${query}`,
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as ArchiverPv | ArchiverPv[];
      return [body].flat();
    } catch (err) {
      console.error(`Failed to fetch data for PV: ${pvName}`, err);
      failed.push(pvName);
      return [];
    }
  });

  const pvs = (await Promise.all(requests)).flat().map((pv): PlotPv => ({
    name: pv.meta.name,
    unit: pv.meta.EGU || "No EGU",
    points: pv.data.map((item) => [item.millis, item.val]),
  }));
  return { pvs, failed };
}

/** Appends the samples of `updates` newer than the last sample of each PV */
function appendSamples(current: PlotPv[], updates: PlotPv[]): PlotPv[] {
  let changed = false;
  const next = [...current];
  for (const update of updates) {
    const idx = next.findIndex((pv) => pv.name === update.name);
    if (idx === -1) {
      if (update.points.length > 0) {
        next.push(update);
        changed = true;
      }
      continue;
    }
    const pv = next[idx];
    const lastMillis = pv.points.at(-1)?.[0] ?? -Infinity;
    const fresh = update.points.filter(([millis]) => millis > lastMillis);
    if (fresh.length > 0) {
      next[idx] = { ...pv, points: pv.points.concat(fresh) };
      changed = true;
    }
  }
  return changed ? next : current;
}

function PlotPlaceholder({ title, detail }: { title: string; detail: string }) {
  return (
    <Box
      sx={{
        flex: "1 1 0",
        minHeight: 0,
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: "2vh",
      }}
    >
      <Stack
        spacing={1}
        sx={{
          alignItems: "center",
          px: "4vw",
          py: "4vh",
          border: "2px dashed",
          borderColor: "divider",
          borderRadius: 2,
          color: "text.secondary",
        }}
      >
        <ShowChartIcon sx={{ fontSize: "clamp(32px, 8vh, 64px)", opacity: 0.5 }} />
        <Typography variant="h6">{title}</Typography>
        <Typography variant="body2">{detail}</Typography>
      </Stack>
    </Box>
  );
}

export default function Archiver() {
  const now = new Date();
  const defaultStart = new Date(now.getTime() - 5 * MS_IN_MINUTE).toISOString();

  const [selectedTimePreset, setSelectedTimePreset] = useState("5");
  const [searchParams, setSearchParams] = useSearchParams({
    start: defaultStart,
    end: now.toISOString(),
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isLive, setIsLive] = useState(false);
  const [isAutoscale, setIsAutoscale] = useState(true);
  const [data, setData] = useState<PlotPv[] | null>(null);
  const [failedPvs, setFailedPvs] = useState<string[]>([]);
  const loadedRange = useRef<LoadedRange | null>(null);

  const timeRangeStart = searchParams.get("start") ?? defaultStart;
  const timeRangeEnd = searchParams.get("end") ?? now.toISOString();
  const isRangeValid = Date.parse(timeRangeStart) < Date.parse(timeRangeEnd);
  const pvNames = searchParams.getAll("pv");
  const hasData = !!data?.some((pv) => pv.points.length > 0);

  const updatePvs = (_: unknown, newPvs: string[]) => {
    setSearchParams((sp) => {
      const next = new URLSearchParams(sp);
      next.delete("pv");
      newPvs.forEach((pv) => next.append("pv", pv));
      return next;
    });
  };

  const updateTimeRangeFromPreset = (_: unknown, timePreset: string) => {
    // TODO: this can be converted to use the new Temporal API
    // once widespread support is available

    setSelectedTimePreset(timePreset);
    if (timePreset === "YTD") {
      const start = new Date(now.getFullYear(), 0, 1);
      setSearchParams((sp) => {
        sp.set("start", start.toISOString());
        sp.set("end", now.toISOString());
        return sp;
      });
    } else {
      const timeInPastInMinutes = Number(timePreset);
      setSearchParams((sp) => {
        sp.set("start", new Date(now.getTime() - timeInPastInMinutes * MS_IN_MINUTE).toISOString());
        sp.set("end", now.toISOString());
        return sp;
      });
    }
  };

  const updateTimeRange = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    key: "start" | "end",
  ) => {
    const time = new Date(e.target.value);
    if (isNaN(time.getTime())) return;
    setSelectedTimePreset("");
    setSearchParams((sp) => {
      sp.set(key, time.toISOString());
      return sp;
    });
  };

  const pvNamesKey = pvNames.join("\n");
  useEffect(() => {
    if (!isRangeValid || !pvNamesKey) return;
    // Live updates move the end of the URL range to data already loaded
    const loaded = loadedRange.current;
    if (
      loaded?.pvKey === pvNamesKey &&
      loaded.start === timeRangeStart &&
      loaded.end === timeRangeEnd
    ) {
      return;
    }
    let cancelled = false;

    const fetchData = async () => {
      setIsLoading(true);
      const { pvs, failed } = await fetchArchiverData(
        pvNamesKey.split("\n"),
        timeRangeStart,
        timeRangeEnd,
        true,
      );
      if (cancelled) return;
      loadedRange.current = { pvKey: pvNamesKey, start: timeRangeStart, end: timeRangeEnd };
      setData(pvs);
      setFailedPvs(failed);
      setIsLoading(false);
    };

    void fetchData();
    return () => {
      cancelled = true;
    };
  }, [isRangeValid, pvNamesKey, timeRangeStart, timeRangeEnd]);

  useEffect(() => {
    if (!isLive || isLoading || !pvNamesKey) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      const loaded = loadedRange.current;
      if (loaded?.pvKey === pvNamesKey && loaded.start === timeRangeStart) {
        const to = new Date().toISOString();
        const from = new Date(Date.parse(loaded.end) - LIVE_OVERLAP_MS).toISOString();
        const { pvs } = await fetchArchiverData(pvNamesKey.split("\n"), from, to, false);
        if (cancelled) return;
        loadedRange.current = { ...loaded, end: to };
        setData((current) => appendSamples(current ?? [], pvs));
        setSearchParams(
          (sp) => {
            sp.set("end", to);
            return sp;
          },
          { replace: true },
        );
      }
      if (!cancelled) timer = setTimeout(() => void poll(), LIVE_INTERVAL_MS);
    };

    timer = setTimeout(() => void poll(), LIVE_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isLive, isLoading, pvNamesKey, timeRangeStart, setSearchParams]);

  const option = useMemo<ECOption>(() => {
    const pvs = data ?? [];
    const units = [...new Set(pvs.map((pv) => pv.unit))];
    const yAxisIndices = units.map((_, idx) => idx);
    const series: ECOption["series"] = pvs.map((pv) => ({
      data: pv.points,
      type: "line",
      yAxisIndex: units.indexOf(pv.unit),
      // hold each value until the next one
      step: "end",
      showSymbol: false,
      // Simplifies drawing only when there are more points than pixels; the data is not changed
      sampling: "lttb",
      name: `${pv.name} [${pv.unit}]`,
    }));

    const yAxis: ECOption["yAxis"] = units.map((unit, idx) => ({
      type: "value",
      name: unit,
      // Fits the range to the data; without it the axis always includes zero
      scale: isAutoscale,
      position: "left",
      offset: idx * Y_AXIS_OFFSET,
      // Ticks follow the first axis, which alone draws the grid lines
      alignTicks: idx > 0,
      axisLine: { show: true, lineStyle: { color: COLORS.lightGray } },
      nameTextStyle: { color: COLORS.lightGray },
      axisLabel: { color: COLORS.lightGray },
      splitLine: { show: idx === 0, lineStyle: { color: COLORS.gridLineColor } },
    }));

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "cross" },
      },
      legend: {
        show: true,
        type: "scroll",
        top: 10,
        left: 80,
        right: 170, // space for the toolbox
      },
      grid: {
        left: GRID_SIDE_MARGIN + Math.max(units.length - 1, 0) * Y_AXIS_OFFSET,
        right: GRID_SIDE_MARGIN,
        top: GRID_TOP,
        bottom: GRID_BOTTOM,
      },
      toolbox: {
        feature: {
          // Custom toolbox features must be named "my*"
          myAutoscale: {
            show: true,
            title: isAutoscale ? "Autoscale: on" : "Autoscale: off",
            icon: AUTOSCALE_ICON,
            iconStyle: { borderColor: isAutoscale ? COLORS.highlighted : COLORS.midGray },
            onclick: () => setIsAutoscale((autoscale) => !autoscale),
          },
          restore: {},
          dataView: {
            show: true,
            readOnly: true,
          },
          saveAsImage: { name: `archiver_${timeRangeStart}_${timeRangeEnd}` },
          // Y zoom is only offered with autoscale off
          dataZoom: { yAxisIndex: isAutoscale ? "none" : undefined },
        },
      },
      xAxis: {
        type: "time",
        name: "Time",
        nameTextStyle: { color: COLORS.lightGray },
        axisLabel: { color: COLORS.lightGray },
        splitLine: { show: false },
      },
      yAxis,
      series,
      // Ids keep the zoom state of the X zooms when the Y zooms are added or removed
      dataZoom: [
        {
          id: "xSlider",
          type: "slider",
          xAxisIndex: 0,
          showDetail: true,
          height: 25,
          bottom: 20,
        },
        { id: "xInside", type: "inside", xAxisIndex: 0 },
        // Y zooms do not filter samples out, which would break the lines at the zoom edges
        ...(isAutoscale
          ? []
          : [
              {
                id: "ySlider",
                type: "slider" as const,
                yAxisIndex: yAxisIndices,
                filterMode: "none" as const,
                showDetail: false,
                width: 20,
                right: 20,
                top: GRID_TOP,
                bottom: GRID_BOTTOM,
              },
              {
                id: "yInside",
                type: "inside" as const,
                yAxisIndex: yAxisIndices,
                filterMode: "none" as const,
              },
            ]),
      ],
      animation: false,
    };
  }, [data, isAutoscale, timeRangeStart, timeRangeEnd]);

  return (
    <div className="app">
      <div className="appBar">
        <ArchiverNavBar />
      </div>

      <Stack
        direction="column"
        sx={{
          flex: "1 1 0",
          minHeight: 0,
          overflow: "hidden",
          pt: `calc(${NAV_BAR_HEIGHT} + 4vh)`,
          gap: "1vh",
        }}
      >
        <Stack
          direction="row"
          useFlexGap
          sx={{
            width: "100%",
            boxSizing: "border-box",
            px: 2,
            gap: 2,
            flexWrap: "wrap",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <ToggleButtonGroup
            value={selectedTimePreset}
            exclusive
            onChange={updateTimeRangeFromPreset}
            aria-label="Time Range Preset"
            size="small"
            sx={{
              flex: "4 1 0",
              minWidth: 420,
              height: FIELD_HEIGHT,
              "& .MuiToggleButtonGroup-grouped": {
                flex: "1 1 0",
                minWidth: 0,
                px: 0.5,
                textTransform: "none",
              },
            }}
          >
            <ToggleButton value="0.5">30s</ToggleButton>
            <ToggleButton value="1">1m</ToggleButton>
            <ToggleButton value="5">5m</ToggleButton>
            <ToggleButton value="15">15m</ToggleButton>
            <ToggleButton value="30">30m</ToggleButton>
            <ToggleButton value="60">1h</ToggleButton>
            <ToggleButton value="360">6h</ToggleButton>
            <ToggleButton value="1440">1d</ToggleButton>
            <ToggleButton value="10080">1w</ToggleButton>
            <ToggleButton value="20160">2w</ToggleButton>
            <ToggleButton value="43830">1M</ToggleButton>
            <ToggleButton value="262980">6M</ToggleButton>
            <ToggleButton value="YTD">YTD</ToggleButton>
          </ToggleButtonGroup>
          <ToggleButton
            value="live"
            selected={isLive}
            onChange={() => setIsLive((live) => !live)}
            size="small"
            sx={{ height: FIELD_HEIGHT, px: 2, gap: 1, textTransform: "none" }}
          >
            <FiberManualRecordIcon
              fontSize="small"
              sx={{ color: isLive ? "error.main" : "text.disabled" }}
            />
            Live
          </ToggleButton>
          <TextField
            label="Start"
            type="datetime-local"
            onChange={(e) => updateTimeRange(e, "start")}
            error={!isRangeValid}
            sx={{ flex: "1.5 1 0", minWidth: 210 }}
            slotProps={{
              htmlInput: {
                style: { height: FIELD_HEIGHT, padding: "0 10px" },
                step: 1,
                max: toLocalInput(timeRangeEnd),
              },
              inputLabel: { shrink: true },
            }}
            value={toLocalInput(timeRangeStart)}
          />
          <TextField
            label={isLive ? "End (live)" : "End"}
            type="datetime-local"
            onChange={(e) => updateTimeRange(e, "end")}
            error={!isRangeValid}
            disabled={isLive}
            sx={{ flex: "1.5 1 0", minWidth: 210 }}
            slotProps={{
              htmlInput: {
                style: { height: FIELD_HEIGHT, padding: "0 10px" },
                step: 1,
                min: toLocalInput(timeRangeStart),
                max: toLocalInput(now.toISOString()),
              },
              inputLabel: { shrink: true },
            }}
            value={toLocalInput(timeRangeEnd)}
          />
          <PvSearchBox
            onChange={updatePvs}
            value={pvNames}
            sx={{
              flex: "4 1 0",
              minWidth: 210,
              "& .MuiOutlinedInput-root": { minHeight: FIELD_HEIGHT, py: 0 },
            }}
          />
          {/* Disabled until we figure out how to actually use this properly... */}
          <FormControlLabel label="Optimise" disabled control={<Checkbox />} />
        </Stack>
        {pvNames.length === 0 ? (
          <PlotPlaceholder title="No data to display" detail="Select one or more PVs above" />
        ) : !isRangeValid ? (
          <PlotPlaceholder
            title="Invalid time range"
            detail="The end time must be after the start time"
          />
        ) : isLoading ? (
          <Skeleton
            variant="rounded"
            width="80%"
            sx={{ flex: "1 1 0", minHeight: 0, height: "auto", alignSelf: "center", mb: "2vh" }}
          />
        ) : hasData ? (
          <ReactEChartsCore
            style={{ width: "100%", flex: "1 1 0", minHeight: 0 }}
            echarts={echarts}
            option={option}
            // Removes the Y zooms from the chart when autoscale is turned on
            replaceMerge={["dataZoom"]}
          />
        ) : (
          <PlotPlaceholder
            title="No archived data"
            detail={
              failedPvs.length > 0
                ? `Failed to load: ${failedPvs.join(", ")}`
                : "The archiver returned no samples for the selected PVs in this time range"
            }
          />
        )}
      </Stack>
    </div>
  );
}

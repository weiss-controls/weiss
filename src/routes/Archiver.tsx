// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import ArchiverNavBar from "@components/ArchiverNavBar/ArchiverNavBar";
import "../App.css";
import ReactEChartsCore from "echarts-for-react/esm/core";
import { echarts, type ECOption } from "@src/utils/eChartsMinified";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import type { ECharts } from "echarts/core";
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
import LinearProgress from "@mui/material/LinearProgress";

// "Scale" icon by Solar Icons (https://www.figma.com/community/file/1166831539721848736),
// CC Attribution license, from https://www.svgrepo.com/svg/529184/scale/
const AUTOSCALE_ICON =
  "path://M2.00024 11.9994C2.00024 16.7135 2.00024 19.0705 3.46471 20.535C4.92918 21.9994 7.2862 21.9994 12.0002 21.9994C16.7143 21.9994 19.0713 21.9994 20.5358 20.535C21.8928 19.1779 21.9924 17.0545 21.9997 12.9994M11.0002 2C6.94518 2.0073 4.82174 2.10686 3.46471 3.46389C2.64814 4.28046 2.28688 5.37454 2.12705 7M13 11L22 2M22 2H16.6562M22 2V7.34375M21 3L12 12M12 12H16M12 12V8";
// Icon of the built-in ECharts restore feature
const RESET_ZOOM_ICON =
  "path://M3.8,33.4 M47,18.9h9.8V8.7 M56.3,20.1 C52.1,9,40.5,0.6,26.8,2.1C12.6,3.7,1.6,16.2,2.1,30.6 M13,41.1H3.1v10.2 M3.7,39.9c4.2,11.1,15.8,19.5,29.5,18 c14.2-1.6,25.2-14.1,24.7-28.5";
const MS_IN_MINUTE = 60000;
const MS_IN_DAY = 24 * 60 * MS_IN_MINUTE;
const GRID_SIDE_MARGIN = 60;
const GRID_TOP = 60;
const GRID_BOTTOM = 50;
const MULTI_Y_OFFSET = 70;
const LIVE_OVERLAP_MS = 500; // Small overlap to avoid missing data between consecutive live queries.
const FIELD_HEIGHT = "clamp(40px, 6vh, 50px)";
const NAV_BAR_HEIGHT = "56px";
const AXIS_MIN = Date.UTC(1990, 0, 1); // Min data axis can be panned to
const MIN_VIEW_SPAN_MS = 1000;
const LIVE_UPDATE_MS = 2000;
const LIVE_NOW_TOLERANCE_MS = 2 * LIVE_UPDATE_MS; // Tolerance to consider "now" is visible on the plot
const VIEW_COMMIT_DELAY_MS = 300;
const X_ZOOM_ID = "xInside";
const Y_SLIDER_ID = "ySlider";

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

/** Time range in ms */
interface TimeRange {
  start: number;
  end: number;
}

interface PvRange extends TimeRange {
  pvKey: string;
}

interface DataZoomState {
  id?: string;
  startValue?: number;
  endValue?: number;
}

function readChartView(chart: ECharts): TimeRange | null {
  const zooms = chart.getOption().dataZoom as DataZoomState[] | undefined;
  const zoom = zooms?.find((z) => z.id === X_ZOOM_ID);
  if (zoom?.startValue == null || zoom.endValue == null) return null;
  return { start: zoom.startValue, end: zoom.endValue };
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

/** Merges new data with content older than the first or newer than the last sample of each PV */
function mergeSamples(current: PlotPv[], updates: PlotPv[]): PlotPv[] {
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
    if (pv.points.length === 0) {
      if (update.points.length > 0) {
        next[idx] = { ...pv, points: update.points };
        changed = true;
      }
      continue;
    }
    const firstMillis = pv.points[0][0];
    const lastMillis = pv.points[pv.points.length - 1][0];
    const older = update.points.filter(([millis]) => millis < firstMillis);
    const newer = update.points.filter(([millis]) => millis > lastMillis);
    if (older.length > 0 || newer.length > 0) {
      next[idx] = { ...pv, points: older.concat(pv.points, newer) };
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
  const [isLoadingNewPvs, setIsLoadingNewPvs] = useState(true);
  const [isLive, setIsLive] = useState(false);
  const [isAutoscale, setIsAutoscale] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  // Incremented to run the fetch effect again for the same view, e.g. by live mode to fetch up to now
  const [fetchTrigger, setFetchTrigger] = useState(0);
  const [data, setData] = useState<PlotPv[] | null>(null);
  const [failedPvs, setFailedPvs] = useState<string[]>([]);
  const loadedRange = useRef<PvRange | null>(null);
  const requestQueue = useRef<Promise<void>>(Promise.resolve());
  const latestRequest = useRef<PvRange | null>(null);
  const fetchesInFlight = useRef(0);
  const readyChart = useRef<ECharts | null>(null);
  const [chartReadyCount, setChartReadyCount] = useState(0);
  const shownView = useRef<TimeRange | null>(null);
  const isPointerDown = useRef(false);
  const hasUncommittedZoom = useRef(false);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const commitChartView = useRef<(() => void) | null>(null);

  const timeRangeStart = searchParams.get("start") ?? defaultStart;
  const timeRangeEnd = searchParams.get("end") ?? now.toISOString();
  const viewStart = Date.parse(timeRangeStart);
  const viewEnd = Date.parse(timeRangeEnd);
  const isRangeValid = viewStart < viewEnd;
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

  const updateTimeRangeFromPreset = (_: unknown, timePreset: string | null) => {
    // TODO: this can be converted to use the new Temporal API
    // once widespread support is available

    // Clicking the selected preset again deselects it
    if (timePreset === null) return;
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
    const request: PvRange = { pvKey: pvNamesKey, start: viewStart, end: viewEnd };
    latestRequest.current = request;

    const trackFetch = async <T,>(promise: Promise<T>) => {
      fetchesInFlight.current += 1;
      setIsFetching(true);
      try {
        return await promise;
      } finally {
        fetchesInFlight.current -= 1;
        setIsFetching(fetchesInFlight.current > 0);
      }
    };

    const loadMissingData = async () => {
      if (latestRequest.current !== request) return;
      const pvList = request.pvKey.split("\n");
      // Nothing after now is archived yet
      const end = Math.min(request.end, Date.now());
      if (end <= request.start) return;
      const loaded = loadedRange.current;

      if (loaded?.pvKey === request.pvKey && request.start <= loaded.end && end >= loaded.start) {
        const missingRanges: [number, number][] = [];
        if (request.start < loaded.start) missingRanges.push([request.start, loaded.start]);
        if (end > loaded.end) missingRanges.push([loaded.end - LIVE_OVERLAP_MS, end]);
        if (missingRanges.length === 0) return;
        const results = await trackFetch(
          Promise.all(
            missingRanges.map(([from, to]) =>
              fetchArchiverData(
                pvList,
                new Date(from).toISOString(),
                new Date(to).toISOString(),
                false,
              ),
            ),
          ),
        );
        loadedRange.current = {
          pvKey: request.pvKey,
          start: Math.min(request.start, loaded.start),
          end: Math.max(end, loaded.end),
        };
        setData((current) =>
          results.reduce((merged, { pvs }) => mergeSamples(merged, pvs), current ?? []),
        );
        return;
      }

      const isNewQuery = loaded?.pvKey !== request.pvKey;
      if (isNewQuery) setIsLoadingNewPvs(true);
      const { pvs, failed } = await trackFetch(
        fetchArchiverData(
          pvList,
          new Date(request.start).toISOString(),
          new Date(end).toISOString(),
          true,
        ),
      );
      loadedRange.current = { pvKey: request.pvKey, start: request.start, end };
      setData(pvs);
      setFailedPvs(failed);
      if (isNewQuery) setIsLoadingNewPvs(false);
    };

    requestQueue.current = requestQueue.current.then(loadMissingData);
  }, [isRangeValid, pvNamesKey, viewStart, viewEnd, fetchTrigger]);

  useEffect(() => {
    if (!isLive || !pvNamesKey) return;
    const timer = setInterval(() => {
      if (fetchesInFlight.current > 0) return;
      const nowMillis = Date.now();
      // Avoid updating while user interacts with it
      if (viewEnd >= nowMillis || isPointerDown.current || hasUncommittedZoom.current) {
        setFetchTrigger((count) => count + 1);
        return;
      }
      setSearchParams(
        (sp) => {
          sp.set("end", new Date(nowMillis).toISOString());
          return sp;
        },
        { replace: true },
      );
    }, LIVE_UPDATE_MS);
    return () => clearInterval(timer);
  }, [isLive, pvNamesKey, viewEnd, setSearchParams]);

  const toggleLive = () => {
    if (isLive) {
      setIsLive(false);
      return;
    }
    const nowMillis = Date.now();
    const span = isRangeValid ? viewEnd - viewStart : 5 * MS_IN_MINUTE;
    setIsLive(true);
    setSelectedTimePreset("");
    setSearchParams((sp) => {
      sp.set("start", new Date(nowMillis - span).toISOString());
      sp.set("end", new Date(nowMillis).toISOString());
      return sp;
    });
  };

  const getReadyChart = () => {
    const chart = readyChart.current;
    return chart && !chart.isDisposed() ? chart : null;
  };

  // Shows the URL range in the chart, unless the chart set it
  useEffect(() => {
    const chart = getReadyChart();
    if (!chart || !isRangeValid) return;
    if (shownView.current?.start === viewStart && shownView.current.end === viewEnd) return;
    shownView.current = { start: viewStart, end: viewEnd };
    chart.dispatchAction(
      { type: "dataZoom", dataZoomId: X_ZOOM_ID, startValue: viewStart, endValue: viewEnd },
      { silent: true },
    );
  }, [viewStart, viewEnd, isRangeValid, chartReadyCount]);

  // Writes the view of the chart to the URL, which fetches the data missing from it
  useEffect(() => {
    commitChartView.current = () => {
      const chart = getReadyChart();
      const view = chart && readChartView(chart);
      if (!view) return;
      const start = Math.round(view.start);
      const end = Math.round(view.end);
      shownView.current = { start, end };
      if (start === viewStart && end === viewEnd) return;
      setSelectedTimePreset("");
      setSearchParams(
        (sp) => {
          sp.set("start", new Date(start).toISOString());
          sp.set("end", new Date(end).toISOString());
          return sp;
        },
        { replace: true },
      );
    };
  });

  const scheduleViewCommit = () => {
    clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => {
      hasUncommittedZoom.current = false;
      commitChartView.current?.();
    }, VIEW_COMMIT_DELAY_MS);
  };

  useEffect(() => {
    const onPointerUp = () => {
      if (!isPointerDown.current) return;
      isPointerDown.current = false;
      if (hasUncommittedZoom.current) scheduleViewCommit();
    };
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointerup", onPointerUp);
      clearTimeout(commitTimer.current);
    };
  }, []);

  /** Returns the view of the chart, after keeping a widened view within the loaded data */
  const limitZoomOut = () => {
    const chart = getReadyChart();
    const view = chart && readChartView(chart);
    if (!view) return null;
    const loaded = loadedRange.current;
    const previous = shownView.current;
    if (!loaded || !previous || view.end - view.start <= previous.end - previous.start) return view;
    const start = Math.max(view.start, Math.min(loaded.start, previous.start));
    const end = Math.min(view.end, Math.max(loaded.end, previous.end));
    if (start !== view.start || end !== view.end) {
      chart.dispatchAction(
        { type: "dataZoom", dataZoomId: X_ZOOM_ID, startValue: start, endValue: end },
        { silent: true },
      );
    }
    return { start, end };
  };

  const chartEvents = useMemo(
    () => ({
      datazoom: () => {
        const view = limitZoomOut();
        // Live mode stops when now leaves the view
        if (view && view.end < Date.now() - LIVE_NOW_TOLERANCE_MS) setIsLive(false);
        hasUncommittedZoom.current = true;
        if (!isPointerDown.current) scheduleViewCommit();
      },
    }),
    [],
  );

  const onChartReady = (chart: ECharts) => {
    readyChart.current = chart;
    shownView.current = null;
    chart.getZr().on("mousedown", () => {
      isPointerDown.current = true;
    });
    setChartReadyCount((count) => count + 1);
  };

  // Moves only once a day, so the zoom window keeps its place when it changes
  const axisMax = (Math.floor(Math.max(now.getTime(), viewEnd) / MS_IN_DAY) + 2) * MS_IN_DAY;

  const option = useMemo<ECOption>(() => {
    const pvs = data ?? [];
    const units = [...new Set(pvs.map((pv) => pv.unit))];
    const yAxisIndices = units.map((_, idx) => idx);
    const series: ECOption["series"] = pvs.map((pv) => ({
      data: pv.points,
      type: "line",
      yAxisIndex: units.indexOf(pv.unit),
      step: "end",
      showSymbol: false,
      // Simplifies drawing when there are more points than pixels (no change to data itself)
      sampling: "minmax",
      name: `${pv.name} [${pv.unit}]`,
    }));

    const yAxis: ECOption["yAxis"] = units.map((unit, idx) => ({
      type: "value",
      name: unit,
      scale: isAutoscale,
      position: "left",
      offset: idx * MULTI_Y_OFFSET,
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
        left: GRID_SIDE_MARGIN + Math.max(units.length - 1, 0) * MULTI_Y_OFFSET,
        right: GRID_SIDE_MARGIN,
        top: GRID_TOP,
        bottom: GRID_BOTTOM,
      },
      toolbox: {
        feature: {
          myAutoscale: {
            show: true,
            title: isAutoscale ? "Autoscale: on" : "Autoscale: off",
            icon: AUTOSCALE_ICON,
            iconStyle: { borderColor: isAutoscale ? COLORS.highlighted : COLORS.midGray },
            onclick: () => setIsAutoscale((autoscale) => !autoscale),
          },
          // Replaces the built-in restore, which would zoom out to the whole axis pan range
          myResetZoom: {
            show: true,
            title: "Reset view",
            icon: RESET_ZOOM_ICON,
            onclick: () => {
              const loaded = loadedRange.current;
              if (!loaded) return;
              getReadyChart()?.dispatchAction({
                type: "dataZoom",
                batch: [
                  { dataZoomId: X_ZOOM_ID, startValue: loaded.start, endValue: loaded.end },
                  ...(isAutoscale ? [] : [{ dataZoomId: Y_SLIDER_ID, start: 0, end: 100 }]),
                ],
              });
            },
          },
          dataView: {
            show: true,
            readOnly: true,
          },
          saveAsImage: {},
          dataZoom: { yAxisIndex: isAutoscale ? "none" : undefined },
        },
      },
      xAxis: {
        type: "time",
        name: "Time",
        min: AXIS_MIN,
        max: axisMax,
        nameTextStyle: { color: COLORS.lightGray },
        axisLabel: { color: COLORS.lightGray },
        splitLine: { show: false },
      },
      yAxis,
      series,
      dataZoom: [
        {
          id: X_ZOOM_ID,
          type: "inside",
          xAxisIndex: 0,
          minValueSpan: MIN_VIEW_SPAN_MS,
        },
        ...(isAutoscale
          ? []
          : [
              {
                id: Y_SLIDER_ID,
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
  }, [data, isAutoscale, axisMax]);

  // Set apart from the option, which would otherwise pass all the data again on each view change
  useEffect(() => {
    getReadyChart()?.setOption({
      toolbox: { feature: { saveAsImage: { name: `archiver_${timeRangeStart}_${timeRangeEnd}` } } },
    });
  }, [timeRangeStart, timeRangeEnd, chartReadyCount]);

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
            <ToggleButton value="2880">2d</ToggleButton>
            <ToggleButton value="10080">1w</ToggleButton>
            <ToggleButton value="20160">2w</ToggleButton>
            <ToggleButton value="43830">1M</ToggleButton>
            <ToggleButton value="262980">6M</ToggleButton>
            <ToggleButton value="YTD">YTD</ToggleButton>
          </ToggleButtonGroup>
          <ToggleButton
            value="live"
            selected={isLive}
            onChange={toggleLive}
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
            label={isLive ? "Now (live)" : "End"}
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
        ) : isLoadingNewPvs ? (
          <Skeleton
            variant="rounded"
            width="80%"
            sx={{ flex: "1 1 0", minHeight: 0, height: "auto", alignSelf: "center", mb: "2vh" }}
          />
        ) : hasData ? (
          <>
            <Box sx={{ height: 4, px: 2 }}>{isFetching && <LinearProgress />}</Box>
            <ReactEChartsCore
              style={{ width: "100%", flex: "1 1 0", minHeight: 0 }}
              echarts={echarts}
              option={option}
              replaceMerge={["dataZoom"]}
              onEvents={chartEvents}
              onChartReady={onChartReady}
            />
          </>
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

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import ArchiverNavBar from "@components/ArchiverNavBar/ArchiverNavBar";
import "../App.css";
import ReactEChartsCore from "echarts-for-react/esm/core";
import { echarts, type ECOption } from "@src/utils/eChartsMinified";
import { useEffect, useMemo, useState, type ChangeEvent } from "react";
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

const MS_IN_MINUTE = 60000;
const GRID_SIDE_MARGIN = 60;
// Space between stacked Y axes
const Y_AXIS_OFFSET = 70;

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

// datetime-local inputs use local time without a zone; the URL keeps UTC ISO strings
const toLocalInput = (iso: string) => {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * MS_IN_MINUTE)
    .toISOString()
    .slice(0, 19);
};

function PlotPlaceholder({ title, detail }: { title: string; detail: string }) {
  return (
    <Box
      sx={{
        flex: "1 0 0",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: 4,
      }}
    >
      <Stack
        spacing={1}
        sx={{
          alignItems: "center",
          px: 8,
          py: 6,
          border: "2px dashed",
          borderColor: "divider",
          borderRadius: 2,
          color: "text.secondary",
        }}
      >
        <ShowChartIcon sx={{ fontSize: 64, opacity: 0.5 }} />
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
  const [data, setData] = useState<ArchiverPv[] | null>(null);
  const [failedPvs, setFailedPvs] = useState<string[]>([]);

  const timeRangeStart = searchParams.get("start") ?? defaultStart;
  const timeRangeEnd = searchParams.get("end") ?? now.toISOString();
  const isRangeValid = Date.parse(timeRangeStart) < Date.parse(timeRangeEnd);
  const pvNames = searchParams.getAll("pv");
  const hasData = !!data?.some((pv) => pv.data.length > 0);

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
    let cancelled = false;

    const fetchData = async () => {
      setIsLoading(true);
      const failed: string[] = [];
      const requests = pvNamesKey.split("\n").map(async (pvName) => {
        // TODO: evaluate using optimisation options, for now we just fetch the raw data
        const query = new URLSearchParams({
          pv: pvName,
          from: timeRangeStart,
          to: timeRangeEnd,
          fetchLatestMetadata: "true",
        });
        try {
          const response = await fetch(
            `${import.meta.env.VITE_EPICS_ARCHIVER_RETRIEVAL_URL}/data/getData.qw?${query}`,
          );
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return (await response.json()) as ArchiverPv | ArchiverPv[];
        } catch (err) {
          console.error(`Failed to fetch data for PV: ${pvName}`, err);
          failed.push(pvName);
          return [];
        }
      });

      const pvData = (await Promise.all(requests)).flat();
      if (cancelled) return;
      setData(pvData);
      setFailedPvs(failed);
      setIsLoading(false);
    };

    void fetchData();
    return () => {
      cancelled = true;
    };
  }, [isRangeValid, pvNamesKey, timeRangeStart, timeRangeEnd]);

  const option = useMemo<ECOption>(() => {
    const pvs = data ?? [];
    const unitOf = (pv: ArchiverPv) => pv.meta.EGU || "No EGU";
    const units = [...new Set(pvs.map(unitOf))];

    const series: ECOption["series"] = pvs.map((pv) => ({
      data: pv.data.map((item) => [item.millis, item.val]),
      type: "line",
      yAxisIndex: units.indexOf(unitOf(pv)),
      // hold each value until the next one
      step: "end",
      showSymbol: false,
      // Simplifies drawing only when there are more points than pixels; the data is not changed
      sampling: "lttb",
      name: `${pv.meta.name} [${unitOf(pv)}]`,
    }));

    const yAxis: ECOption["yAxis"] = units.map((unit, idx) => ({
      type: "value",
      name: unit,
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
        right: 140, // space for the toolbox
      },
      grid: {
        left: GRID_SIDE_MARGIN + Math.max(units.length - 1, 0) * Y_AXIS_OFFSET,
        right: GRID_SIDE_MARGIN,
        top: 60,
        bottom: 80,
      },
      toolbox: {
        feature: {
          restore: {},
          saveAsImage: { name: `archiver_${timeRangeStart}_${timeRangeEnd}` },
          dataZoom: { yAxisIndex: "none" },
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
      dataZoom: [
        {
          realtime: true,
          showDetail: true,
          height: 25,
          bottom: 20,
        },
        {
          type: "inside",
          realtime: true,
        },
      ],
      animation: false,
    };
  }, [data, timeRangeStart, timeRangeEnd]);

  return (
    <div className="app">
      <div className="appBar">
        <ArchiverNavBar />
      </div>

      <Stack direction="column" style={{ marginTop: "90px", height: "100%" }}>
        <Stack direction="row" style={{ width: "100%", justifyContent: "center" }} spacing="1em">
          <ToggleButtonGroup
            value={selectedTimePreset}
            exclusive
            onChange={updateTimeRangeFromPreset}
            aria-label="Time Range Preset"
            size="small"
            sx={{
              height: "56px",
              "& .MuiToggleButtonGroup-grouped": {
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
          <TextField
            label="Start"
            type="datetime-local"
            onChange={(e) => updateTimeRange(e, "start")}
            error={!isRangeValid}
            slotProps={{
              htmlInput: {
                style: { height: "56px", padding: "0 10px" },
                step: 1,
                max: toLocalInput(timeRangeEnd),
              },
              inputLabel: { shrink: true },
            }}
            value={toLocalInput(timeRangeStart)}
          />
          <TextField
            label="End"
            type="datetime-local"
            onChange={(e) => updateTimeRange(e, "end")}
            error={!isRangeValid}
            slotProps={{
              htmlInput: {
                style: { height: "56px", padding: "0 10px" },
                step: 1,
                min: toLocalInput(timeRangeStart),
                max: toLocalInput(now.toISOString()),
              },
              inputLabel: { shrink: true },
            }}
            value={toLocalInput(timeRangeEnd)}
          />
          <PvSearchBox onChange={updatePvs} value={pvNames} />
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
            width="80%"
            height="100%"
            sx={{ alignSelf: "center", justifyContent: "start" }}
          />
        ) : hasData ? (
          <ReactEChartsCore
            style={{ width: "100%", flex: "1 0 0" }}
            echarts={echarts}
            option={option}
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

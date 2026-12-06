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

  const timeRangeStart = searchParams.get("start") ?? defaultStart;
  const timeRangeEnd = searchParams.get("end") ?? now.toISOString();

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
    setSearchParams((sp) => {
      sp.set(key, e.target.value);
      return sp;
    });
  };

  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      const requests = searchParams.getAll("pv").flatMap(async (pvName) => {
        // TODO: evaluate using optimisation options, for now we just fetch the raw data
        const timeRange = `from=${timeRangeStart}&to=${timeRangeEnd}`;
        const response = await fetch(
          `${import.meta.env.VITE_EPICS_ARCHIVER_RETRIEVAL_URL}/data/getData.qw?pv=${pvName}&${timeRange}&fetchLatestMetadata=true`,
        );

        if (!response.ok) {
          console.error(`Failed to fetch data for PV: ${pvName}`);
          return null;
        }

        return (await response.json()) as ArchiverPv;
      });

      const pvData = await Promise.all(requests);
      const filteredPvData = pvData.flatMap((pv) => pv ?? []);
      setIsLoading(false);
      setData(filteredPvData);
    };

    void fetchData();
  }, [searchParams, timeRangeStart, timeRangeEnd]);

  const option = useMemo<ECOption>(() => {
    const series: ECOption["series"] = (data ?? []).map((pv) => ({
      data: pv.data.map((item) => [item.millis, item.val]),
      type: "line",
      // The archiver stores a sample when the value changes: hold each value until the next one
      step: "end",
      showSymbol: false,
      // Simplifies drawing only when there are more points than pixels; the data is not changed
      sampling: "lttb",
      name: `${pv.meta.name} [${pv.meta.EGU ?? "No EGU"}]`,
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
        left: 60,
        right: 60,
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
      yAxis: {
        type: "value",
        name: "Value",
        nameTextStyle: { color: COLORS.lightGray },
        axisLabel: { color: COLORS.lightGray },
        splitLine: { lineStyle: { color: COLORS.gridLineColor } },
      },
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
            <ToggleButton value="YTD">YTD</ToggleButton>
            <ToggleButton value="5">5m</ToggleButton>
            <ToggleButton value="60">1h</ToggleButton>
            <ToggleButton value="360">6h</ToggleButton>
            <ToggleButton value="1440">1d</ToggleButton>
            <ToggleButton value="10080">1w</ToggleButton>
            <ToggleButton value="20160">2w</ToggleButton>
            <ToggleButton value="43830">1M</ToggleButton>
            <ToggleButton value="262980">6M</ToggleButton>
          </ToggleButtonGroup>
          <TextField
            label="Start"
            type="datetime-local"
            onChange={(e) => updateTimeRange(e, "start")}
            slotProps={{
              htmlInput: {
                style: { height: "56px", padding: "0 10px" },
                step: 1,
                max: now.toISOString().slice(0, 19),
              },
              inputLabel: { shrink: true },
            }}
            value={timeRangeStart.slice(0, 19)}
          />
          <TextField
            label="End"
            type="datetime-local"
            onChange={(e) => updateTimeRange(e, "end")}
            slotProps={{
              htmlInput: {
                style: { height: "56px", padding: "0 10px" },
                step: 1,
                max: now.toISOString().slice(0, 19),
              },
              inputLabel: { shrink: true },
            }}
            value={timeRangeEnd.slice(0, 19)}
          />
          <PvSearchBox onChange={updatePvs} value={searchParams.getAll("pv")} />
          {/* Disabled until we figure out how to actually use this properly... */}
          <FormControlLabel label="Optimise" disabled control={<Checkbox />} />
        </Stack>
        {isLoading ? (
          <Skeleton
            width="80%"
            height="100%"
            sx={{ alignSelf: "center", justifyContent: "start" }}
          />
        ) : data && data.length > 0 ? (
          <ReactEChartsCore
            style={{ width: "100%", flex: "1 0 0" }}
            echarts={echarts}
            option={option}
          />
        ) : (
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
              <Typography variant="h6">No data to display</Typography>
              <Typography variant="body2">Select one or more PVs above</Typography>
            </Stack>
          </Box>
        )}
      </Stack>
    </div>
  );
}

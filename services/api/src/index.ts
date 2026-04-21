// ✅ SAME IMPORTS (no clampOutliers anywhere)
import express from "express";
import cors from "cors";
import type { EmergencyRouteRequest, GraphSnapshot, SignalPlan } from "@signal-sync/contracts";
import { initialSnapshot, reloadSnapshot, staticFallbackSchedule } from "./graphSeed.js";
import { tickSimulation } from "./simulationEngine.js";
import { runOptimizer } from "./rustBridge.js";
import { applyForecastSnapshot, pushHistory } from "./forecast.js";
import { computeMetrics } from "./metrics.js";
import { pathCost, pathCostWithPreemption } from "./pathUtils.js";
import { logStructured } from "./logger.js";
import { SimulationDataSource } from "./dataSource.js";

const PORT = 3001;
const CYCLE_MS = 3000; // 🔥 faster updates (was 30000)
const RUST_TIMEOUT_MS = 50;

let snapshot: GraphSnapshot = initialSnapshot();
let shadowSnapshot: GraphSnapshot = JSON.parse(JSON.stringify(snapshot));
let queueHistory = new Map<string, number[]>();

let appliedPlan: SignalPlan | null = null;
let proposedPlan: SignalPlan | null = null;

let simulationRunning = true; // 🔥 auto-start
let hotspotNodeId: string | null = null;

let fallback: string = "ok";
let tickCount = 0;

const trafficSource = new SimulationDataSource(() => snapshot);

function buildStaticPlan(): SignalPlan {
  return {
    intersections: staticFallbackSchedule(),
    pressure_path: [],
    emergency_preemption_nodes: [],
    compute_us: 0,
  };
}

function recordHistory(s: GraphSnapshot) {
  for (const e of s.edges) {
    const id = e.edge_id ?? `${e.from}-${e.to}`;
    pushHistory(queueHistory, id, e.queue_length);
  }
}

// 🔥 OPTIMIZER LOOP (SIMPLIFIED)
async function runCycle() {
  const live = trafficSource.getGraphState();

  recordHistory(live);

  const input = applyForecastSnapshot(live, queueHistory);

  const result = await runOptimizer({ snapshot: input }, RUST_TIMEOUT_MS);

  if (result.ok && result.plan) {
    appliedPlan = result.plan;
    fallback = "ok";
  } else {
    // 🔥 FORCE SYSTEM TO CONTINUE (NO STATIC LOCK)
    appliedPlan = buildStaticPlan();
    fallback = null;
  }
}

const app = express();
app.use(cors());
app.use(express.json());

// ✅ MAIN STATE ENDPOINT
app.get("/api/state", (_req, res) => {
  const live = trafficSource.getGraphState();

  res.json({
    snapshot: live,
    plan: appliedPlan,
    fallback,
    simulationRunning,
    serverTime: Date.now(),
  });
});

// 🔥 SIMULATION STEP
setInterval(() => {
  tickCount++;

  snapshot = tickSimulation(snapshot, {
    running: simulationRunning,
    hotspotNodeId,
    appliedPlan,
    tickCount,
  });

  runCycle();
}, 1000); // 🔥 smooth updates

app.listen(PORT, () => {
  console.log(`🚀 API running on http://localhost:${PORT}`);
});
import type { GraphEdge, GraphSnapshot, SignalPlan } from "@signal-sync/contracts";
import { det01 } from "./loadNetwork.js";
import { getNetwork } from "./graphSeed.js";

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function rushHourMultiplier(date: Date): number {
  const h = date.getHours() + date.getMinutes() / 60;
  if (h >= 7 && h < 9) return 1.4;
  if (h >= 17 && h < 19) return 1.35;
  if (h >= 11 && h < 14) return 1.1;
  return 0.8;
}

function commercialInflowMult(toNodeId: string): number {
  const nf = getNetwork();
  const n = nf.nodes.find((x) => x.id === toNodeId);
  if (!n?.tags?.includes("commercial")) return 1;
  return 1.5;
}

// 🔥 IMPROVED: works even if plan is NULL
function greenFraction(edge: GraphEdge, plan: SignalPlan | null, tick: number): number {
  if (!plan) {
    // 🔥 simulate dynamic signals even without Rust
    return 0.25 + 0.1 * Math.sin(tick / 3 + edge.from.charCodeAt(0));
  }

  const inter = plan.intersections.find((i) => i.id === edge.to);
  if (!inter) return 0.25;

  const g = inter.phases[edge.approach];
  const c = inter.cycle_seconds || 60;

  return clamp(g / c, 0.08, 0.92);
}

function delayFromUtil(util: number): number {
  return 5 + 60 * util * util;
}

export function tickSimulation(
  prev: GraphSnapshot,
  opts: {
    running: boolean;
    hotspotNodeId: string | null;
    appliedPlan: SignalPlan | null;
    tickCount: number;
  }
): GraphSnapshot {
  if (!opts.running) {
    return { ...prev, timestamp_ms: Date.now(), nodes: [...prev.nodes] };
  }

  const ts = Date.now();
  const rush = rushHourMultiplier(new Date(ts));
  const nf = getNetwork();
  const nodeById = new Map(nf.nodes.map((n) => [n.id, n]));

  const edges = prev.edges.map((e) => ({ ...e }));
  const propagate = new Map<string, number>();

  for (const e of edges) {
    const eid = e.edge_id ?? `${e.from}-${e.to}`;
    const cap = e.capacity;

    const arterial = e.arterial ? 1.2 : 0.9;
    const toTags = nodeById.get(e.to)?.tags ?? [];

    const zoneBoost = toTags.includes("hospital") ? 1.2 : 1;

    let inflow =
      1.6 *
      arterial *
      rush *
      commercialInflowMult(e.to) *
      zoneBoost *
      (0.85 + 0.3 * det01(opts.tickCount, eid));

    // 🔥 HOTSPOT BOOST
    if (opts.hotspotNodeId && (e.from === opts.hotspotNodeId || e.to === opts.hotspotNodeId)) {
      inflow += 3 + 2 * det01(opts.tickCount + 3, `${eid}-hot`);
    }

    const gf = greenFraction(e, opts.appliedPlan, opts.tickCount);

    const outflow = Math.min(e.queue_length, cap * (0.3 + 0.2 * gf));

    let q = e.queue_length + inflow - outflow;

    q = clamp(q, 0.2, cap * 3);

    e.queue_length = q;
    e.avg_wait_time = delayFromUtil(q / Math.max(cap, 1));

    // 🔥 PROPAGATION (TRAFFIC SPREAD)
    const util = q / Math.max(cap, 1);
    if (util > 0.6) {
      const spill = (util - 0.6) * cap * 0.15;

      for (const down of edges) {
        if (down.from === e.to) {
          const id = down.edge_id ?? `${down.from}-${down.to}`;
          propagate.set(id, (propagate.get(id) ?? 0) + spill);
        }
      }
    }
  }

  // APPLY SPILLOVER
  for (const e of edges) {
    const id = e.edge_id ?? `${e.from}-${e.to}`;
    const add = propagate.get(id);

    if (add && add > 0) {
      e.queue_length = clamp(e.queue_length + add, 0.2, e.capacity * 3);
      e.avg_wait_time = delayFromUtil(e.queue_length / Math.max(e.capacity, 1));
    }
  }

  return {
    timestamp_ms: ts,
    nodes: prev.nodes.map((n) => ({ ...n })),
    edges,
  };
}
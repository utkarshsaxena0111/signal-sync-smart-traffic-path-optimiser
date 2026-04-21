"use client";

import { useEffect, useMemo, useState } from "react";
import type { GraphEdge, GraphSnapshot } from "@signal-sync/contracts";

const API = "http://127.0.0.1:3001";

type EmergencyVehicleApi = {
  active: boolean;
  path: string[];
  path_index: number;
  edge_progress: number;
};

type ApiState = {
  snapshot: GraphSnapshot;
  simulationRunning: boolean;
  metrics: {
    avgWaitGlobal: number;
    totalVehicles: number;
  };
  emergencyVehicle?: EmergencyVehicleApi;
};

function edgeLoad(e: GraphEdge) {
  return (e.queue_length / (e.capacity || 1)) * e.avg_wait_time;
}

function evPosition(nodes: any[], ev?: EmergencyVehicleApi) {
  if (!ev || !ev.active || !ev.path?.length) return null;

  const i = Math.min(ev.path_index, ev.path.length - 1);
  const a = nodes.find(n => n.id === ev.path[i]);
  const b = nodes.find(n => n.id === ev.path[i + 1]);

  if (!a || !b) return null;

  return {
    x: a.x + (b.x - a.x) * ev.edge_progress,
    y: a.y + (b.y - a.y) * ev.edge_progress
  };
}

export default function Home() {
  const [state, setState] = useState<ApiState | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // ✅ CLEAN FETCH (FIXED)
  const fetchState = async () => {
    try {
      const res = await fetch(`${API}/api/state`);
      if (!res.ok) throw new Error("API error");

      const data = await res.json();
      setState(data);
      setErr(null);
    } catch (e) {
      console.error(e);
      setErr("❌ Cannot connect to API");
    }
  };

  useEffect(() => {
    fetchState();
    const id = setInterval(fetchState, 1000);
    return () => clearInterval(id);
  }, []);

  const viewBox = useMemo(() => {
    if (!state) return "0 0 800 600";
    const maxX = Math.max(...state.snapshot.nodes.map(n => n.x || 0));
    const maxY = Math.max(...state.snapshot.nodes.map(n => n.y || 0));
    return `0 0 ${maxX + 100} ${maxY + 100}`;
  }, [state]);

  const maxLoad = useMemo(() => {
    if (!state) return 1;
    return Math.max(...state.snapshot.edges.map(edgeLoad), 1);
  }, [state]);

  const evPos = state
    ? evPosition(state.snapshot.nodes, state.emergencyVehicle)
    : null;

  return (
    <main className="p-6 bg-black text-white min-h-screen">
      <h1 className="text-2xl mb-4">🚦 SignalSync Simulation</h1>

      {err && <div className="text-red-400 mb-4">{err}</div>}

      {state && (
        <svg className="w-full h-[500px] bg-gray-900" viewBox={viewBox}>
          
          {/* EDGES */}
          {state.snapshot.edges.map((e, i) => {
            const a = state.snapshot.nodes.find(n => n.id === e.from);
            const b = state.snapshot.nodes.find(n => n.id === e.to);
            if (!a || !b) return null;

            const load = edgeLoad(e) / maxLoad;

            return (
              <line
                key={i}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={`hsl(${120 - load * 120}, 100%, 50%)`}
                strokeWidth={2 + load * 8}
              />
            );
          })}

          {/* NODES */}
          {state.snapshot.nodes.map(n => (
            <g key={n.id} transform={`translate(${n.x},${n.y})`}>
              <circle r="15" fill="#1e293b" />
              <text fill="white" textAnchor="middle" dy=".3em">{n.id}</text>
            </g>
          ))}

          {/* EV */}
          {evPos && (
            <circle cx={evPos.x} cy={evPos.y} r="10" fill="yellow" />
          )}
        </svg>
      )}

      {state && (
        <div className="mt-4">
          <p>Avg Wait: {state.metrics.avgWaitGlobal.toFixed(2)}s</p>
          <p>Vehicles: {state.metrics.totalVehicles}</p>
        </div>
      )}
    </main>
  );
}
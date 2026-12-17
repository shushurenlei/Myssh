import { useSyncExternalStore } from "react";

/**
 * Per-terminal keystroke -> echo latency samples.
 *
 * - netMs:   measured in Rust, from writing the keystroke into the PTY to the first
 *            echo bytes read back (network round-trip + remote shell + ssh).
 * - totalMs: measured in the WebView, from xterm `onData` to the echo being parsed
 *            and the next animation frame (what the user actually perceives).
 * - appMs:   totalMs - netMs = MySSH overhead (IPC both ways + decoding + rendering).
 *
 * Kept outside React state so only the StatusBar re-renders on each keystroke.
 */
export interface LatencySample {
  netMs: number;
  totalMs: number;
  appMs: number;
}

export interface LatencyStats {
  last: LatencySample;
  medianNet: number;
  medianApp: number;
  maxNet: number;
  maxApp: number;
  count: number;
}

const WINDOW = 20;
const samples = new Map<string, LatencySample[]>();
const snapshots = new Map<string, LatencyStats>();
const listeners = new Set<() => void>();

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function recordLatency(tabId: string, netMs: number, totalMs: number) {
  // totalMs can't physically be lower than netMs; clamp small clock jitter
  const total = Math.max(totalMs, netMs);
  const sample: LatencySample = {
    netMs,
    totalMs: total,
    appMs: Math.max(0, total - netMs),
  };
  const list = samples.get(tabId) ?? [];
  list.push(sample);
  if (list.length > WINDOW) list.shift();
  samples.set(tabId, list);

  const nets = list.map((s) => s.netMs);
  const apps = list.map((s) => s.appMs);
  snapshots.set(tabId, {
    last: sample,
    medianNet: median(nets),
    medianApp: median(apps),
    maxNet: Math.max(...nets),
    maxApp: Math.max(...apps),
    count: list.length,
  });
  listeners.forEach((l) => l());
}

export function clearLatency(tabId: string) {
  samples.delete(tabId);
  if (snapshots.delete(tabId)) {
    listeners.forEach((l) => l());
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLatency(tabId: string | null | undefined): LatencyStats | undefined {
  return useSyncExternalStore(subscribe, () =>
    tabId ? snapshots.get(tabId) : undefined
  );
}

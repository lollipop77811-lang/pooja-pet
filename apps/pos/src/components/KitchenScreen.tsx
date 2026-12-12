import type {
  KitchenStationSummary,
  KotFeedItem,
  KotItemSummary,
  KotStatus,
  MeResponse,
  OutletSummary,
} from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../data-access/http.ts';
import {
  acknowledgeCancelKot,
  fetchKitchenStations,
  fetchKots,
  recallKot,
  updateKotItemStatus,
  updateKotStatus,
} from '../data-access/pos-api.ts';
import { connectRealtimeSocket } from '../data-access/realtime-client.ts';

interface KitchenScreenProps {
  me: MeResponse;
  outlet: OutletSummary;
  onSwitchUser: () => void;
  onExitToPos?: () => void;
}

const STATION_STORAGE_PREFIX = 'pooja_kds_station_';
const NEXT_STATUS: Record<KotStatus, KotStatus | null> = {
  NEW: 'PREPARING',
  PREPARING: 'READY',
  READY: 'SERVED',
  SERVED: null,
};

function readNumberSetting(
  settings: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const val = settings[key];
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : fallback;
}

function playNewKotChime(ctx: AudioContext | null): void {
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const tones = [880, 1174.66];
    tones.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.25, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.26);
    });
  } catch {
    // Ignore audio errors in restricted environments.
  }
}

function formatElapsed(sentAtIso: string, nowMs: number): { label: string; minutes: number } {
  const diffMs = Math.max(0, nowMs - new Date(sentAtIso).getTime());
  const totalSeconds = Math.floor(diffMs / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return {
    label: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    minutes: mins,
  };
}

export function KitchenScreen({
  me,
  outlet,
  onSwitchUser,
  onExitToPos,
}: KitchenScreenProps) {
  const storageKey = `${STATION_STORAGE_PREFIX}${outlet.id}`;
  const [stations, setStations] = useState<KitchenStationSummary[]>([]);
  const [selectedStationId, setSelectedStationId] = useState<string>(() => {
    if (typeof window === 'undefined') return 'ALL';
    return window.localStorage.getItem(storageKey) || 'ALL';
  });
  const [showStationPicker, setShowStationPicker] = useState<boolean>(false);

  const [kots, setKots] = useState<KotFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKotId, setBusyKotId] = useState<string | null>(null);

  const [wsConnected, setWsConnected] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [isFlashing, setIsFlashing] = useState(false);
  const [showItemTotals, setShowItemTotals] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const seenKotIdsRef = useRef<Set<string> | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  const kdsWarnMinutes = useMemo(
    () => readNumberSetting(outlet.settings, 'kdsWarnMinutes', 10),
    [outlet.settings],
  );
  const kdsLateMinutes = useMemo(
    () => readNumberSetting(outlet.settings, 'kdsLateMinutes', 20),
    [outlet.settings],
  );

  // Wake Lock API where available
  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null;
    let active = true;

    const requestWakeLock = async () => {
      if (!active || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
      try {
        sentinel = await navigator.wakeLock.request('screen');
      } catch {
        // Ignore if battery saver or browser denies wake lock.
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock();
      }
    };

    void requestWakeLock();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, []);

  // 1-second live timer tick
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Load stations for outlet
  useEffect(() => {
    let cancelled = false;
    void fetchKitchenStations(outlet.id)
      .then((list) => {
        if (cancelled) return;
        setStations(list);
        if (
          selectedStationId !== 'ALL' &&
          !list.some((s) => s.id === selectedStationId)
        ) {
          setSelectedStationId('ALL');
          window.localStorage.setItem(storageKey, 'ALL');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load kitchen stations');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [outlet.id, selectedStationId, storageKey]);

  const triggerNewKotAlert = useCallback(() => {
    setIsFlashing(true);
    if (flashTimerRef.current) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => setIsFlashing(false), 2000);
    if (audioEnabled) {
      playNewKotChime(audioCtxRef.current);
    }
  }, [audioEnabled]);

  const loadKots = useCallback(async () => {
    if (!selectedStationId) return;
    try {
      const list = await fetchKots({
        outletId: outlet.id,
        stationId: selectedStationId === 'ALL' ? undefined : selectedStationId,
      });

      const incomingIds = new Set(list.map((k) => k.id));
      if (seenKotIdsRef.current !== null) {
        const hasNewKot = list.some(
          (k) => k.status === 'NEW' && !seenKotIdsRef.current?.has(k.id),
        );
        if (hasNewKot) {
          triggerNewKotAlert();
        }
      }
      seenKotIdsRef.current = incomingIds;

      setKots(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load KOTs');
    } finally {
      setLoading(false);
    }
  }, [outlet.id, selectedStationId, triggerNewKotAlert]);

  const loadKotsRef = useRef(loadKots);
  useEffect(() => {
    loadKotsRef.current = loadKots;
  }, [loadKots]);

  useEffect(() => {
    seenKotIdsRef.current = null;
    setLoading(true);
    void loadKots();
  }, [selectedStationId, loadKots]);

  // WebSocket real-time subscription (kept stable across audio/alert toggles)
  useEffect(() => {
    const disconnect = connectRealtimeSocket({
      outletId: outlet.id,
      stationId: selectedStationId === 'ALL' ? null : selectedStationId,
      onConnectionChange: (connected) => setWsConnected(connected),
      onResyncNeeded: () => {
        void loadKotsRef.current();
      },
      onKotCreated: () => {
        void loadKotsRef.current();
      },
      onKotUpdated: () => {
        void loadKotsRef.current();
      },
      onKotRecalled: () => {
        void loadKotsRef.current();
      },
    });
    return disconnect;
  }, [outlet.id, selectedStationId]);

  // Poll every 10 seconds while disconnected
  useEffect(() => {
    if (wsConnected) return;
    const timer = window.setInterval(() => {
      void loadKotsRef.current();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [wsConnected]);

  const handleEnableAudio = () => {
    if (!audioCtxRef.current && typeof window !== 'undefined') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        audioCtxRef.current = new Ctx();
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume();
    }
    setAudioEnabled(true);
    playNewKotChime(audioCtxRef.current);
  };

  const handleSelectStation = (stationChoice: string) => {
    window.localStorage.setItem(storageKey, stationChoice);
    setSelectedStationId(stationChoice);
    setShowStationPicker(false);
  };

  const runKotAction = async (kotId: string, fn: () => Promise<unknown>) => {
    setBusyKotId(kotId);
    setError(null);
    try {
      await fn();
      await loadKots();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await loadKots();
      } else {
        setError(err instanceof Error ? err.message : 'KOT action failed');
      }
    } finally {
      setBusyKotId(null);
    }
  };

  const handleAdvanceKot = (kot: KotFeedItem) => {
    const next = NEXT_STATUS[kot.status];
    if (!next || busyKotId === kot.id) return;
    void runKotAction(kot.id, () => updateKotStatus(kot.id, next, kot.version));
  };

  const handleAdvanceItem = (kot: KotFeedItem, item: KotItemSummary) => {
    const next = NEXT_STATUS[item.status];
    if (!next || busyKotId === kot.id) return;
    void runKotAction(kot.id, () =>
      updateKotItemStatus(kot.id, item.id, next, kot.version),
    );
  };

  const handleRecallKot = (kot: KotFeedItem) => {
    if (kot.status !== 'READY' || busyKotId === kot.id) return;
    void runKotAction(kot.id, () => recallKot(kot.id, kot.version, 'Recalled from KDS'));
  };

  const cancelKots = useMemo(
    () => kots.filter((k) => k.kind === 'CANCEL'),
    [kots],
  );
  const newKots = useMemo(
    () => kots.filter((k) => k.kind === 'NEW' && k.status === 'NEW'),
    [kots],
  );
  const preparingKots = useMemo(
    () => kots.filter((k) => k.kind === 'NEW' && k.status === 'PREPARING'),
    [kots],
  );
  const readyKots = useMemo(
    () => kots.filter((k) => k.kind === 'NEW' && k.status === 'READY'),
    [kots],
  );

  const itemTotals = useMemo(() => {
    const map = new Map<string, { label: string; qty: number }>();
    for (const kot of kots) {
      if (kot.kind !== 'NEW' || (kot.status !== 'NEW' && kot.status !== 'PREPARING')) {
        continue;
      }
      for (const item of kot.items) {
        if (item.status !== 'NEW' && item.status !== 'PREPARING') continue;
        const label = `${item.itemName} (${item.variantName})`;
        const prev = map.get(label);
        map.set(label, { label, qty: (prev?.qty ?? 0) + item.qty });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.qty - a.qty);
  }, [kots]);

  const activeStationLabel =
    selectedStationId === 'ALL'
      ? 'All Stations'
      : (stations.find((s) => s.id === selectedStationId)?.name ?? 'Kitchen');

  // Station picker modal / initial screen
  if (!selectedStationId || showStationPicker) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-2xl rounded-3xl bg-slate-900 border border-slate-800 p-8 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-extrabold text-white">Select Kitchen Station</h1>
              <p className="text-base text-slate-400 mt-1">
                {outlet.name} · Signed in as {me.user.name}
              </p>
            </div>
            <button
              type="button"
              onClick={onSwitchUser}
              className="h-11 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-slate-200 cursor-pointer"
            >
              Switch User
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              data-testid="station-choice-all"
              onClick={() => handleSelectStation('ALL')}
              className="h-24 rounded-2xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-extrabold text-2xl cursor-pointer transition"
            >
              All Stations
            </button>
            {stations.map((station) => (
              <button
                key={station.id}
                type="button"
                data-testid={`station-choice-${station.name}`}
                onClick={() => handleSelectStation(station.id)}
                className="h-24 rounded-2xl bg-slate-800 hover:bg-slate-700 border-2 border-slate-700 text-white font-bold text-2xl cursor-pointer transition"
              >
                {station.name}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const renderKotCard = (kot: KotFeedItem) => {
    const elapsed = formatElapsed(kot.sentAt, nowMs);
    const timerClass =
      elapsed.minutes >= kdsLateMinutes
        ? 'bg-rose-600 text-white'
        : elapsed.minutes >= kdsWarnMinutes
          ? 'bg-amber-400 text-slate-950'
          : 'bg-slate-800 text-slate-100';

    const sourceLabel = kot.tableName
      ? `Table ${kot.tableName}`
      : kot.aggregator
        ? `${kot.aggregator}${kot.order?.aggregatorOrderRef ? ` #${kot.order.aggregatorOrderRef}` : ''}`
        : kot.orderType.replace('_', ' ');

    const isReady = kot.status === 'READY';

    return (
      <div
        key={kot.id}
        data-testid={`kot-card-${kot.kotNumber}`}
        role="button"
        tabIndex={0}
        onClick={() => {
          if (longPressTriggeredRef.current) {
            longPressTriggeredRef.current = false;
            return;
          }
          handleAdvanceKot(kot);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleAdvanceKot(kot);
          }
        }}
        onPointerDown={() => {
          longPressTriggeredRef.current = false;
          if (!isReady) return;
          if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = window.setTimeout(() => {
            longPressTriggeredRef.current = true;
            handleRecallKot(kot);
          }, 550);
        }}
        onPointerUp={() => {
          if (longPressTimerRef.current) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
        }}
        onPointerLeave={() => {
          if (longPressTimerRef.current) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
        }}
        className={`rounded-2xl bg-slate-900 border-2 p-4 space-y-3 text-left select-none cursor-pointer transition ${
          isFlashing && kot.status === 'NEW'
            ? 'border-orange-400 ring-4 ring-orange-400/50'
            : isReady
              ? 'border-emerald-500/80'
              : kot.status === 'PREPARING'
                ? 'border-amber-400/80'
                : 'border-sky-400/80'
        }`}
      >
        {/* Card Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-2xl font-black text-white">
                KOT #{kot.kotNumber}
              </span>
              <span className="text-base font-bold text-slate-300">
                Order #{kot.orderNumber}
              </span>
            </div>
            <div className="text-base font-semibold text-orange-300 mt-0.5">
              {kot.orderType.replace('_', ' ')} · {sourceLabel}
            </div>
            {selectedStationId === 'ALL' && (
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mt-0.5">
                {kot.station.name}
              </div>
            )}
          </div>

          <span
            data-testid={`kot-timer-${kot.kotNumber}`}
            className={`px-3 py-1 rounded-xl font-mono text-xl font-black shrink-0 ${timerClass}`}
          >
            {elapsed.label}
          </span>
        </div>

        {/* Items */}
        <div className="space-y-2 border-t border-slate-800 pt-3">
          {kot.items.map((item) => {
            const itemDone = item.status === 'READY' || item.status === 'SERVED';
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`kot-item-${item.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleAdvanceItem(kot, item);
                }}
                className={`w-full text-left rounded-xl px-3 py-2.5 border transition cursor-pointer ${
                  itemDone
                    ? 'bg-emerald-950/60 border-emerald-700/70 text-emerald-200'
                    : item.status === 'PREPARING'
                      ? 'bg-amber-950/40 border-amber-700/60 text-white'
                      : 'bg-slate-950 border-slate-800 text-white hover:border-slate-600'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xl font-extrabold leading-snug">
                    {item.qty} × {item.itemName}
                    {item.variantName ? ` (${item.variantName})` : ''}
                  </span>
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-400 shrink-0">
                    {item.status}
                  </span>
                </div>

                {Array.isArray(item.addons) && item.addons.length > 0 && (
                  <p className="text-sm text-slate-300 mt-0.5">
                    + {item.addons.map((a) => a.name).join(', ')}
                  </p>
                )}

                {item.notes && (
                  <p className="text-base font-bold text-amber-300 mt-1">
                    Note: {item.notes}
                  </p>
                )}
              </button>
            );
          })}
        </div>

        {/* Footer hint */}
        <div className="flex items-center justify-between text-xs font-semibold text-slate-400 pt-1">
          <span>
            {kot.status === 'NEW'
              ? 'Tap card -> Preparing'
              : kot.status === 'PREPARING'
                ? 'Tap card -> Ready'
                : 'Tap card -> Served · Hold to Recall'}
          </span>
          {isReady && (
            <button
              type="button"
              data-testid={`recall-kot-${kot.kotNumber}`}
              onClick={(e) => {
                e.stopPropagation();
                handleRecallKot(kot);
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold cursor-pointer"
            >
              Recall
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="kitchen-board"
      className={`min-h-screen bg-slate-950 text-white flex flex-col transition-colors ${
        isFlashing ? 'ring-8 ring-inset ring-orange-400' : ''
      }`}
    >
      {/* Header */}
      <header className="bg-slate-900 border-b border-slate-800 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-2xl font-black tracking-tight text-orange-400">
            KITCHEN
          </span>
          <span className="text-lg font-bold text-white">{outlet.name}</span>
          <button
            type="button"
            onClick={() => setShowStationPicker(true)}
            className="h-10 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-base font-bold text-sky-300 cursor-pointer"
          >
            Station: {activeStationLabel}
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {!audioEnabled && (
            <button
              type="button"
              data-testid="enable-sound-btn"
              onClick={handleEnableAudio}
              className="h-10 px-4 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-extrabold text-sm cursor-pointer"
            >
              Tap to Enable Sound
            </button>
          )}

          <button
            type="button"
            data-testid="toggle-item-totals"
            onClick={() => setShowItemTotals((prev) => !prev)}
            className={`h-10 px-4 rounded-xl font-bold text-sm cursor-pointer ${
              showItemTotals
                ? 'bg-sky-500 text-slate-950'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            Item Totals ({itemTotals.reduce((acc, i) => acc + i.qty, 0)})
          </button>

          <button
            type="button"
            onClick={() => void loadKots()}
            className="h-10 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-slate-200 cursor-pointer"
          >
            Refresh
          </button>

          {onExitToPos && (
            <button
              type="button"
              onClick={onExitToPos}
              className="h-10 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-slate-200 cursor-pointer"
            >
              POS
            </button>
          )}

          <button
            type="button"
            onClick={onSwitchUser}
            className="h-10 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-slate-200 cursor-pointer"
          >
            Switch User
          </button>
        </div>
      </header>

      {/* Disconnected Banner */}
      {!wsConnected && (
        <div
          role="status"
          data-testid="kds-disconnected-bar"
          className="bg-rose-600 text-white px-5 py-2.5 text-center text-base font-extrabold"
        >
          Disconnected - reconnecting (polling every 10s)
        </div>
      )}

      {error && (
        <div className="bg-rose-950 border-b border-rose-800 px-5 py-2 text-sm font-semibold text-rose-200">
          {error}
        </div>
      )}

      {/* Optional Item Totals Strip */}
      {showItemTotals && (
        <section
          data-testid="item-totals-panel"
          className="bg-slate-900/90 border-b border-slate-800 px-5 py-3 flex flex-wrap gap-3 items-center"
        >
          <span className="text-sm font-extrabold uppercase tracking-wider text-sky-300">
            Pending Item Totals:
          </span>
          {itemTotals.length === 0 ? (
            <span className="text-sm text-slate-400">No pending items</span>
          ) : (
            itemTotals.map((entry) => (
              <span
                key={entry.label}
                className="px-3 py-1 rounded-xl bg-slate-800 text-base font-bold text-white"
              >
                {entry.qty} × {entry.label}
              </span>
            ))
          )}
        </section>
      )}

      {/* CANCEL KOTs pinned at top in red */}
      {cancelKots.length > 0 && (
        <section
          data-testid="cancel-kots-banner"
          className="bg-rose-950/90 border-b-2 border-rose-500 p-4 space-y-3"
        >
          <h2 className="text-xl font-black uppercase tracking-wider text-rose-200">
            Cancelled Items — Acknowledge Required
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {cancelKots.map((kot) => (
              <div
                key={kot.id}
                data-testid={`cancel-kot-${kot.kotNumber}`}
                className="rounded-2xl bg-rose-900 border-2 border-rose-400 p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-black text-white">
                      CANCEL KOT #{kot.kotNumber}
                    </span>
                    <span className="text-base font-bold text-rose-100">
                      Order #{kot.orderNumber}
                    </span>
                  </div>
                  <div className="mt-2 space-y-1">
                    {kot.items.map((item) => (
                      <div key={item.id} className="text-lg font-extrabold text-white">
                        -{item.qty} × {item.itemName} ({item.variantName})
                        {item.notes && (
                          <span className="block text-sm font-bold text-amber-200">
                            Note: {item.notes}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyKotId === kot.id}
                  onClick={() =>
                    void runKotAction(kot.id, () =>
                      acknowledgeCancelKot(kot.id, kot.version),
                    )
                  }
                  className="h-12 w-full rounded-xl bg-white hover:bg-rose-100 text-rose-950 font-black text-lg cursor-pointer"
                >
                  Acknowledge
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3-Column Board */}
      <main className="flex-1 p-4 grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
        <section
          data-testid="kds-column-NEW"
          className="rounded-2xl bg-slate-900/50 border border-slate-800 p-3 space-y-3 min-h-[70vh]"
        >
          <div className="flex items-center justify-between px-2 py-1 border-b border-sky-500/40">
            <h2 className="text-2xl font-black text-sky-400">NEW</h2>
            <span className="px-3 py-0.5 rounded-full bg-sky-500/20 text-sky-300 font-black text-lg">
              {newKots.length}
            </span>
          </div>
          {loading && newKots.length === 0 ? (
            <p className="text-slate-400 px-2 py-4">Loading KOTs...</p>
          ) : (
            newKots.map(renderKotCard)
          )}
        </section>

        <section
          data-testid="kds-column-PREPARING"
          className="rounded-2xl bg-slate-900/50 border border-slate-800 p-3 space-y-3 min-h-[70vh]"
        >
          <div className="flex items-center justify-between px-2 py-1 border-b border-amber-500/40">
            <h2 className="text-2xl font-black text-amber-400">PREPARING</h2>
            <span className="px-3 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-black text-lg">
              {preparingKots.length}
            </span>
          </div>
          {preparingKots.map(renderKotCard)}
        </section>

        <section
          data-testid="kds-column-READY"
          className="rounded-2xl bg-slate-900/50 border border-slate-800 p-3 space-y-3 min-h-[70vh]"
        >
          <div className="flex items-center justify-between px-2 py-1 border-b border-emerald-500/40">
            <h2 className="text-2xl font-black text-emerald-400">READY</h2>
            <span className="px-3 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-black text-lg">
              {readyKots.length}
            </span>
          </div>
          {readyKots.map(renderKotCard)}
        </section>
      </main>
    </div>
  );
}

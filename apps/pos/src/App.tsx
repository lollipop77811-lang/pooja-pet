import type { MeResponse, OutletSummary } from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useState } from 'react';
import { DeviceSetupScreen } from './components/DeviceSetupScreen.tsx';
import { KitchenScreen } from './components/KitchenScreen.tsx';
import { PinKeypadLogin } from './components/PinKeypadLogin.tsx';
import { PosWorkspace } from './components/PosWorkspace.tsx';
import {
  ApiError,
  clearStoredOutletCode,
  getConnectionState,
  getIdleTimeoutMs,
  getStoredOutletCode,
  initConnectionMonitor,
  saveStoredOutletCode,
  subscribeConnection,
  subscribeEntitlementError,
  type ConnectionState,
  type PosEntitlementError,
} from './data-access/http.ts';
import {
  clearSession,
  clockInAttendance,
  clockOutAttendance,
  fetchMe,
  fetchMyAttendance,
  pinLogin,
} from './data-access/pos-api.ts';
import { ensureDeviceConfig, getUnsyncedCount } from './offline/command-queue.ts';
import { saveOfflinePinVerifier, verifyOfflinePin } from './offline/offline-auth.ts';

export function App() {
  const [outletCode, setOutletCode] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const fromUrl = new URLSearchParams(window.location.search)
        .get('outlet')
        ?.trim()
        .toUpperCase();
      if (fromUrl && /^[A-Z0-9]{4,8}$/.test(fromUrl)) {
        saveStoredOutletCode(fromUrl);
        return fromUrl;
      }
    }
    return getStoredOutletCode();
  });
  const [me, setMe] = useState<MeResponse | null>(null);
  const [outlet, setOutlet] = useState<OutletSummary | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [lockedUsername, setLockedUsername] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [entitlementError, setEntitlementError] = useState<PosEntitlementError | null>(null);

  useEffect(() => {
    return subscribeEntitlementError((err) => setEntitlementError(err));
  }, []);
  const [connection, setConnection] = useState<ConnectionState>(() => getConnectionState());

  useEffect(() => {
    const stopMonitor = initConnectionMonitor();
    const unsub = subscribeConnection(setConnection);
    return () => {
      stopMonitor();
      unsub();
    };
  }, []);

  const handleLock = useCallback(() => {
    if (!me) return;
    setLockedUsername(me.user.username);
    clearSession();
    setIsLocked(true);
    setAuthError(null);
  }, [me]);

  const handleSwitchUser = useCallback(() => {
    void (async () => {
      const unsynced = await getUnsyncedCount();
      if (unsynced > 0) {
        setAuthError(
          `Cannot log out or switch user while ${unsynced} unsynced command(s) remain in the queue.`,
        );
        return;
      }
      clearSession();
      setMe(null);
      setOutlet(null);
      setLockedUsername(null);
      setIsLocked(false);
      setAuthError(null);
    })();
  }, []);

  // Idle auto-lock timer (default 5 minutes, configurable via VITE_IDLE_LOCK_MS)
  useEffect(() => {
    if (!me || isLocked) return;
    const timeoutMs = getIdleTimeoutMs();
    let timer = window.setTimeout(handleLock, timeoutMs);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(handleLock, timeoutMs);
    };

    window.addEventListener('pointerdown', resetTimer);
    window.addEventListener('keydown', resetTimer);
    window.addEventListener('touchstart', resetTimer);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', resetTimer);
      window.removeEventListener('keydown', resetTimer);
      window.removeEventListener('touchstart', resetTimer);
    };
  }, [me, isLocked, handleLock]);

  const handlePinSubmit = async (username: string, pin: string) => {
    if (!outletCode) return;
    setAuthLoading(true);
    setAuthError(null);
    try {
      const tryOfflineVerify = async () => {
        const offlineRes = await verifyOfflinePin({ outletCode, username, pin });
        if (!offlineRes.ok) {
          setAuthError(offlineRes.message);
          return;
        }
        setMe(offlineRes.me);
        setOutlet(offlineRes.outlet);
        setIsLocked(false);
        setLockedUsername(offlineRes.me.user.username);
      };

      if (getConnectionState() === 'offline') {
        await tryOfflineVerify();
        return;
      }

      try {
        const loginRes = await pinLogin({ outletCode, username, pin });
        const meRes = await fetchMe();
        const matchedOutlet =
          meRes.outlets.find((o) => o.id === loginRes.user.outletId) ??
          meRes.outlets[0] ??
          null;
        if (matchedOutlet) {
          await ensureDeviceConfig({
            outletId: matchedOutlet.id,
            outletCode: matchedOutlet.code,
            deviceId: loginRes.user.deviceId ?? undefined,
          });
          await saveOfflinePinVerifier({
            outletCode,
            username,
            pin,
            me: meRes,
            outlet: matchedOutlet,
          });
        }
        setMe(meRes);
        setOutlet(matchedOutlet);
        setIsLocked(false);
        setLockedUsername(meRes.user.username);
      } catch (onlineErr) {
        if (onlineErr instanceof ApiError && onlineErr.status === 0) {
          await tryOfflineVerify();
          return;
        }
        throw onlineErr;
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'PIN login failed');
    } finally {
      setAuthLoading(false);
    }
  };

  if (!outletCode) {
    return (
      <DeviceSetupScreen
        onSave={(code) => {
          saveStoredOutletCode(code);
          setOutletCode(code);
        }}
      />
    );
  }

  if (!me || !outlet || isLocked) {
    return (
      <PinKeypadLogin
        outletCode={outletCode}
        mode={isLocked ? 'lock' : 'login'}
        lockedUsername={lockedUsername}
        loading={authLoading}
        error={authError}
        isOffline={connection === 'offline'}
        onSubmit={(u, p) => void handlePinSubmit(u, p)}
        onClockAction={async (u, p) => {
          if (!outletCode) throw new Error('Select an outlet first');
          await pinLogin({ outletCode, username: u, pin: p });
          const [meRes, attRes] = await Promise.all([fetchMe(), fetchMyAttendance()]);
          const fmtIst = (d: Date) =>
            new Intl.DateTimeFormat('en-IN', {
              timeZone: 'Asia/Kolkata',
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            }).format(d);
          const isOpen = Boolean(attRes.open);
          return {
            staffName: meRes.user.name,
            roleName: meRes.role.name,
            isOpen,
            clockInAtIst: attRes.open ? fmtIst(new Date(attRes.open.clockInAt)) : null,
            currentTimeIst: fmtIst(new Date()),
            confirm: async () => {
              if (isOpen) {
                const res = await clockOutAttendance();
                clearSession();
                const mins = res.workedMinutes ?? 0;
                return `${meRes.user.name} clocked out (${Math.floor(mins / 60)}h ${mins % 60}m worked).`;
              }
              await clockInAttendance();
              clearSession();
              return `${meRes.user.name} clocked in at ${fmtIst(new Date())} IST.`;
            },
            cancel: () => {
              clearSession();
            },
          };
        }}
        onChangeOutlet={() => {
          void (async () => {
            const unsynced = await getUnsyncedCount();
            if (unsynced > 0) {
              setAuthError(
                `Cannot change outlet or wipe device while ${unsynced} unsynced command(s) remain.`,
              );
              return;
            }
            clearStoredOutletCode();
            setOutletCode(null);
            clearSession();
            setMe(null);
            setOutlet(null);
            setLockedUsername(null);
            setIsLocked(false);
            setAuthError(null);
          })();
        }}
        onSwitchUser={handleSwitchUser}
      />
    );
  }

  const isKitchenRoute =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/kitchen');

  if (isKitchenRoute) {
    if (!me.permissions.includes('kitchen.update')) {
      return (
        <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-8 max-w-md text-center space-y-4">
            <h1 className="text-2xl font-bold text-rose-400">Kitchen Access Denied</h1>
            <p className="text-sm text-slate-300">
              Your role ({me.role.name}) does not have the kitchen.update permission.
            </p>
            <button
              type="button"
              onClick={handleSwitchUser}
              className="h-11 px-5 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold cursor-pointer"
            >
              Switch User
            </button>
          </div>
        </div>
      );
    }

    return (
      <KitchenScreen
        me={me}
        outlet={outlet}
        onSwitchUser={handleSwitchUser}
      />
    );
  }

  const entitlementModal = entitlementError ? (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 text-white shadow-xl space-y-4">
        <h2 className="text-xl font-bold text-amber-400">
          {entitlementError.code === 'ACCOUNT_READ_ONLY'
            ? 'Account in Read-Only Mode'
            : entitlementError.code === 'MODULE_NOT_IN_PLAN'
              ? 'Feature Not in Plan'
              : 'Plan Limit Reached'}
        </h2>
        <p className="text-sm text-slate-200">{entitlementError.message}</p>
        <p className="text-sm font-semibold text-amber-300">
          Ask the owner to renew or upgrade the subscription in the dashboard.
        </p>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setEntitlementError(null)}
            className="h-10 rounded-xl bg-amber-500 px-5 font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      {entitlementModal}
      <PosWorkspace
        me={me}
        outlet={outlet}
        connection={connection}
        onLock={handleLock}
        onSwitchUser={handleSwitchUser}
      />
    </>
  );
}

export default App;

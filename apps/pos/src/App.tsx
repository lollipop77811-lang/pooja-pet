import type { MeResponse, OutletSummary } from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useState } from 'react';
import { DeviceSetupScreen } from './components/DeviceSetupScreen.tsx';
import { KitchenScreen } from './components/KitchenScreen.tsx';
import { PinKeypadLogin } from './components/PinKeypadLogin.tsx';
import { PosWorkspace } from './components/PosWorkspace.tsx';
import {
  clearStoredOutletCode,
  getConnectionState,
  getIdleTimeoutMs,
  getStoredOutletCode,
  initConnectionMonitor,
  saveStoredOutletCode,
  subscribeConnection,
  type ConnectionState,
} from './data-access/http.ts';
import { clearSession, fetchMe, pinLogin } from './data-access/pos-api.ts';

export function App() {
  const [outletCode, setOutletCode] = useState<string | null>(() => getStoredOutletCode());
  const [me, setMe] = useState<MeResponse | null>(null);
  const [outlet, setOutlet] = useState<OutletSummary | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [lockedUsername, setLockedUsername] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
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
    clearSession();
    setMe(null);
    setOutlet(null);
    setLockedUsername(null);
    setIsLocked(false);
    setAuthError(null);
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
      const loginRes = await pinLogin({ outletCode, username, pin });
      const meRes = await fetchMe();
      const matchedOutlet =
        meRes.outlets.find((o) => o.id === loginRes.user.outletId) ??
        meRes.outlets[0] ??
        null;
      setMe(meRes);
      setOutlet(matchedOutlet);
      setIsLocked(false);
      setLockedUsername(meRes.user.username);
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
        onSubmit={(u, p) => void handlePinSubmit(u, p)}
        onChangeOutlet={() => {
          clearStoredOutletCode();
          setOutletCode(null);
          handleSwitchUser();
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

  return (
    <PosWorkspace
      me={me}
      outlet={outlet}
      connection={connection}
      onLock={handleLock}
      onSwitchUser={handleSwitchUser}
    />
  );
}

export default App;

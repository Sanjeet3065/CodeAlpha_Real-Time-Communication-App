import { useEffect } from 'react';

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

/**
 * Keeps mobile/tablet screens awake while a participant is actively inside an admitted
 * meeting so OS display sleep does not pause or throttle WebRTC video/audio streams.
 */
export function useScreenWakeLock(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined') return;
    const nav = navigator as unknown as NavigatorWithWakeLock;
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
      return;
    }

    let disposed = false;
    let sentinel: WakeLockSentinelLike | null = null;

    const requestLock = async () => {
      if (disposed) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (sentinel && !sentinel.released) return;
      try {
        const acquired = await nav.wakeLock!.request('screen');
        if (disposed) {
          await acquired.release().catch(() => undefined);
          return;
        }
        sentinel = acquired;
      } catch {
        // Gracefully ignore low-battery or browser-restricted wake lock denials
      }
    };

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void requestLock();
      }
    };

    void requestLock();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      const current = sentinel;
      sentinel = null;
      if (current) {
        void current.release().catch(() => undefined);
      }
    };
  }, [enabled]);
}

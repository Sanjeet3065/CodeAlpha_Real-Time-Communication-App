/**
 * Subtle Web Audio notification chimes for participant join/leave events.
 * Reads user-scoped localStorage preference saved by SettingsPage.
 */

const PREFERENCES_STORAGE_KEY_PREFIX = 'cly_meeting_preferences';

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
      sharedAudioContext = new AudioCtx();
    }
    if (sharedAudioContext.state === 'suspended') {
      void sharedAudioContext.resume().catch(() => {});
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function readNotificationSoundsEnabled(userId?: string, fallback = true): boolean {
  if (!userId || typeof window === 'undefined' || !window.localStorage) {
    return fallback;
  }
  try {
    const raw = window.localStorage.getItem(`${PREFERENCES_STORAGE_KEY_PREFIX}_${userId}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { notificationSounds?: unknown } | null;
    if (parsed && typeof parsed.notificationSounds === 'boolean') {
      return parsed.notificationSounds;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function playNotificationChime(
  type: 'join' | 'leave',
  userId?: string,
  fallback = true
): void {
  if (!readNotificationSoundsEnabled(userId, fallback)) {
    return;
  }
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const freqs = type === 'join' ? [523.25, 659.25] : [587.33, 440];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.085;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.055, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  } catch {
    // Ignore autoplay restrictions or restricted Web Audio environments
  }
}

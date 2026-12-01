import type { AttachableMediaTrack } from '@/types/meeting';

export interface PlayableMediaElementLike {
  srcObject: unknown;
  paused: boolean;
  ended: boolean;
  play(): Promise<void>;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface MaintainMediaPlaybackOptions {
  /** If true, defer auto-resume attempts while the browser tab is hidden. */
  skipWhenDocumentHidden?: boolean;
  /** Invoked when browser autoplay policy (NotAllowedError) rejects playback. */
  onPlaybackBlocked?: () => void;
}

const MAX_AUTO_RESUME_ATTEMPTS = 4;
const RESUME_COOLDOWN_MS = 10_000;
const FALLBACK_RECOVERY_DELAY_MS = 1_500;

/**
 * Attaches any LiveKit `<video>` or `<audio>` track to its DOM element and keeps
 * playback active across browser stalls, notifications, audio-route switches, and
 * background/foreground tab transitions.
 */
export function attachMaintainMediaPlayback(
  track: AttachableMediaTrack,
  element: HTMLMediaElement,
  options: MaintainMediaPlaybackOptions = {}
): () => void {
  const skipWhenHidden = options.skipWhenDocumentHidden ?? false;
  let disposed = false;
  let resumeAttempts = 0;
  let cooldownTimer: ReturnType<typeof setTimeout> | null = null;
  let recoveryTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (cooldownTimer) {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
    if (recoveryTimer) {
      clearTimeout(recoveryTimer);
      recoveryTimer = null;
    }
  };

  const tryPlay = () => {
    if (disposed) return;
    if (skipWhenHidden && typeof document !== 'undefined' && document.hidden) return;
    const playable = element as unknown as PlayableMediaElementLike;
    if (playable.ended || !playable.srcObject) return;
    if (typeof playable.play !== 'function') return;

    try {
      const result = playable.play();
      if (result && typeof result.catch === 'function') {
        void result.catch((err: unknown) => {
          const name = (err as { name?: string } | null)?.name;
          if (name === 'NotAllowedError') {
            options.onPlaybackBlocked?.();
          }
        });
      }
    } catch {
      // Ignore synchronous play() exceptions in constrained environments
    }
  };

  const onPlaying = () => {
    resumeAttempts = 0;
    clearTimers();
  };

  const onCanPlayOrMetadata = () => {
    if (element.paused) {
      tryPlay();
    }
  };

  const onUnexpectedPause = () => {
    if (disposed) return;
    if (skipWhenHidden && typeof document !== 'undefined' && document.hidden) return;
    if (element.ended || !element.srcObject) return;

    if (resumeAttempts >= MAX_AUTO_RESUME_ATTEMPTS) {
      if (!recoveryTimer) {
        recoveryTimer = setTimeout(() => {
          recoveryTimer = null;
          resumeAttempts = 0;
          if (!disposed && element.paused) {
            tryPlay();
          }
        }, FALLBACK_RECOVERY_DELAY_MS);
      }
      return;
    }

    resumeAttempts += 1;
    if (!cooldownTimer) {
      cooldownTimer = setTimeout(() => {
        cooldownTimer = null;
        resumeAttempts = 0;
      }, RESUME_COOLDOWN_MS);
    }

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(tryPlay);
    } else {
      tryPlay();
    }
  };

  const onVisibilityOrFocus = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    resumeAttempts = 0;
    clearTimers();
    if (element.paused) {
      tryPlay();
    }
  };

  try {
    track.attach(element);
  } catch {
    // Ignore transient attach errors on teardown
  }

  element.addEventListener('playing', onPlaying);
  element.addEventListener('loadedmetadata', onCanPlayOrMetadata);
  element.addEventListener('canplay', onCanPlayOrMetadata);
  element.addEventListener('waiting', onCanPlayOrMetadata);
  element.addEventListener('stalled', onCanPlayOrMetadata);
  element.addEventListener('pause', onUnexpectedPause);

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);
  }

  tryPlay();

  return () => {
    disposed = true;
    clearTimers();
    element.removeEventListener('playing', onPlaying);
    element.removeEventListener('loadedmetadata', onCanPlayOrMetadata);
    element.removeEventListener('canplay', onCanPlayOrMetadata);
    element.removeEventListener('waiting', onCanPlayOrMetadata);
    element.removeEventListener('stalled', onCanPlayOrMetadata);
    element.removeEventListener('pause', onUnexpectedPause);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pageshow', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
    }
    try {
      track.detach(element);
    } catch {
      // Ignore detach error on unmounted element
    }
    element.srcObject = null;
  };
}

/**
 * Video-specific wrapper: pauses auto-resume attempts while the browser tab is hidden
 * and immediately resumes muted video when visible again.
 */
export function attachMaintainVideoPlayback(
  track: AttachableMediaTrack,
  element: HTMLVideoElement
): () => void {
  return attachMaintainMediaPlayback(track, element, { skipWhenDocumentHidden: true });
}

/**
 * Audio-specific wrapper: keeps incoming participant and screen-share audio playing
 * even across mobile notifications, screen lock/dimming, and Bluetooth route switches.
 */
export function attachMaintainAudioPlayback(
  track: AttachableMediaTrack,
  element: HTMLAudioElement,
  options?: { onPlaybackBlocked?: () => void }
): () => void {
  return attachMaintainMediaPlayback(track, element, {
    skipWhenDocumentHidden: false,
    onPlaybackBlocked: options?.onPlaybackBlocked,
  });
}

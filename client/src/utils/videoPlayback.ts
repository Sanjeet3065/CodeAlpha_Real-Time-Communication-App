import type { AttachableMediaTrack } from '@/types/meeting';

export interface PlayableVideoElementLike {
  srcObject: unknown;
  paused: boolean;
  ended: boolean;
  play(): Promise<void>;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

const MAX_AUTO_RESUME_ATTEMPTS = 4;

/**
 * Attaches a LiveKit video track to a DOM `<video>` element and prevents mobile/desktop
 * browsers from leaving muted video playback stuck in a paused state after notifications,
 * audio-route changes, background tab switches, or layout adjustments.
 */
export function attachMaintainVideoPlayback(
  track: AttachableMediaTrack,
  element: HTMLVideoElement
): () => void {
  let disposed = false;
  let resumeAttempts = 0;

  const tryPlay = () => {
    if (disposed) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const playable = element as unknown as PlayableVideoElementLike;
    if (playable.ended || !playable.srcObject) return;
    if (typeof playable.play !== 'function') return;

    try {
      const result = playable.play();
      if (result && typeof result.catch === 'function') {
        void result.catch(() => {
          // Ignore browser autoplay interruption when tab transitions
        });
      }
    } catch {
      // Ignore synchronous play() exceptions in constrained environments
    }
  };

  const onPlaying = () => {
    resumeAttempts = 0;
  };

  const onCanPlayOrMetadata = () => {
    if (element.paused) {
      tryPlay();
    }
  };

  const onUnexpectedPause = () => {
    if (disposed || resumeAttempts >= MAX_AUTO_RESUME_ATTEMPTS) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (element.ended || !element.srcObject) return;
    resumeAttempts += 1;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(tryPlay);
    } else {
      tryPlay();
    }
  };

  const onVisibilityOrFocus = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    resumeAttempts = 0;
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
    element.removeEventListener('playing', onPlaying);
    element.removeEventListener('loadedmetadata', onCanPlayOrMetadata);
    element.removeEventListener('canplay', onCanPlayOrMetadata);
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

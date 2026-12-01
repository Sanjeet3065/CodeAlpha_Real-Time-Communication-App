import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachMaintainAudioPlayback, attachMaintainVideoPlayback } from './videoPlayback.ts';
import type { AttachableMediaTrack } from '../types/meeting.ts';

function createMockVideoElement() {
  const listeners = new Map<string, Set<() => void>>();
  let playCalls = 0;

  const element = {
    srcObject: null as unknown,
    paused: true,
    ended: false,
    play: async () => {
      playCalls += 1;
      element.paused = false;
    },
    addEventListener(type: string, fn: () => void) {
      const set = listeners.get(type) ?? new Set<() => void>();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string) {
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn();
      }
    },
    listenerCount() {
      let count = 0;
      for (const set of listeners.values()) count += set.size;
      return count;
    },
    getPlayCalls() {
      return playCalls;
    },
  };

  return element;
}

describe('Video Playback Auto-Resume Utility', () => {
  it('attaches track, calls play() immediately, auto-resumes stalled/canplay paused states, and cleans up on detach', async () => {
    const el = createMockVideoElement();
    let attached = 0;
    let detached = 0;

    const track: AttachableMediaTrack = {
      sid: 'TR_1',
      kind: 'video',
      attach(target?: HTMLMediaElement) {
        attached += 1;
        if (target) {
          target.srcObject = { id: 'stream-1' } as unknown as MediaProvider;
        }
        return target ?? (el as unknown as HTMLMediaElement);
      },
      detach(target?: HTMLMediaElement) {
        detached += 1;
        return target ?? (el as unknown as HTMLMediaElement);
      },
    };

    const cleanup = attachMaintainVideoPlayback(track, el as unknown as HTMLVideoElement);
    assert.strictEqual(attached, 1);
    assert.strictEqual(el.getPlayCalls(), 1);
    assert.strictEqual(el.paused, false);

    // Simulate browser pausing playback transiently while track is still live
    el.paused = true;
    el.emit('pause');
    // Also simulate canplay event recovery
    el.paused = true;
    el.emit('canplay');
    assert.ok(el.getPlayCalls() >= 2, 'Should auto-resume playback when paused while active');

    cleanup();
    assert.strictEqual(detached, 1);
    assert.strictEqual(el.srcObject, null);
    assert.strictEqual(el.listenerCount(), 0, 'Must detach all listeners cleanly on cleanup');
  });

  it('attaches audio track with auto-resume and invokes onPlaybackBlocked on NotAllowedError', async () => {
    const el = createMockVideoElement();
    let blockedCalls = 0;
    let blockNextPlay = true;

    const origPlay = el.play;
    el.play = async () => {
      if (blockNextPlay) {
        const err = new Error('Autoplay prevented');
        err.name = 'NotAllowedError';
        throw err;
      }
      return origPlay();
    };

    const track: AttachableMediaTrack = {
      sid: 'TR_AUD_1',
      kind: 'audio',
      attach(target?: HTMLMediaElement) {
        if (target) {
          target.srcObject = { id: 'audio-stream-1' } as unknown as MediaProvider;
        }
        return target ?? (el as unknown as HTMLMediaElement);
      },
      detach(target?: HTMLMediaElement) {
        return target ?? (el as unknown as HTMLMediaElement);
      },
    };

    const cleanup = attachMaintainAudioPlayback(track, el as unknown as HTMLAudioElement, {
      onPlaybackBlocked: () => {
        blockedCalls += 1;
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.strictEqual(blockedCalls, 1);

    blockNextPlay = false;
    el.paused = true;
    el.emit('canplay');
    assert.strictEqual(el.paused, false);

    cleanup();
    assert.strictEqual(el.srcObject, null);
    assert.strictEqual(el.listenerCount(), 0);
  });

  it('recovers from waiting stalls and keeps auto-resuming past 4 pauses without leaving timers dangling', async () => {
    const el = createMockVideoElement();
    const track: AttachableMediaTrack = {
      sid: 'TR_WAIT',
      kind: 'video',
      attach(target?: HTMLMediaElement) {
        if (target) {
          target.srcObject = { id: 'stream-wait' } as unknown as MediaProvider;
        }
        return target ?? (el as unknown as HTMLMediaElement);
      },
      detach(target?: HTMLMediaElement) {
        return target ?? (el as unknown as HTMLMediaElement);
      },
    };

    const cleanup = attachMaintainVideoPlayback(track, el as unknown as HTMLVideoElement);
    const initialCalls = el.getPlayCalls();

    el.paused = true;
    el.emit('waiting');
    assert.strictEqual(el.getPlayCalls(), initialCalls + 1);
    assert.strictEqual(el.paused, false);

    // Burst 5 transient pauses — first 4 resume immediately, 5th schedules delayed recovery
    for (let i = 0; i < 5; i += 1) {
      el.paused = true;
      el.emit('pause');
    }
    assert.ok(el.getPlayCalls() >= initialCalls + 5);

    cleanup();
    assert.strictEqual(el.listenerCount(), 0);
  });
});

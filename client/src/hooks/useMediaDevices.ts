import { useState, useEffect, useCallback, useRef } from 'react';
import {
  enumerateAvailableDevices,
  isAudioOutputSelectionSupported,
} from '@/utils/mediaDevices';
import type { DeviceInventorySnapshot, MediaDeviceOption } from '@/types/meeting';

const EXTERNAL_AUDIO_REGEX =
  /bluetooth|headset|headphone|earbud|airpod|hands-free|wired|usb|external|buds|pod/i;

function findNewlyConnectedAudioDevice(
  list: MediaDeviceOption[],
  prevIds: Set<string>,
  prevDefaultLabel: string
): MediaDeviceOption | null {
  const addedPhysical = list.filter(
    (d) =>
      d.deviceId !== 'default' &&
      d.deviceId !== 'communications' &&
      !prevIds.has(d.deviceId)
  );
  if (addedPhysical.length > 0) {
    return addedPhysical.find((d) => EXTERNAL_AUDIO_REGEX.test(d.label)) ?? addedPhysical[0];
  }
  const defaultDev = list.find((d) => d.deviceId === 'default');
  if (
    defaultDev &&
    prevDefaultLabel &&
    defaultDev.label !== prevDefaultLabel &&
    EXTERNAL_AUDIO_REGEX.test(defaultDev.label)
  ) {
    return defaultDev;
  }
  return null;
}

function findDefaultRouteReverted(
  list: MediaDeviceOption[],
  prevDefaultLabel: string,
  selectedId: string
): MediaDeviceOption | null {
  if (selectedId !== 'default' || !prevDefaultLabel) return null;
  const defaultDev = list.find((d) => d.deviceId === 'default');
  if (
    defaultDev &&
    defaultDev.label &&
    defaultDev.label !== prevDefaultLabel &&
    EXTERNAL_AUDIO_REGEX.test(prevDefaultLabel) &&
    !EXTERNAL_AUDIO_REGEX.test(defaultDev.label)
  ) {
    return defaultDev;
  }
  return null;
}

function pickFallbackDevice(list: MediaDeviceOption[]): MediaDeviceOption | undefined {
  return list.find((d) => d.deviceId === 'default') ?? list[0];
}

interface UseMediaDevicesOptions {
  initialAudioInputId?: string;
  initialVideoInputId?: string;
  initialAudioOutputId?: string;
  onActiveDeviceRemoved?: (
    kind: 'audioinput' | 'videoinput' | 'audiooutput',
    fallbackDeviceId?: string
  ) => void;
  onAudioRouteChanged?: (
    kind: 'audioinput' | 'audiooutput',
    deviceId: string,
    label: string
  ) => void;
}

export function useMediaDevices(options: UseMediaDevicesOptions = {}) {
  const canSelectAudioOutput = isAudioOutputSelectionSupported();
  const [devices, setDevices] = useState<DeviceInventorySnapshot>({
    audioInputs: [],
    videoInputs: [],
    audioOutputs: [],
    selectedAudioInputId: options.initialAudioInputId || '',
    selectedVideoInputId: options.initialVideoInputId || '',
    selectedAudioOutputId: options.initialAudioOutputId || '',
    canSelectAudioOutput,
    isEnumerating: true,
    error: null,
  });

  const onRemovedRef = useRef(options.onActiveDeviceRemoved);
  useEffect(() => {
    onRemovedRef.current = options.onActiveDeviceRemoved;
  }, [options.onActiveDeviceRemoved]);

  const onRouteChangedRef = useRef(options.onAudioRouteChanged);
  useEffect(() => {
    onRouteChangedRef.current = options.onAudioRouteChanged;
  }, [options.onAudioRouteChanged]);

  const prevInputIdsRef = useRef<Set<string> | null>(null);
  const prevOutputIdsRef = useRef<Set<string> | null>(null);
  const prevDefaultInLabelRef = useRef<string>('');
  const prevDefaultOutLabelRef = useRef<string>('');
  const selectedIdsRef = useRef({
    audioinput: options.initialAudioInputId || '',
    videoinput: options.initialVideoInputId || '',
    audiooutput: options.initialAudioOutputId || '',
  });

  const refreshDevices = useCallback(async (detectDisconnect = false) => {
    setDevices((prev) => ({ ...prev, isEnumerating: true, error: null }));
    const res = await enumerateAvailableDevices();

    const prevSelected = selectedIdsRef.current;

    const newPreferredIn =
      detectDisconnect && prevInputIdsRef.current
        ? findNewlyConnectedAudioDevice(
            res.audioInputs,
            prevInputIdsRef.current,
            prevDefaultInLabelRef.current
          )
        : null;

    const revertedDefaultIn =
      detectDisconnect && !newPreferredIn && prevInputIdsRef.current
        ? findDefaultRouteReverted(
            res.audioInputs,
            prevDefaultInLabelRef.current,
            prevSelected.audioinput
          )
        : null;

    const newPreferredOut =
      detectDisconnect && prevOutputIdsRef.current
        ? findNewlyConnectedAudioDevice(
            res.audioOutputs,
            prevOutputIdsRef.current,
            prevDefaultOutLabelRef.current
          )
        : null;

    const revertedDefaultOut =
      detectDisconnect && !newPreferredOut && prevOutputIdsRef.current
        ? findDefaultRouteReverted(
            res.audioOutputs,
            prevDefaultOutLabelRef.current,
            prevSelected.audiooutput
          )
        : null;

    let nextAudioIn = prevSelected.audioinput;
    let audioRemoved = false;
    let removedAudioFallback: string | undefined;

    if (newPreferredIn) {
      nextAudioIn = newPreferredIn.deviceId;
    } else if (revertedDefaultIn) {
      nextAudioIn = revertedDefaultIn.deviceId;
    } else {
      const audioExists =
        !nextAudioIn || res.audioInputs.some((d) => d.deviceId === nextAudioIn);
      if (!audioExists) {
        nextAudioIn = pickFallbackDevice(res.audioInputs)?.deviceId || '';
        if (detectDisconnect && prevSelected.audioinput) {
          audioRemoved = true;
          removedAudioFallback = nextAudioIn || undefined;
        }
      } else if (!nextAudioIn && res.audioInputs.length > 0) {
        nextAudioIn = pickFallbackDevice(res.audioInputs)?.deviceId || '';
      }
    }

    let nextVideoIn = prevSelected.videoinput;
    let videoRemoved = false;
    let removedVideoFallback: string | undefined;
    const videoExists =
      !nextVideoIn || res.videoInputs.some((d) => d.deviceId === nextVideoIn);
    if (!videoExists) {
      nextVideoIn = res.videoInputs[0]?.deviceId || '';
      if (detectDisconnect && prevSelected.videoinput) {
        videoRemoved = true;
        removedVideoFallback = nextVideoIn || undefined;
      }
    } else if (!nextVideoIn && res.videoInputs.length > 0) {
      nextVideoIn = res.videoInputs[0].deviceId;
    }

    let nextAudioOut = prevSelected.audiooutput;
    let outRemoved = false;
    let removedOutFallback: string | undefined;

    if (newPreferredOut) {
      nextAudioOut = newPreferredOut.deviceId;
    } else if (revertedDefaultOut) {
      nextAudioOut = revertedDefaultOut.deviceId;
    } else {
      const outExists =
        !nextAudioOut || res.audioOutputs.some((d) => d.deviceId === nextAudioOut);
      if (!outExists) {
        nextAudioOut = pickFallbackDevice(res.audioOutputs)?.deviceId || '';
        if (detectDisconnect && prevSelected.audiooutput) {
          outRemoved = true;
          removedOutFallback = nextAudioOut || undefined;
        }
      } else if (!nextAudioOut && res.audioOutputs.length > 0) {
        nextAudioOut = pickFallbackDevice(res.audioOutputs)?.deviceId || '';
      }
    }

    prevInputIdsRef.current = new Set(res.audioInputs.map((d) => d.deviceId));
    prevOutputIdsRef.current = new Set(res.audioOutputs.map((d) => d.deviceId));
    prevDefaultInLabelRef.current =
      res.audioInputs.find((d) => d.deviceId === 'default')?.label || '';
    prevDefaultOutLabelRef.current =
      res.audioOutputs.find((d) => d.deviceId === 'default')?.label || '';

    selectedIdsRef.current = {
      audioinput: nextAudioIn,
      videoinput: nextVideoIn,
      audiooutput: nextAudioOut,
    };

    setDevices({
      audioInputs: res.audioInputs,
      videoInputs: res.videoInputs,
      audioOutputs: res.audioOutputs,
      selectedAudioInputId: nextAudioIn,
      selectedVideoInputId: nextVideoIn,
      selectedAudioOutputId: nextAudioOut,
      canSelectAudioOutput,
      isEnumerating: false,
      error: res.error,
    });

    if (newPreferredIn) {
      onRouteChangedRef.current?.('audioinput', newPreferredIn.deviceId, newPreferredIn.label);
    } else if (revertedDefaultIn) {
      onRouteChangedRef.current?.(
        'audioinput',
        revertedDefaultIn.deviceId,
        revertedDefaultIn.label
      );
    } else if (audioRemoved) {
      onRemovedRef.current?.('audioinput', removedAudioFallback);
    }

    if (newPreferredOut) {
      onRouteChangedRef.current?.('audiooutput', newPreferredOut.deviceId, newPreferredOut.label);
    } else if (revertedDefaultOut) {
      onRouteChangedRef.current?.(
        'audiooutput',
        revertedDefaultOut.deviceId,
        revertedDefaultOut.label
      );
    } else if (outRemoved) {
      onRemovedRef.current?.('audiooutput', removedOutFallback);
    }

    if (videoRemoved) {
      onRemovedRef.current?.('videoinput', removedVideoFallback);
    }
  }, [canSelectAudioOutput]);

  useEffect(() => {
    void refreshDevices(false);

    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
    if (!md || typeof md.addEventListener !== 'function') {
      return;
    }

    const handleDeviceChange = () => {
      void refreshDevices(true);
    };
    md.addEventListener('devicechange', handleDeviceChange);
    return () => {
      md.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [refreshDevices]);

  const setSelectedDeviceId = useCallback(
    (kind: 'audioinput' | 'videoinput' | 'audiooutput', deviceId: string) => {
      selectedIdsRef.current = {
        ...selectedIdsRef.current,
        [kind]: deviceId,
      };
      setDevices((prev) => ({
        ...prev,
        ...(kind === 'audioinput' ? { selectedAudioInputId: deviceId } : {}),
        ...(kind === 'videoinput' ? { selectedVideoInputId: deviceId } : {}),
        ...(kind === 'audiooutput' ? { selectedAudioOutputId: deviceId } : {}),
      }));
    },
    []
  );

  return {
    devices,
    refreshDevices,
    setSelectedDeviceId,
  };
}

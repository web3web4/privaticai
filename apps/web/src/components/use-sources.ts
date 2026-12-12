/**
 * The option lists behind the controls: cameras, models, the record file.
 *
 * Loaded once and reloaded on demand: a camera plugged in after the page opened
 * only appears after "Reload list", and the button says so rather than pretending
 * the list is live. The *selected* values do not come from here — they come from
 * `stats.runtime`, which the server re-sends after every change.
 */
'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ModelInfo } from '@web3web4/privatic-core/types';
import type { DeviceDto } from '../shared/protocol';
import { fetchSources } from './sources-api';

export function useSources() {
  const [devices, setDevices] = useState<DeviceDto[]>([]);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [recordPath, setRecordPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    const result = await fetchSources();
    if (result.sources) {
      setDevices(result.sources.devices);
      setDevicesError(result.sources.devicesError);
      setModels(result.sources.models);
      setModelsError(result.sources.modelsError);
      setRecordPath(result.sources.recordPath);
    }
    setError(result.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return {
    devices,
    devicesError,
    models,
    modelsError,
    recordPath,
    error,
    loading,
    reload,
  };
}

/** What a page passes to the cards that offer a camera, a model or a file. */
export type Sources = ReturnType<typeof useSources>;

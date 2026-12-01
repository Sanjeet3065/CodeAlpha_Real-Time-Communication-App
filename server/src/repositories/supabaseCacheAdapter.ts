import mongoose from 'mongoose';
import { isHex24 } from '../config/supabase.js';
import type { TableAdapter } from './supabaseMappers.js';

function normalizeCacheIdKey(rawId: unknown): string {
  const str = String(rawId ?? '');
  return isHex24(str) ? str.toLowerCase() : str;
}

export type PlainDoc = Record<string, any>;

export interface SupabaseCacheStats {
  modelName: string;
  enabled: boolean;
  hits: number;
  misses: number;
  filteredHits: number;
  filteredMisses: number;
  coalescedWaits: number;
  invalidations: number;
  snapshotSize: number | null;
  bypassedForSize: boolean;
}

export interface CachedTableAdapter extends TableAdapter {
  invalidate(): void;
  getStats(): SupabaseCacheStats;
}

export interface CachedTableAdapterOptions {
  modelName: string;
  enabled?: boolean;
  ttlMs?: number;
  filteredTtlMs?: number;
  maxCachedRows?: number;
  maxFilteredEntries?: number;
  onMutate?: () => void;
}

const DEFAULT_CACHE_TTL_MS = 15_000;
const DEFAULT_MAX_CACHED_ROWS = 3_000;
const DEFAULT_MAX_FILTERED_ENTRIES = 400;

export function resolveSupabaseCacheTtlMs(): number {
  const raw = process.env.SUPABASE_CACHE_TTL_MS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return DEFAULT_CACHE_TTL_MS;
}

export function shouldEnableSingleInstanceSupabaseCache(adapterKind: TableAdapter['kind']): boolean {
  if (adapterKind !== 'supabase') return false;
  if (process.env.SOCKET_IO_MULTI_INSTANCE === 'true') return false;
  if (process.env.ENABLE_SUPABASE_CACHE === 'false') return false;
  return resolveSupabaseCacheTtlMs() > 0;
}

function isObjectIdLike(val: unknown): val is mongoose.Types.ObjectId {
  return (
    val instanceof mongoose.Types.ObjectId ||
    Boolean(val && typeof val === 'object' && val.constructor?.name === 'ObjectId')
  );
}

export function cloneCachedDocValue<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') {
    return val;
  }
  if (val instanceof Date) {
    return new Date(val.getTime()) as unknown as T;
  }
  if (isObjectIdLike(val)) {
    return new mongoose.Types.ObjectId(String(val)) as unknown as T;
  }
  if (val instanceof RegExp) {
    return new RegExp(val.source, val.flags) as unknown as T;
  }
  if (val instanceof Map) {
    const next = new Map();
    for (const [k, v] of val.entries()) {
      next.set(cloneCachedDocValue(k), cloneCachedDocValue(v));
    }
    return next as unknown as T;
  }
  if (val instanceof Set) {
    const next = new Set();
    for (const v of val.values()) {
      next.add(cloneCachedDocValue(v));
    }
    return next as unknown as T;
  }
  if (Array.isArray(val)) {
    return val.map((item) => cloneCachedDocValue(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = cloneCachedDocValue(v);
  }
  return out as T;
}

function serializeFilterCacheKey(filter: PlainDoc): string | null {
  try {
    const encode = (value: unknown): unknown => {
      if (value === null || value === undefined) return value;
      if (value instanceof Date) return { __date: value.toISOString() };
      if (isObjectIdLike(value)) return { __oid: String(value) };
      if (value instanceof RegExp) throw new Error('NON_CACHEABLE_REGEX');
      if (typeof value === 'function') throw new Error('NON_CACHEABLE_FN');
      if (Array.isArray(value)) return value.map(encode);
      if (typeof value === 'object') {
        const sorted: Record<string, unknown> = {};
        for (const key of Object.keys(value as Record<string, unknown>).sort()) {
          sorted[key] = encode((value as Record<string, unknown>)[key]);
        }
        return sorted;
      }
      return value;
    };
    return JSON.stringify(encode(filter));
  } catch {
    return null;
  }
}

function isStringOrObjectId(val: unknown): boolean {
  return typeof val === 'string' || isObjectIdLike(val);
}

/**
 * Safely narrows an in-memory snapshot using top-level scalar equality fields in `filter`.
 * Always preserves a guaranteed superset so the bridge's full `matchesFilter` retains exact
 * MongoDB semantics (e.g., array membership, $or, Dates, and nested dot-paths).
 */
function narrowSnapshotByScalarEquality(
  snapshot: PlainDoc[],
  byId: Map<string, PlainDoc>,
  filter: PlainDoc
): PlainDoc[] {
  if (!filter || typeof filter !== 'object') {
    return snapshot.map(cloneCachedDocValue);
  }

  const rawId = filter._id;
  if (isStringOrObjectId(rawId)) {
    const hit = byId.get(normalizeCacheIdKey(rawId));
    return hit ? [cloneCachedDocValue(hit)] : [];
  }

  const scalarEntries: Array<[string, string | number | boolean | mongoose.Types.ObjectId]> = [];
  for (const [key, val] of Object.entries(filter)) {
    if (key.startsWith('$') || key.includes('.')) continue;
    if (
      typeof val === 'string' ||
      typeof val === 'number' ||
      typeof val === 'boolean' ||
      isObjectIdLike(val)
    ) {
      scalarEntries.push([key, val]);
    }
  }

  if (scalarEntries.length === 0) {
    return snapshot.map(cloneCachedDocValue);
  }

  const matched: PlainDoc[] = [];
  for (const doc of snapshot) {
    let keep = true;
    for (const [key, filterVal] of scalarEntries) {
      const docVal = doc[key];
      if (docVal === undefined || docVal === null) {
        keep = false;
        break;
      }
      if (Array.isArray(docVal) || docVal instanceof Date) {
        continue;
      }
      if (typeof filterVal === 'boolean' || typeof filterVal === 'number') {
        if (typeof docVal === typeof filterVal && docVal !== filterVal) {
          keep = false;
          break;
        }
        continue;
      }
      if (isStringOrObjectId(docVal)) {
        if (String(docVal).toLowerCase() !== String(filterVal).toLowerCase()) {
          keep = false;
          break;
        }
      }
    }
    if (keep) {
      matched.push(cloneCachedDocValue(doc));
    }
  }
  return matched;
}

/**
 * Wraps a Supabase TableAdapter in a single-instance write-through memory cache with:
 * - Short safety TTL (`15s` default) + write-through updates on insert/replace/remove
 * - In-flight promise coalescing so concurrent cold reads share 1 DB round trip
 * - Mutation-epoch fencing so stale in-flight fetches never overwrite newer writes
 * - O(1) `_id` and scalar superset narrowing on warm snapshots
 * - Automatic bypass for tables exceeding `maxCachedRows` or multi-instance clusters
 */
export function createCachedTableAdapter(
  inner: TableAdapter,
  options: CachedTableAdapterOptions
): CachedTableAdapter {
  const ttlMs = options.ttlMs ?? resolveSupabaseCacheTtlMs();
  const filteredTtlMs = options.filteredTtlMs ?? Math.min(ttlMs, 3_000);
  const maxCachedRows = options.maxCachedRows ?? DEFAULT_MAX_CACHED_ROWS;
  const maxFilteredEntries = options.maxFilteredEntries ?? DEFAULT_MAX_FILTERED_ENTRIES;
  const cacheEnabled = options.enabled ?? shouldEnableSingleInstanceSupabaseCache(inner.kind);

  let snapshot: PlainDoc[] | null = null;
  const byId = new Map<string, PlainDoc>();
  let loadedAt = 0;
  let mutationEpoch = 0;
  let bypassedForSize = false;
  let inflightLoadAll: Promise<PlainDoc[]> | null = null;

  const filteredCache = new Map<string, { rows: PlainDoc[]; expiresAt: number }>();
  const inflightFiltered = new Map<string, Promise<PlainDoc[]>>();

  const stats: Omit<SupabaseCacheStats, 'modelName' | 'enabled' | 'snapshotSize' | 'bypassedForSize'> =
    {
      hits: 0,
      misses: 0,
      filteredHits: 0,
      filteredMisses: 0,
      coalescedWaits: 0,
      invalidations: 0,
    };

  const isSnapshotFresh = () =>
    cacheEnabled &&
    !bypassedForSize &&
    snapshot !== null &&
    ttlMs > 0 &&
    Date.now() - loadedAt < ttlMs;

  const rebuildIndex = (docs: PlainDoc[]) => {
    byId.clear();
    for (const d of docs) {
      if (d._id !== undefined && d._id !== null) {
        byId.set(normalizeCacheIdKey(d._id), d);
      }
    }
  };

  const upsertIntoSnapshot = (doc: PlainDoc) => {
    if (snapshot === null || bypassedForSize) return;
    const cloned = cloneCachedDocValue(doc);
    const idKey =
      cloned._id !== undefined && cloned._id !== null ? normalizeCacheIdKey(cloned._id) : null;
    if (idKey) {
      const idx = snapshot.findIndex((item) => normalizeCacheIdKey(item._id) === idKey);
      if (idx >= 0) {
        snapshot[idx] = cloned;
      } else {
        snapshot.push(cloned);
      }
      byId.set(idKey, cloned);
    } else {
      snapshot.push(cloned);
    }

    if (snapshot.length > maxCachedRows) {
      snapshot = null;
      byId.clear();
      bypassedForSize = true;
    } else {
      loadedAt = Date.now();
    }
  };

  const removeFromSnapshot = (id: unknown) => {
    if (snapshot === null || bypassedForSize) return;
    const idKey = normalizeCacheIdKey(id);
    const next = snapshot.filter((item) => normalizeCacheIdKey(item._id) !== idKey);
    snapshot = next;
    byId.delete(idKey);
    loadedAt = Date.now();
  };

  const invalidate = () => {
    mutationEpoch += 1;
    snapshot = null;
    byId.clear();
    loadedAt = 0;
    bypassedForSize = false;
    filteredCache.clear();
    stats.invalidations += 1;
  };

  return {
    kind: inner.kind,
    uniqueFields: inner.uniqueFields,
    invalidate,
    getStats: () => ({
      modelName: options.modelName,
      enabled: cacheEnabled,
      snapshotSize: snapshot ? snapshot.length : null,
      bypassedForSize,
      ...stats,
    }),

    async loadAll() {
      if (!cacheEnabled || ttlMs <= 0) {
        return inner.loadAll();
      }

      if (isSnapshotFresh()) {
        stats.hits += 1;
        return snapshot!.map(cloneCachedDocValue);
      }

      if (inflightLoadAll) {
        stats.coalescedWaits += 1;
        const shared = await inflightLoadAll;
        return shared.map(cloneCachedDocValue);
      }

      stats.misses += 1;
      const startEpoch = mutationEpoch;
      const promise = (async () => {
        const rows = await inner.loadAll();
        if (startEpoch === mutationEpoch) {
          if (rows.length <= maxCachedRows) {
            const cachedRows = rows.map(cloneCachedDocValue);
            snapshot = cachedRows;
            rebuildIndex(cachedRows);
            loadedAt = Date.now();
            bypassedForSize = false;
            filteredCache.clear();
          } else {
            snapshot = null;
            byId.clear();
            bypassedForSize = true;
          }
        }
        return rows;
      })().finally(() => {
        if (inflightLoadAll === promise) {
          inflightLoadAll = null;
        }
      });

      inflightLoadAll = promise;
      const result = await promise;
      return result.map(cloneCachedDocValue);
    },

    async loadFiltered(filter: PlainDoc) {
      if (!cacheEnabled || ttlMs <= 0) {
        return inner.loadFiltered ? inner.loadFiltered(filter) : inner.loadAll();
      }

      if (isSnapshotFresh()) {
        stats.filteredHits += 1;
        return narrowSnapshotByScalarEquality(snapshot!, byId, filter);
      }

      if (!inner.loadFiltered) {
        const all = await this.loadAll();
        if (isSnapshotFresh()) {
          return narrowSnapshotByScalarEquality(snapshot!, byId, filter);
        }
        const tempMap = new Map<string, PlainDoc>();
        for (const row of all) {
          if (row._id !== undefined && row._id !== null) tempMap.set(String(row._id), row);
        }
        return narrowSnapshotByScalarEquality(all, tempMap, filter);
      }

      const key = filteredTtlMs > 0 ? serializeFilterCacheKey(filter) : null;
      if (key !== null) {
        const entry = filteredCache.get(key);
        if (entry && Date.now() < entry.expiresAt) {
          stats.filteredHits += 1;
          return entry.rows.map(cloneCachedDocValue);
        }
        if (entry) {
          filteredCache.delete(key);
        }

        const existingInflight = inflightFiltered.get(key);
        if (existingInflight) {
          stats.coalescedWaits += 1;
          const shared = await existingInflight;
          return shared.map(cloneCachedDocValue);
        }
      }

      stats.filteredMisses += 1;
      const startEpoch = mutationEpoch;
      const runner = (async () => {
        const rows = await inner.loadFiltered!(filter);
        if (key !== null && startEpoch === mutationEpoch && filteredTtlMs > 0) {
          if (filteredCache.size >= maxFilteredEntries) {
            const oldestKey = filteredCache.keys().next().value;
            if (oldestKey !== undefined) {
              filteredCache.delete(oldestKey);
            }
          }
          filteredCache.set(key, {
            rows: rows.map(cloneCachedDocValue),
            expiresAt: Date.now() + filteredTtlMs,
          });
        }
        return rows;
      })().finally(() => {
        if (key !== null && inflightFiltered.get(key) === runner) {
          inflightFiltered.delete(key);
        }
      });

      if (key !== null) {
        inflightFiltered.set(key, runner);
      }
      const rows = await runner;
      return rows.map(cloneCachedDocValue);
    },

    async insert(doc: PlainDoc) {
      const inserted = await inner.insert(doc);
      mutationEpoch += 1;
      filteredCache.clear();
      upsertIntoSnapshot(inserted);
      options.onMutate?.();
      return inserted;
    },

    async replace(doc: PlainDoc) {
      const replaced = await inner.replace(doc);
      mutationEpoch += 1;
      filteredCache.clear();
      upsertIntoSnapshot(replaced);
      options.onMutate?.();
      return replaced;
    },

    async remove(id: unknown) {
      await inner.remove(id);
      mutationEpoch += 1;
      filteredCache.clear();
      removeFromSnapshot(id);
      options.onMutate?.();
    },
  };
}

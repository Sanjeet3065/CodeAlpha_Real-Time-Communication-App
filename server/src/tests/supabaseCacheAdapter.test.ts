import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  createCachedTableAdapter,
  shouldEnableSingleInstanceSupabaseCache,
  type PlainDoc,
} from '../repositories/supabaseCacheAdapter.js';
import type { TableAdapter } from '../repositories/supabaseMappers.js';

function createInstrumentedAdapter(initialRows: PlainDoc[] = []): {
  adapter: TableAdapter;
  counts: { loadAll: number; loadFiltered: number; insert: number; replace: number; remove: number };
  backingStore: Map<string, PlainDoc>;
  setDelayMs: (ms: number) => void;
} {
  const backingStore = new Map<string, PlainDoc>(
    initialRows.map((r) => [String(r._id), { ...r }])
  );
  const counts = { loadAll: 0, loadFiltered: 0, insert: 0, replace: 0, remove: 0 };
  let delayMs = 0;

  const waitDelay = async () => {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  };

  const adapter: TableAdapter = {
    kind: 'supabase',
    async loadAll() {
      counts.loadAll += 1;
      await waitDelay();
      return Array.from(backingStore.values()).map((d) => ({ ...d }));
    },
    async loadFiltered(filter: PlainDoc) {
      counts.loadFiltered += 1;
      await waitDelay();
      const rows = Array.from(backingStore.values());
      if (filter._id !== undefined) {
        return rows.filter((d) => String(d._id) === String(filter._id)).map((d) => ({ ...d }));
      }
      if (typeof filter.meetingCode === 'string') {
        return rows
          .filter((d) => d.meetingCode === filter.meetingCode)
          .map((d) => ({ ...d }));
      }
      return rows.map((d) => ({ ...d }));
    },
    async insert(doc: PlainDoc) {
      counts.insert += 1;
      const inserted = { ...doc, _id: doc._id ?? new mongoose.Types.ObjectId() };
      backingStore.set(String(inserted._id), { ...inserted });
      return { ...inserted };
    },
    async replace(doc: PlainDoc) {
      counts.replace += 1;
      const updated = { ...doc };
      backingStore.set(String(updated._id), { ...updated });
      return { ...updated };
    },
    async remove(id: unknown) {
      counts.remove += 1;
      backingStore.delete(String(id));
    },
  };

  return {
    adapter,
    counts,
    backingStore,
    setDelayMs: (ms: number) => {
      delayMs = ms;
    },
  };
}

describe('Supabase Write-Through Cache Adapter Suite', () => {
  it('1. coalesces concurrent cold loadAll calls into 1 query and serves warm clones from memory', async () => {
    const id1 = new mongoose.Types.ObjectId();
    const { adapter, counts, setDelayMs } = createInstrumentedAdapter([
      { _id: id1, meetingCode: 'cly-abc-123', status: 'ACTIVE' },
    ]);
    setDelayMs(15);

    const cached = createCachedTableAdapter(adapter, {
      modelName: 'Meeting',
      enabled: true,
      ttlMs: 15_000,
    });

    const [a, b, c] = await Promise.all([cached.loadAll(), cached.loadAll(), cached.loadAll()]);
    assert.strictEqual(counts.loadAll, 1, 'Expected concurrent cold reads to coalesce into 1 RPC');
    assert.strictEqual(a.length, 1);
    assert.strictEqual(b.length, 1);
    assert.strictEqual(c.length, 1);

    // Mutate returned clone to prove cache isolation
    a[0].status = 'MUTATED_EXTERNALLY';
    const d = await cached.loadAll();
    assert.strictEqual(counts.loadAll, 1, 'Warm snapshot hit must not call underlying loadAll');
    assert.strictEqual(d[0].status, 'ACTIVE');
    assert.ok(d[0]._id instanceof mongoose.Types.ObjectId, 'ObjectId prototype must be preserved');
  });

  it('2. applies write-through insert, replace, remove immediately without refetching', async () => {
    const id1 = new mongoose.Types.ObjectId();
    const { adapter, counts } = createInstrumentedAdapter([
      { _id: id1, meetingCode: 'cly-111-222', status: 'ACTIVE' },
    ]);

    const cached = createCachedTableAdapter(adapter, {
      modelName: 'Meeting',
      enabled: true,
      ttlMs: 15_000,
    });

    await cached.loadAll();
    assert.strictEqual(counts.loadAll, 1);

    const id2 = new mongoose.Types.ObjectId();
    await cached.insert({ _id: id2, meetingCode: 'cly-333-444', status: 'SCHEDULED' });
    let rows = await cached.loadAll();
    assert.strictEqual(counts.loadAll, 1);
    assert.strictEqual(rows.length, 2);

    await cached.replace({ _id: id2, meetingCode: 'cly-333-444', status: 'ENDED' });
    rows = await cached.loadFiltered!({ _id: id2 });
    assert.strictEqual(counts.loadAll, 1);
    assert.strictEqual(counts.loadFiltered, 0);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].status, 'ENDED');

    await cached.remove(id1);
    rows = await cached.loadAll();
    assert.strictEqual(counts.loadAll, 1);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(String(rows[0]._id), String(id2));
  });

  it('3. prevents stale in-flight loadAll from overwriting newer insert or invalidate epoch', async () => {
    const id1 = new mongoose.Types.ObjectId();
    const { adapter, setDelayMs, backingStore } = createInstrumentedAdapter([
      { _id: id1, meetingCode: 'cly-old-001', status: 'ACTIVE' },
    ]);
    setDelayMs(25);

    const cached = createCachedTableAdapter(adapter, {
      modelName: 'Meeting',
      enabled: true,
      ttlMs: 15_000,
    });

    const slowRead = cached.loadAll();
    const id2 = new mongoose.Types.ObjectId();
    await cached.insert({ _id: id2, meetingCode: 'cly-new-002', status: 'ACTIVE' });
    await slowRead;

    setDelayMs(0);
    const fresh = await cached.loadAll();
    assert.strictEqual(backingStore.size, 2);
    assert.strictEqual(fresh.length, 2, 'Stale read must not poison snapshot with only 1 row');
  });

  it('4. bypasses snapshot caching automatically when multi-instance mode is enabled or table exceeds row cap', async () => {
    const prevMulti = process.env.SOCKET_IO_MULTI_INSTANCE;
    try {
      process.env.SOCKET_IO_MULTI_INSTANCE = 'true';
      assert.strictEqual(shouldEnableSingleInstanceSupabaseCache('supabase'), false);
      process.env.SOCKET_IO_MULTI_INSTANCE = 'false';
      assert.strictEqual(shouldEnableSingleInstanceSupabaseCache('supabase'), true);
      assert.strictEqual(shouldEnableSingleInstanceSupabaseCache('memory'), false);
    } finally {
      if (prevMulti === undefined) delete process.env.SOCKET_IO_MULTI_INSTANCE;
      else process.env.SOCKET_IO_MULTI_INSTANCE = prevMulti;
    }

    const largeSeed = Array.from({ length: 5 }, (_, idx) => ({
      _id: new mongoose.Types.ObjectId(),
      meetingCode: `cly-row-${idx}`,
    }));
    const { adapter, counts } = createInstrumentedAdapter(largeSeed);
    const smallCapCache = createCachedTableAdapter(adapter, {
      modelName: 'Audit',
      enabled: true,
      ttlMs: 15_000,
      maxCachedRows: 3,
    });

    await smallCapCache.loadAll();
    await smallCapCache.loadAll();
    assert.strictEqual(counts.loadAll, 2, 'Over-cap table should bypass full-table caching');
  });

  it('5. performs case-insensitive _id lookups on warm snapshots for 24-hex ObjectIds', async () => {
    const rawHexLower = '6b0013c85b84c6aee536e8da';
    const rawHexUpper = '6B0013C85B84C6AEE536E8DA';
    const { adapter, counts } = createInstrumentedAdapter([
      { _id: new mongoose.Types.ObjectId(rawHexLower), meetingCode: 'cly-hex-001' },
    ]);

    const cached = createCachedTableAdapter(adapter, {
      modelName: 'Meeting',
      enabled: true,
      ttlMs: 15_000,
    });

    await cached.loadAll(); // warm snapshot
    const rows = await cached.loadFiltered!({ _id: rawHexUpper });
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(String(rows[0]._id).toLowerCase(), rawHexLower);
    assert.strictEqual(counts.loadFiltered, 0, 'Warm snapshot should satisfy uppercase hex _id query');
  });
});

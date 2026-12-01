import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadTrackedStocks,
  saveTrackedStocks,
  TRACKED_STOCKS_BACKUP_KEY,
  TRACKED_STOCKS_KEY,
  type TrackedStock,
} from '../src/lib/tracked-stocks-storage.ts';

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    values,
  };
}

const stock: TrackedStock = { ticker: 'MSFT', name: 'Microsoft', addedAt: '2026-10-18T12:00:00Z', entryPrice: 500 };

test('tracked list restores from backup when its primary copy is damaged', () => {
  const storage = memoryStorage({
    [TRACKED_STOCKS_KEY]: '{bad json',
    [TRACKED_STOCKS_BACKUP_KEY]: JSON.stringify([stock]),
  });
  assert.deepEqual(loadTrackedStocks(storage), [stock]);
  saveTrackedStocks(loadTrackedStocks(storage), storage);
  assert.deepEqual(JSON.parse(storage.values.get(TRACKED_STOCKS_KEY)!), [stock]);
});

test('empty startup state does not overwrite an unrecoverable saved list', () => {
  const damaged = '{bad json';
  const storage = memoryStorage({ [TRACKED_STOCKS_KEY]: damaged });
  saveTrackedStocks([], storage);
  assert.equal(storage.values.get(TRACKED_STOCKS_KEY), damaged);
});

test('intentional removal to an empty list is persisted', () => {
  const storage = memoryStorage({ [TRACKED_STOCKS_KEY]: JSON.stringify([stock]) });
  saveTrackedStocks([], storage);
  assert.deepEqual(JSON.parse(storage.values.get(TRACKED_STOCKS_KEY)!), []);
  assert.deepEqual(JSON.parse(storage.values.get(TRACKED_STOCKS_BACKUP_KEY)!), []);
});

test('if saving the updated primary copy fails, the previous tracked list remains recoverable', () => {
  const storage = memoryStorage({ [TRACKED_STOCKS_KEY]: JSON.stringify([stock]) });
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === TRACKED_STOCKS_KEY) throw new Error('storage full');
    setItem(key, value);
  };
  const added = { ...stock, ticker: 'NVDA', name: 'NVIDIA' };
  saveTrackedStocks([stock, added], storage);
  assert.deepEqual(loadTrackedStocks(storage), [stock]);
});

/**
 * db.ts 的 Promise 封装测试：用最小内存 IndexedDB 桩，
 * 覆盖 open/upgrade、put/get/delete 的成功路径，无需真实浏览器。
 */
import { beforeAll, describe, expect, it } from 'vitest';

interface StoredReq {
  result?: unknown;
  error?: Error | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded: (() => void) | null;
}

function installStub() {
  const data = new Map<string, unknown>();
  const storeNames = new Set<string>();
  function makeReq(): StoredReq {
    return { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
  }
  const db = {
    objectStoreNames: { contains: (n: string) => storeNames.has(n) },
    createObjectStore: (n: string) => {
      storeNames.add(n);
      return {};
    },
    transaction: (_store: string, _mode: string) => {
      const tx: {
        oncomplete: (() => void) | null;
        onerror: (() => void) | null;
        objectStore: (s: string) => {
          get: (key: string) => StoredReq;
          put: (v: unknown, key: string) => StoredReq;
          delete: (key: string) => StoredReq;
        };
      } = {
        oncomplete: null,
        onerror: null,
        objectStore: () => ({
          get: (key: string) => {
            const req = makeReq();
            req.result = data.get(key);
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          put: (v: unknown, key: string) => {
            const req = makeReq();
            data.set(key, v);
            queueMicrotask(() => {
              req.onsuccess?.();
              tx.oncomplete?.();
            });
            return req;
          },
          delete: (key: string) => {
            const req = makeReq();
            data.delete(key);
            queueMicrotask(() => {
              req.onsuccess?.();
              tx.oncomplete?.();
            });
            return req;
          },
        }),
      };
      return tx;
    },
  };
  const indexedDBStub = {
    open: () => {
      const req = makeReq();
      queueMicrotask(() => {
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  // db.ts 在调用时读取全局，模块导入后赋值即可
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = indexedDBStub;
}

beforeAll(() => installStub());

describe('IndexedDB 封装（内存桩）', () => {
  it('put 后 get 能读回，delete 后消失', async () => {
    const { idbPut, idbGet, idbDelete } = await import('./db');
    await idbPut('adopted-project', { version: 1, wheels: [], relations: [], drives: [] });
    const got = await idbGet<{ version: number }>('adopted-project');
    expect(got?.version).toBe(1);
    await idbDelete('adopted-project');
    expect(await idbGet('adopted-project')).toBeUndefined();
  });

  it('未写入的 key 返回 undefined', async () => {
    const { idbGet } = await import('./db');
    expect(await idbGet('history')).toBeUndefined();
  });
});

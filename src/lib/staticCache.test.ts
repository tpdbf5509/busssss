import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  readStoredRoutes,
  readStoredStops,
  writeStoredRoutes,
  writeStoredStops,
  STATIC_CACHE_MAX_AGE_MS,
  ROUTES_STORAGE_KEY,
} from "./staticCache";

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

const isRoute = (item: unknown): item is { id: string } =>
  typeof (item as { id?: unknown } | null)?.id === "string";
const isStop = (item: unknown): item is { id: string; order: number } =>
  typeof (item as { order?: unknown } | null)?.order === "number";

const NOW = 1_800_000_000_000;

let store: MemoryStorage;
beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal("localStorage", store);
});

describe("노선 목록 저장", () => {
  it("저장한 목록을 하루 안에는 그대로 읽는다", () => {
    writeStoredRoutes([{ id: "A" }, { id: "B" }], NOW);
    expect(readStoredRoutes(isRoute, NOW + 60_000)).toEqual([{ id: "A" }, { id: "B" }]);
  });

  it("하루가 지나면 버린다", () => {
    writeStoredRoutes([{ id: "A" }], NOW);
    expect(readStoredRoutes(isRoute, NOW + STATIC_CACHE_MAX_AGE_MS)).toBeNull();
  });

  it("모양이 이상하거나 깨진 값은 없는 것으로 본다", () => {
    store.setItem(ROUTES_STORAGE_KEY, "{깨진 값");
    expect(readStoredRoutes(isRoute, NOW)).toBeNull();
    store.setItem(ROUTES_STORAGE_KEY, JSON.stringify({ at: NOW, routes: [{ id: 1 }] }));
    expect(readStoredRoutes(isRoute, NOW)).toBeNull();
    store.setItem(ROUTES_STORAGE_KEY, JSON.stringify({ at: NOW, routes: [] }));
    expect(readStoredRoutes(isRoute, NOW)).toBeNull();
  });

  it("빈 목록은 저장하지 않는다", () => {
    writeStoredRoutes([], NOW);
    expect(store.getItem(ROUTES_STORAGE_KEY)).toBeNull();
  });
});

describe("정류장 목록 저장", () => {
  it("노선마다 따로 저장하고 읽는다", () => {
    writeStoredStops("r1", [{ id: "s1", order: 1 }], NOW);
    writeStoredStops("r2", [{ id: "s9", order: 1 }], NOW + 1);
    expect(readStoredStops("r1", isStop, NOW + 2)).toEqual([{ id: "s1", order: 1 }]);
    expect(readStoredStops("r2", isStop, NOW + 2)).toEqual([{ id: "s9", order: 1 }]);
    expect(readStoredStops("없는 노선", isStop, NOW + 2)).toBeNull();
  });

  it("하루가 지난 노선은 버린다", () => {
    writeStoredStops("r1", [{ id: "s1", order: 1 }], NOW);
    expect(readStoredStops("r1", isStop, NOW + STATIC_CACHE_MAX_AGE_MS)).toBeNull();
  });

  it("열두 노선만 남기고 오래된 것부터 버린다", () => {
    for (let i = 0; i < 14; i += 1) {
      writeStoredStops(`r${i}`, [{ id: `s${i}`, order: 1 }], NOW + i);
    }
    expect(readStoredStops("r0", isStop, NOW + 20)).toBeNull();
    expect(readStoredStops("r1", isStop, NOW + 20)).toBeNull();
    expect(readStoredStops("r2", isStop, NOW + 20)).not.toBeNull();
    expect(readStoredStops("r13", isStop, NOW + 20)).not.toBeNull();
  });
});

describe("저장소를 쓸 수 없을 때", () => {
  it("예외를 던지지 않고 없는 것으로 본다", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    });
    expect(() => writeStoredRoutes([{ id: "A" }], NOW)).not.toThrow();
    expect(() => writeStoredStops("r1", [{ id: "s", order: 1 }], NOW)).not.toThrow();
    expect(readStoredRoutes(isRoute, NOW)).toBeNull();
    expect(readStoredStops("r1", isStop, NOW)).toBeNull();
  });
});

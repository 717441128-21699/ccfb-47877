/**
 * 应用层装配：模拟后台（SQLite KV 持久化）、同步引擎、本机设置的单例。
 */
import { kvGetJson, kvSetJson } from '../db/database';
import type { AppSettings } from '../domain/types';
import { DEFAULT_SETTINGS } from '../domain/settings';
import { InMemoryServerStore, MockStationServer, type ServerRow, type ServerStore } from '../server/mockServer';
import { SyncEngine } from '../server/syncEngine';
import { getOfflineOverride, setOfflineOverride, isNetworkAvailable } from '../server/network';

const SERVER_STATE_KEY = 'mockServer.state.v1';
const SETTINGS_KEY = 'app.settings.v1';

class KVServerStore implements ServerStore {
  async load(): Promise<Record<string, never> | Record<string, Record<string, ServerRow>>> {
    return (await kvGetJson(SERVER_STATE_KEY)) ?? ({} as Record<string, Record<string, ServerRow>>);
  }
  async save(state: Record<string, Record<string, ServerRow>>): Promise<void> {
    await kvSetJson(SERVER_STATE_KEY, state);
  }
}

let server: MockStationServer | null = null;
let engine: SyncEngine | null = null;

export function getMockServer(): MockStationServer {
  if (!server) {
    server = new MockStationServer(new KVServerStore(), {
      latencyMs: 30,
      online: () => {
        // online 回调是同步的；离线开关用模块级缓存（见 refreshOnlineCache）
        return onlineCache;
      },
    });
  }
  return server;
}

export function getSyncEngine(): SyncEngine {
  if (!engine) engine = new SyncEngine(getMockServer());
  return engine;
}

// 模拟后台的 online() 是同步接口，用缓存承接异步的离线开关
let onlineCache = true;
export async function refreshOnlineCache(): Promise<void> {
  onlineCache = await isNetworkAvailable();
}

export { getOfflineOverride, setOfflineOverride };

export async function getSettings(): Promise<AppSettings> {
  const stored = await kvGetJson<Partial<AppSettings>>(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await kvSetJson(SETTINGS_KEY, settings);
}

/** 仅供单元测试：用内存版模拟后台 */
export function _buildTestEngine(store?: ServerStore): { server: MockStationServer; engine: SyncEngine } {
  const srv = new MockStationServer(store ?? new InMemoryServerStore(), { latencyMs: 0 });
  return { server: srv, engine: new SyncEngine(srv) };
}

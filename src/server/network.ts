/**
 * 网络状态。现场大概率无信号，同步功能只在联网时启用。
 * 另提供一个"模拟离线"开关，便于在有网环境下演示离线队列行为。
 */
import { kvGetJson, kvSetJson } from '../db/database';

const OFFLINE_OVERRIDE_KEY = 'sync.forceOffline';

export function platformOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

export async function getOfflineOverride(): Promise<boolean> {
  return (await kvGetJson<boolean>(OFFLINE_OVERRIDE_KEY)) ?? false;
}

export async function setOfflineOverride(offline: boolean): Promise<void> {
  await kvSetJson(OFFLINE_OVERRIDE_KEY, offline);
}

export async function isNetworkAvailable(): Promise<boolean> {
  const forced = await getOfflineOverride();
  if (forced) return false;
  return platformOnline();
}

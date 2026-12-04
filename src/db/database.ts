/**
 * SQLite 数据库打开、建表迁移、设备标识。
 * 同一套 expo-sqlite API 在原生端走系统 SQLite，Web 端走 wa-sqlite + OPFS，
 * 因此本文件不需要按平台分支。
 */
import * as SQLite from 'expo-sqlite';

export const DB_NAME = 'hydrology.db';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let deviceIdCache: string | null = null;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 同步公共列：revision/base_revision/updated_at/last_device_id/deleted
CREATE TABLE IF NOT EXISTS stations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  river_name TEXT NOT NULL,
  location TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  last_device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sections (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL,
  name TEXT NOT NULL,
  left_bank_coeff REAL NOT NULL,
  right_bank_coeff REAL NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  last_device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS section_verticals (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL,
  distance REAL NOT NULL,
  sort_order INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  last_device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS current_meters (
  id TEXT PRIMARY KEY,
  station_id TEXT,
  serial_no TEXT NOT NULL,
  formula_k REAL NOT NULL,
  formula_c REAL NOT NULL,
  min_rps REAL,
  max_rps REAL,
  calibration_date INTEGER,
  note TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  last_device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rating_curves (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL,
  name TEXT NOT NULL,
  points_json TEXT NOT NULL,
  valid_from INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  last_device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS measurements (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL,
  section_id TEXT NOT NULL,
  meter_id TEXT NOT NULL,
  code TEXT NOT NULL,
  measured_at INTEGER NOT NULL,
  stage REAL,
  left_edge_distance REAL NOT NULL,
  right_edge_distance REAL NOT NULL,
  left_bank_coeff REAL NOT NULL,
  right_bank_coeff REAL NOT NULL,
  status TEXT NOT NULL,
  note TEXT NOT NULL,
  result_q REAL,
  result_area REAL,
  result_avg_velocity REAL,
  result_width REAL,
  result_max_partial_ratio REAL,
  result_rated_q REAL,
  result_deviation_pct REAL,
  review_flag INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  last_device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS verticals (
  id TEXT PRIMARY KEY,
  measurement_id TEXT NOT NULL,
  distance REAL NOT NULL,
  depth REAL,
  method TEXT,
  mean_velocity REAL,
  sort_order INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  last_device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS measure_points (
  id TEXT PRIMARY KEY,
  vertical_id TEXT NOT NULL,
  relative_depth REAL NOT NULL,
  depth_absolute REAL,
  revolutions REAL,
  duration REAL,
  velocity REAL,
  sort_order INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  last_device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

-- 本机设置（不同步，单行 id=1）
CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  payload_json TEXT NOT NULL
);

-- 待上传队列
CREATE TABLE IF NOT EXISTS sync_outbox (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

-- 同步冲突
CREATE TABLE IF NOT EXISTS sync_conflicts (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  local_payload_json TEXT NOT NULL,
  server_payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolution TEXT
);

CREATE INDEX IF NOT EXISTS idx_verticals_meas ON verticals(measurement_id);
CREATE INDEX IF NOT EXISTS idx_points_vert ON measure_points(vertical_id);
CREATE INDEX IF NOT EXISTS idx_outbox_entity ON sync_outbox(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_conflicts_status ON sync_conflicts(status);
`;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(SCHEMA);
      return db;
    })();
  }
  return dbPromise;
}

/** 本机设备 ID（存 app_settings 同库的独立小表） */
export async function getDeviceId(): Promise<string> {
  if (deviceIdCache) return deviceIdCache;
  const db = await getDb();
  await db.execAsync(
    'CREATE TABLE IF NOT EXISTS device_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  );
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM device_meta WHERE key = ?',
    'deviceId',
  );
  if (row) {
    deviceIdCache = row.value;
    return row.value;
  }
  const id = `dev_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  await db.runAsync(
    'INSERT INTO device_meta (key, value) VALUES (?, ?)',
    'deviceId',
    id,
  );
  deviceIdCache = id;
  return id;
}

/** 仅供测试：重置连接缓存 */
export function _resetDbForTest(): void {
  dbPromise = null;
  deviceIdCache = null;
}

// ---------------------------------------------------------------- 通用 KV

export async function kvGetJson<T>(key: string): Promise<T | null> {
  const db = await getDb();
  await db.execAsync(
    'CREATE TABLE IF NOT EXISTS device_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  );
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM device_meta WHERE key = ?',
    key,
  );
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function kvSetJson(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.execAsync(
    'CREATE TABLE IF NOT EXISTS device_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  );
  await db.runAsync(
    'INSERT OR REPLACE INTO device_meta (key, value) VALUES (?, ?)',
    key,
    JSON.stringify(value),
  );
}

/**
 * 在一个事务里执行一批写入。
 * Web 端 wa-sqlite 每条语句都要走 worker IPC，事务能把几百次提交
 * 合并成一次，批量初始化（种子数据）速度提升一个数量级以上。
 */
export async function withTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const db = await getDb();
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    const result = await fn();
    await db.execAsync('COMMIT');
    return result;
  } catch (e) {
    await db.execAsync('ROLLBACK');
    throw e;
  }
}

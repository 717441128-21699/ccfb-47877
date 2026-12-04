/**
 * 通用仓储：所有同步实体走同一套 CRUD，
 * 保存时自动维护 revision/base_revision/updated_at/last_device_id，
 * 并写入待上传队列 sync_outbox。
 */
import { getDb, getDeviceId } from './database';
import { makeId, timestampNow } from '../domain/ids';
import type { EntityType, SyncFields } from '../domain/types';

export interface TableDef {
  table: string;
  /** 除同步公共列外的业务列（snake_case） */
  columns: string[];
}

/** 实体类型 → 表名/业务列 */
export const TABLES: Record<EntityType, TableDef> = {
  station: {
    table: 'stations',
    columns: ['id', 'name', 'code', 'river_name', 'location'],
  },
  section: {
    table: 'sections',
    columns: ['id', 'station_id', 'name', 'left_bank_coeff', 'right_bank_coeff'],
  },
  sectionVertical: {
    table: 'section_verticals',
    columns: ['id', 'section_id', 'distance', 'sort_order'],
  },
  currentMeter: {
    table: 'current_meters',
    columns: [
      'id',
      'station_id',
      'serial_no',
      'formula_k',
      'formula_c',
      'min_rps',
      'max_rps',
      'calibration_date',
      'note',
    ],
  },
  ratingCurve: {
    table: 'rating_curves',
    columns: ['id', 'station_id', 'name', 'points_json', 'valid_from'],
  },
  measurement: {
    table: 'measurements',
    columns: [
      'id',
      'station_id',
      'section_id',
      'meter_id',
      'code',
      'measured_at',
      'stage',
      'left_edge_distance',
      'right_edge_distance',
      'left_bank_coeff',
      'right_bank_coeff',
      'status',
      'note',
      'result_q',
      'result_area',
      'result_avg_velocity',
      'result_width',
      'result_max_partial_ratio',
      'result_rated_q',
      'result_deviation_pct',
      'review_flag',
    ],
  },
  vertical: {
    table: 'verticals',
    columns: ['id', 'measurement_id', 'distance', 'depth', 'method', 'mean_velocity', 'sort_order'],
  },
  measurePoint: {
    table: 'measure_points',
    columns: [
      'id',
      'vertical_id',
      'relative_depth',
      'depth_absolute',
      'revolutions',
      'duration',
      'velocity',
      'sort_order',
    ],
  },
};

const SYNC_COLUMNS = ['revision', 'base_revision', 'updated_at', 'last_device_id', 'deleted'];

/** camelCase 字段 → snake_case 列名（仅处理业务列中出现的命名差异） */
const CAMEL_TO_SNAKE_OVERRIDES: Record<string, string> = {};

function camelToSnake(key: string): string {
  return CAMEL_TO_SNAKE_OVERRIDES[key] ?? key.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
}

/** 建实体时补齐同步公共字段 */
export function withNewSyncFields<T extends SyncFields>(
  entity: Omit<T, keyof SyncFields> & Partial<SyncFields>,
  deviceId: string,
): T {
  const now = timestampNow();
  return {
    ...entity,
    revision: 1,
    baseRevision: 0,
    updatedAt: now,
    lastDeviceId: deviceId,
    deleted: 0,
  } as T;
}

function rowToCamel(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    const camel = k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    out[camel] = v;
  }
  return out;
}

/**
 * 插入或更新一个实体。
 * - 新实体：revision=1
 * - 已存在：revision += 1，base_revision 保持为上次成功推送时的服务端版本
 * 同时登记 outbox（同实体去重，只保留一条待传）。
 *
 * skipOutbox：种子/服务端对齐写入时为 true，只落库不排队。
 */
export async function upsertEntity<T extends SyncFields & { id: string }>(
  type: EntityType,
  entity: T,
  opts: { skipOutbox?: boolean } = {},
): Promise<T> {
  const def = TABLES[type];
  const db = await getDb();
  const deviceId = await getDeviceId();

  const existing = await db.getFirstAsync<{ revision: number; base_revision: number }>(
    `SELECT revision, base_revision FROM ${def.table} WHERE id = ?`,
    entity.id,
  );

  const now = timestampNow();
  const next: T = existing
    ? {
        ...entity,
        revision: existing.revision + 1,
        baseRevision: existing.base_revision,
        updatedAt: now,
        lastDeviceId: deviceId,
      }
    : { ...entity, revision: 1, baseRevision: 0, updatedAt: now, lastDeviceId: deviceId, deleted: entity.deleted ?? 0 };

  const allCols = [...def.columns, ...SYNC_COLUMNS];
  const placeholders = allCols.map(() => '?').join(', ');
  const values = allCols.map((col) => {
    const camel = col.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    return (next as Record<string, unknown>)[camel];
  });

  await db.runAsync(
    `INSERT OR REPLACE INTO ${def.table} (${allCols.join(', ')}) VALUES (${placeholders})`,
    ...(values as (string | number | null)[]),
  );

  // outbox 去重登记（种子等已直达服务端的写入跳过）
  if (!opts.skipOutbox) {
    const outboxId = `obx_${type}_${entity.id}`;
    await db.runAsync(
      `INSERT OR IGNORE INTO sync_outbox (id, entity_type, entity_id, created_at, attempts, last_error)
       VALUES (?, ?, ?, ?, 0, NULL)`,
      outboxId,
      type,
      entity.id,
      now,
    );
  }

  return next;
}

/** 软删除（同步删除也走 outbox） */
export async function softDeleteEntity(type: EntityType, id: string): Promise<void> {
  const def = TABLES[type];
  const db = await getDb();
  const deviceId = await getDeviceId();
  const now = timestampNow();
  await db.runAsync(
    `UPDATE ${def.table}
       SET deleted = 1,
           revision = revision + 1,
           updated_at = ?,
           last_device_id = ?
     WHERE id = ?`,
    now,
    deviceId,
    id,
  );
  await db.runAsync(
    `INSERT OR IGNORE INTO sync_outbox (id, entity_type, entity_id, created_at, attempts, last_error)
     VALUES (?, ?, ?, ?, 0, NULL)`,
    `obx_${type}_${id}`,
    type,
    id,
    now,
  );
}

/** 按 id 取单个实体（不含软删除） */
export async function getEntity<T>(type: EntityType, id: string): Promise<T | null> {
  const def = TABLES[type];
  const db = await getDb();
  const row = await db.getFirstAsync<Record<string, unknown>>(
    `SELECT * FROM ${def.table} WHERE id = ? AND deleted = 0`,
    id,
  );
  return row ? (rowToCamel(row) as T) : null;
}

/** 取全部实体（不含软删除），可带 WHERE 条件 */
export async function listEntities<T>(
  type: EntityType,
  where?: string,
  params: (string | number | null)[] = [],
): Promise<T[]> {
  const def = TABLES[type];
  const db = await getDb();
  const sql = `SELECT * FROM ${def.table} WHERE deleted = 0${where ? ` AND (${where})` : ''}`;
  const rows = await db.getAllAsync<Record<string, unknown>>(sql, ...params);
  return rows.map((r) => rowToCamel(r) as T);
}

/** 取包括软删除在内的全部行（同步拉取/推送用） */
export async function listAllRowsIncludingDeleted(
  type: EntityType,
): Promise<Record<string, unknown>[]> {
  const def = TABLES[type];
  const db = await getDb();
  return db.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${def.table}`);
}

/** 同步拉取用：只取 id 和 base_revision，避免全字段跨 worker 传输 */
export async function listBaseRevisions(
  type: EntityType,
): Promise<Array<{ id: string; base_revision: number }>> {
  const def = TABLES[type];
  const db = await getDb();
  return db.getAllAsync<{ id: string; base_revision: number }>(
    `SELECT id, base_revision FROM ${def.table}`,
  );
}

/**
 * 同步引擎专用：用服务端版本整行覆盖本机记录，
 * 并把 base_revision 对齐到服务端 revision。不写 outbox。
 */
export async function replaceFromServer(
  type: EntityType,
  payload: Record<string, unknown>,
): Promise<void> {
  const def = TABLES[type];
  const db = await getDb();
  const allCols = [...def.columns, ...SYNC_COLUMNS];
  const placeholders = allCols.map(() => '?').join(', ');
  const values = allCols.map((col) => payload[col]);
  await db.runAsync(
    `INSERT OR REPLACE INTO ${def.table} (${allCols.join(', ')}) VALUES (${placeholders})`,
    ...(values as (string | number | null)[]),
  );
}

/**
 * 同步拉取批量写入：整批包在一个事务里，
 * web 端 wa-sqlite 可避免数百次 worker 往返。
 */
export async function batchReplaceFromServer(
  rows: Array<{ type: EntityType; payload: Record<string, unknown> }>,
): Promise<void> {
  if (rows.length === 0) return;
  const db = await getDb();
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    for (const { type, payload } of rows) {
      const def = TABLES[type];
      const allCols = [...def.columns, ...SYNC_COLUMNS];
      const placeholders = allCols.map(() => '?').join(', ');
      const values = allCols.map((col) => payload[col]);
      await db.runAsync(
        `INSERT OR REPLACE INTO ${def.table} (${allCols.join(', ')}) VALUES (${placeholders})`,
        ...(values as (string | number | null)[]),
      );
    }
    await db.execAsync('COMMIT');
  } catch (e) {
    await db.execAsync('ROLLBACK');
    throw e;
  }
}

/** 推送成功后：对齐 base_revision，并移除 outbox 条目 */
export async function markSynced(type: EntityType, entityId: string, serverRevision: number): Promise<void> {
  const def = TABLES[type];
  const db = await getDb();
  await db.runAsync(
    `UPDATE ${def.table} SET base_revision = ? WHERE id = ?`,
    serverRevision,
    entityId,
  );
  await db.runAsync(
    'DELETE FROM sync_outbox WHERE entity_type = ? AND entity_id = ?',
    type,
    entityId,
  );
}

export async function listOutbox() {
  const db = await getDb();
  return db.getAllAsync<{
    id: string;
    entity_type: EntityType;
    entity_id: string;
    created_at: number;
    attempts: number;
    last_error: string | null;
  }>('SELECT * FROM sync_outbox ORDER BY created_at');
}

export async function updateOutboxAttempt(id: string, error: string | null): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'UPDATE sync_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?',
    error,
    id,
  );
}

export async function countOutbox(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox');
  return row?.n ?? 0;
}

export function newEntityId(type: EntityType): string {
  const prefixMap: Record<EntityType, string> = {
    station: 'sta',
    section: 'sec',
    sectionVertical: 'sv',
    currentMeter: 'mtr',
    ratingCurve: 'rc',
    measurement: 'meas',
    vertical: 'vt',
    measurePoint: 'mp',
  };
  return makeId(prefixMap[type]);
}

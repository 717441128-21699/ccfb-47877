/**
 * 同步引擎：把本机 outbox 中的变更推送到模拟后台，拉取其他设备的更新。
 *
 * 冲突模型：
 *  每条同步实体带 revision（本机当前版本）和 baseRevision（上次对齐的服务端版本）。
 *  推送时若服务端 revision > baseRevision，说明期间另一台手机也改过 →
 *  服务端返回 conflict，本机把两个版本都写入 sync_conflicts，由人工选择，
 *  绝不会静默覆盖任何一边。
 */
import { getDb, getDeviceId } from '../db/database';
import {
  TABLES,
  listAllRowsIncludingDeleted,
  listBaseRevisions,
  listOutbox,
  markSynced,
  batchReplaceFromServer,
  replaceFromServer,
  updateOutboxAttempt,
} from '../db/repository';
import type { EntityType, SyncConflict, SyncFields } from '../domain/types';
import { makeId } from '../domain/ids';
import type { MockStationServer, ServerRow } from './mockServer';
import { isNetworkAvailable } from './network';

export interface SyncReport {
  pushed: number;
  pulled: number;
  conflicts: number;
  errors: string[];
  offline: boolean;
}

function rowToCamel(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  }
  return out;
}

function entityToRow(type: EntityType, camel: Record<string, unknown>): ServerRow {
  const def = TABLES[type];
  const row: Record<string, unknown> = {};
  for (const col of [...def.columns, 'revision', 'base_revision', 'updated_at', 'last_device_id', 'deleted']) {
    const camelKey = col.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    row[col] = camel[camelKey];
  }
  return row as ServerRow;
}

async function recordConflict(
  type: EntityType,
  entityId: string,
  localRow: ServerRow,
  serverRow: ServerRow,
): Promise<void> {
  const db = await getDb();
  // 同一实体只保留一条未解决冲突
  await db.runAsync(
    `DELETE FROM sync_conflicts WHERE entity_type = ? AND entity_id = ? AND status = 'open'`,
    type,
    entityId,
  );
  const conflict: SyncConflict = {
    id: makeId('cf'),
    entityType: type,
    entityId,
    localPayloadJson: JSON.stringify(rowToCamel(localRow)),
    serverPayloadJson: JSON.stringify(rowToCamel(serverRow)),
    status: 'open',
    createdAt: Date.now(),
    resolvedAt: null,
    resolution: null,
  };
  await db.runAsync(
    `INSERT INTO sync_conflicts
       (id, entity_type, entity_id, local_payload_json, server_payload_json, status, created_at, resolved_at, resolution)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    conflict.id,
    conflict.entityType,
    conflict.entityId,
    conflict.localPayloadJson,
    conflict.serverPayloadJson,
    conflict.status,
    conflict.createdAt,
    conflict.resolvedAt,
    conflict.resolution,
  );
}

export async function listConflicts(includeResolved = false): Promise<SyncConflict[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Record<string, unknown>>(
    `SELECT * FROM sync_conflicts ${includeResolved ? '' : "WHERE status = 'open'"} ORDER BY created_at DESC`,
  );
  return rows.map((r) => rowToCamel(r) as unknown as SyncConflict);
}

export class SyncEngine {
  constructor(private server: MockStationServer) {}

  /** 一次完整同步：先推后拉。离线时直接返回 offline 报告，数据留在本机。 */
  async syncOnce(): Promise<SyncReport> {
    const report: SyncReport = { pushed: 0, pulled: 0, conflicts: 0, errors: [], offline: false };
    if (!(await isNetworkAvailable())) {
      report.offline = true;
      return report;
    }

    const conflictKeys = await this.pushOutbox(report);
    await this.pullRemote(report, conflictKeys);
    return report;
  }

  /** @returns 本次推送产生冲突的 "type:id" 集合，pull 时跳过这些实体 */
  private async pushOutbox(report: SyncReport): Promise<Set<string>> {
    const db = await getDb();
    const items = await listOutbox();
    const conflictKeys = new Set<string>();
    for (const item of items) {
      try {
        const rows = await listAllRowsIncludingDeleted(item.entity_type);
        const localRow = rows.find((r) => r.id === item.entity_id) as ServerRow | undefined;
        if (!localRow) {
          // 本机记录已不存在（极端情况），直接丢弃队列项
          await db.runAsync('DELETE FROM sync_outbox WHERE id = ?', item.id);
          continue;
        }
        const baseRevision = (localRow.base_revision as number) ?? 0;
        const resp = await this.server.push(item.entity_type, localRow, baseRevision);

        if (resp.status === 'conflict') {
          report.conflicts += 1;
          conflictKeys.add(`${item.entity_type}:${item.entity_id}`);
          await recordConflict(item.entity_type, item.entity_id, localRow, resp.serverRow!);
          // 冲突项留在 outbox，等人工解决；不计错误，避免误报
          await updateOutboxAttempt(item.id, '同步冲突，等待人工处理');
          continue;
        }

        await markSynced(item.entity_type, item.entity_id, resp.serverRevision!);
        report.pushed += 1;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        report.errors.push(`${item.entity_type}/${item.entity_id}: ${msg}`);
        await updateOutboxAttempt(item.id, msg);
      }
    }
    return conflictKeys;
  }

  private async pullRemote(report: SyncReport, skipKeys: Set<string>): Promise<void> {
    try {
      // 本机已知的服务端版本 = 各实体 base_revision（未推送过的为 0）
      const known: Record<string, number> = {};
      for (const type of Object.keys(TABLES) as EntityType[]) {
        const rows = await listBaseRevisions(type);
        for (const r of rows) {
          known[`${type}:${r.id}`] = r.base_revision ?? 0;
        }
      }
      const { changes } = await this.server.pull(known);
      const toReplace: Array<{ type: EntityType; payload: Record<string, unknown> }> = [];
      for (const [type, rows] of Object.entries(changes)) {
        for (const row of rows) {
          // 未解决冲突的实体不能被服务端版本覆盖，等人工在冲突页裁决
          if (skipKeys.has(`${type}:${row.id}`)) continue;
          toReplace.push({ type: type as EntityType, payload: row });
        }
      }
      await batchReplaceFromServer(toReplace);
      report.pulled += toReplace.length;
    } catch (e) {
      report.errors.push(`拉取失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * 解决冲突：
   *  - keepServer：采用服务端（另一台手机）版本，本机改动丢弃
   *  - keepLocal：保留本机版本，重新入队推送（服务端当前版本成为新的 base）
   *  - 手工合并后的对象走 keepLocal 同一路径
   */
  async resolveConflict(
    conflictId: string,
    resolution: 'local' | 'server',
    mergedRow?: Record<string, unknown>,
  ): Promise<void> {
    const db = await getDb();
    const deviceId = await getDeviceId();
    const row = await db.getFirstAsync<Record<string, unknown>>(
      'SELECT * FROM sync_conflicts WHERE id = ?',
      conflictId,
    );
    if (!row) throw new Error('冲突记录不存在');
    const type = row.entity_type as EntityType;
    const entityId = row.entity_id as string;
    const serverRow = JSON.parse(row.server_payload_json as string) as Record<string, unknown>;
    const localRow = JSON.parse(row.local_payload_json as string) as Record<string, unknown>;

    if (resolution === 'server') {
      await replaceFromServer(type, entityToRow(type, serverRow));
      await db.runAsync('DELETE FROM sync_outbox WHERE entity_type = ? AND entity_id = ?', type, entityId);
    } else {
      const chosen = mergedRow ?? localRow;
      // 以服务端当前 revision 为新 base，本机再产生一个新版本，重新推送
      const next: Record<string, unknown> = {
        ...chosen,
        id: entityId,
        baseRevision: serverRow.revision,
        revision: (serverRow.revision as number) + 1,
        updatedAt: Date.now(),
        lastDeviceId: deviceId,
        deleted: chosen.deleted ?? 0,
      };
      await replaceFromServer(type, entityToRow(type, next));
      await db.runAsync(
        `INSERT OR IGNORE INTO sync_outbox (id, entity_type, entity_id, created_at, attempts, last_error)
         VALUES (?, ?, ?, ?, 0, NULL)`,
        `obx_${type}_${entityId}`,
        type,
        entityId,
        Date.now(),
      );
    }

    await db.runAsync(
      "UPDATE sync_conflicts SET status = 'resolved', resolved_at = ?, resolution = ? WHERE id = ?",
      Date.now(),
      resolution === 'server' ? 'server' : 'local',
      conflictId,
    );
  }
}

/** 取一条实体的本机/服务端版本用于冲突界面对比 */
export function parseConflictPayloads(conflict: SyncConflict): {
  local: Record<string, unknown>;
  server: Record<string, unknown>;
} {
  return {
    local: JSON.parse(conflict.localPayloadJson),
    server: JSON.parse(conflict.serverPayloadJson),
  };
}

export type { SyncFields };

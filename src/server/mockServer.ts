/**
 * 站里后台的模拟实现。
 *
 * 真实后台是一个带版本控制的同步服务，这里用本机持久化模拟：
 *  - 每条记录服务端保存最新 revision；
 *  - 客户端推送时携带 baseRevision（本机所基于的服务端版本）；
 *  - baseRevision < 服务端 revision 说明两台手机都改过 → 报冲突，绝不覆盖；
 *  - 拉取时返回所有比本机已知版本更新的行。
 *
 * 存储通过 Store 接口注入：App 里用 SQLite 支持的 KV，单元测试用内存 Map。
 */
import type { EntityType, SyncFields } from '../domain/types';
import { SYNCED_ENTITY_TYPES } from '../domain/types';

export type ServerRow = Record<string, unknown> & SyncFields & { id: string };

export interface PushResponse {
  status: 'ok' | 'conflict';
  serverRevision?: number;
  serverRow?: ServerRow;
}

export interface PullResponse {
  /** entityType → 服务端最新行（含软删除行） */
  changes: Record<string, ServerRow[]>;
}

export interface ServerStore {
  load(): Promise<Record<EntityType, Record<string, ServerRow>>>;
  save(state: Record<EntityType, Record<string, ServerRow>>): Promise<void>;
}

const EMPTY_STATE = (): Record<EntityType, Record<string, ServerRow>> => {
  const state = {} as Record<EntityType, Record<string, ServerRow>>;
  for (const t of SYNCED_ENTITY_TYPES) state[t] = {};
  return state;
};

export class InMemoryServerStore implements ServerStore {
  private state: Record<EntityType, Record<string, ServerRow>> = EMPTY_STATE();
  async load() {
    return this.state;
  }
  async save(state: Record<EntityType, Record<string, ServerRow>>) {
    this.state = state;
  }
}

export class MockStationServer {
  private state: Record<EntityType, Record<string, ServerRow>> | null = null;
  private saveChain: Promise<void> = Promise.resolve();

  constructor(
    private store: ServerStore,
    private opts: { latencyMs?: number; online?: () => boolean } = {},
  ) {}

  /** 串行落盘：连续推送时写盘按序执行，避免并发写竞争 */
  private scheduleSave(): Promise<void> {
    this.saveChain = this.saveChain.then(() => this.store.save(this.state!));
    return this.saveChain;
  }

  /** 等待所有挂起的落盘完成 */
  async flush(): Promise<void> {
    await this.saveChain;
  }

  private async ensure(): Promise<Record<EntityType, Record<string, ServerRow>>> {
    if (!this.state) this.state = await this.store.load();
    // 持久化的可能是空对象或缺部分表键，访问前补齐
    for (const t of SYNCED_ENTITY_TYPES) {
      if (!this.state[t]) this.state[t] = {};
    }
    return this.state;
  }

  private checkOnline(): void {
    if (this.opts.online && !this.opts.online()) {
      throw new Error('当前无网络，数据已保存在本机，联网后可上传');
    }
  }

  private async latency(): Promise<void> {
    const ms = this.opts.latencyMs ?? 150;
    if (ms > 0) await new Promise((r) => setTimeout(r, ms));
  }

  /**
   * 推送一条实体行（snake_case 行结构，与 SQLite 行一致）。
   */
  async push(type: EntityType, row: ServerRow, baseRevision: number): Promise<PushResponse> {
    await this.latency();
    this.checkOnline();
    const state = await this.ensure();
    const table = state[type];
    const existing = table[row.id];

    // 服务端没有该记录：首次推送，直接收录
    if (!existing) {
      const stored = { ...row, revision: Math.max(1, row.revision) };
      table[row.id] = stored;
      await this.scheduleSave();
      return { status: 'ok', serverRevision: stored.revision };
    }

    // 本机基于的版本落后于服务端 → 两台设备都改过，冲突，拒绝覆盖
    if (baseRevision < existing.revision) {
      return { status: 'conflict', serverRevision: existing.revision, serverRow: existing };
    }

    // 基于最新版本或服务端已有同版本：正常快进
    const stored = { ...row, revision: existing.revision + 1 };
    table[row.id] = stored;
    await this.scheduleSave();
    return { status: 'ok', serverRevision: stored.revision };
  }

  /**
   * 拉取所有比本机已知版本新的服务端行。
   * @param knownRevisions entityType:id → 本机已对齐的服务端版本
   */
  async pull(
    knownRevisions: Record<string, number>,
  ): Promise<PullResponse> {
    await this.latency();
    this.checkOnline();
    const state = await this.ensure();
    const changes: Record<string, ServerRow[]> = {};
    for (const type of SYNCED_ENTITY_TYPES) {
      const list: ServerRow[] = [];
      for (const row of Object.values(state[type])) {
        const key = `${type}:${row.id}`;
        const known = knownRevisions[key] ?? 0;
        if (row.revision > known) list.push(row);
      }
      if (list.length > 0) changes[type] = list;
    }
    return { changes };
  }

  /**
   * 仅供演示/测试：模拟"另一台手机"在服务端直接改了某条记录，
   * 使本机之后推送时产生冲突。
   */
  async simulateRemoteEdit(
    type: EntityType,
    id: string,
    patch: Partial<ServerRow>,
    deviceId: string,
  ): Promise<ServerRow> {
    await this.latency();
    const state = await this.ensure();
    const existing = state[type][id];
    if (!existing) throw new Error(`服务端不存在 ${type}:${id}，请先推送再模拟远端修改`);
    const next: ServerRow = {
      ...existing,
      ...patch,
      revision: existing.revision + 1,
      baseRevision: existing.revision,
      updatedAt: Date.now(),
      lastDeviceId: deviceId,
    };
    state[type][id] = next;
    await this.scheduleSave();
    return next;
  }

  /**
   * 种子/初始化专用：绕过模拟延迟与在线检查，批量收录一批首版记录。
   * 本机种子行 base_revision=1（表示已对齐服务端第 1 版），
   * 模拟后台从第 2 版起编号，保证后续 base<server 的冲突判定成立。
   * 最后统一落盘一次。
   */
  async seedRows(rows: Array<{ type: EntityType; row: ServerRow }>): Promise<void> {
    const state = await this.ensure();
    let dirty = false;
    for (const { type, row } of rows) {
      const table = state[type];
      if (!table[row.id]) {
        table[row.id] = { ...row, revision: Math.max(2, row.revision + 1) };
        dirty = true;
      }
    }
    if (dirty) await this.scheduleSave();
    await this.flush();
  }

  /** 测试辅助：清空模拟后台 */
  async _reset(): Promise<void> {
    this.state = EMPTY_STATE();
    await this.store.save(this.state);
  }
}

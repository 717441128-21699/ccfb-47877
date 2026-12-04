import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryServerStore, MockStationServer, type ServerRow } from '../src/server/mockServer';
import type { EntityType } from '../src/domain/types';

function row(id: string, revision: number, baseRevision: number, extra: Record<string, unknown> = {}): ServerRow {
  return {
    id,
    revision,
    base_revision: baseRevision,
    updatedAt: 1,
    lastDeviceId: 'dev-a',
    deleted: 0,
    ...extra,
  } as unknown as ServerRow;
}

describe('模拟后台版本控制', () => {
  let store: InMemoryServerStore;
  let server: MockStationServer;

  beforeEach(() => {
    store = new InMemoryServerStore();
    server = new MockStationServer(store, { latencyMs: 0 });
  });

  it('首次推送被收录，服务端给出版本号', async () => {
    const resp = await server.push('measurement', row('m1', 1, 0), 0);
    expect(resp.status).toBe('ok');
    expect(resp.serverRevision).toBe(1);
  });

  it('基于最新版本的再次推送正常快进', async () => {
    await server.push('measurement', row('m1', 1, 0), 0);
    const resp = await server.push('measurement', row('m1', 2, 1), 1);
    expect(resp.status).toBe('ok');
    expect(resp.serverRevision).toBe(2);
  });

  it('两台手机都改过：base 落后 → 冲突并返回服务端版本，绝不覆盖', async () => {
    // 手机 A 先推送两个版本
    await server.push('measurement', row('m1', 1, 0, { note: 'A 初稿' }), 0);
    await server.push('measurement', row('m1', 2, 1, { note: 'A 修改' }), 1);

    // 手机 B 也基于版本 1 改了（它的 baseRevision=1，但服务端已经到 2）
    const b = await server.push(
      'measurement',
      row('m1', 99, 1, { note: 'B 的改动', lastDeviceId: 'dev-b' }),
      1,
    );
    expect(b.status).toBe('conflict');
    expect(b.serverRevision).toBe(2);
    expect(b.serverRow?.note).toBe('A 修改'); // 服务端数据没有被 B 覆盖

    // pull 出来的仍然是 A 的版本
    const pulled = await server.pull({ 'measurement:m1': 1 });
    expect(pulled.changes.measurement?.[0]?.note).toBe('A 修改');
  });

  it('冲突人工解决后，以服务端当前版本为新 base 重新推送可以成功', async () => {
    await server.push('measurement', row('m1', 1, 0), 0);
    await server.push('measurement', row('m1', 2, 1, { note: 'A' }), 1);
    const conflict = await server.push('measurement', row('m1', 5, 1, { note: 'B' }), 1);
    expect(conflict.status).toBe('conflict');

    // B 人工保留自己的内容，base 对齐到 2，产生 revision 3
    const retry = await server.push(
      'measurement',
      row('m1', 3, 2, { note: 'B 人工确认保留' }),
      2,
    );
    expect(retry.status).toBe('ok');
    expect(retry.serverRevision).toBe(3);
  });

  it('拉取只返回比本机已知版本新的行', async () => {
    await server.push('station', row('s1', 1, 0), 0);
    await server.push('station', row('s2', 1, 0), 0);
    const r1 = await server.pull({});
    expect(r1.changes.station).toHaveLength(2);

    const r2 = await server.pull({ 'station:s1': 1, 'station:s2': 1 });
    expect(r2.changes.station ?? []).toHaveLength(0);
  });

  it('软删除行也会被拉取，保证删除能同步', async () => {
    await server.push('station', row('s1', 1, 0), 0);
    await server.push('station', { ...row('s1', 2, 1), deleted: 1 }, 1);
    const pulled = await server.pull({ 'station:s1': 1 });
    expect(pulled.changes.station?.[0]?.deleted).toBe(1);
  });

  it('simulateRemoteEdit 制造的远端修改会让旧 base 的下一次推送冲突', async () => {
    await server.push('measurement', row('m1', 1, 0), 0);
    await server.simulateRemoteEdit('measurement' as EntityType, 'm1', { note: '远端改了' }, 'dev-other');
    const resp = await server.push('measurement', row('m1', 2, 1, { note: '本机改了' }), 1);
    expect(resp.status).toBe('conflict');
    expect(resp.serverRow?.note).toBe('远端改了');
  });

  it('离线开关打开时推送抛网络错误', async () => {
    const offlineServer = new MockStationServer(new InMemoryServerStore(), {
      latencyMs: 0,
      online: () => false,
    });
    await expect(offlineServer.push('measurement', row('m1', 1, 0), 0)).rejects.toThrow(/无网络/);
  });
});

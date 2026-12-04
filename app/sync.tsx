import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Badge, Button, Card, EmptyState, colors } from '../src/components/ui';
import { countOutbox } from '../src/db/repository';
import { getDb } from '../src/db/database';
import { listConflicts, parseConflictPayloads, SyncEngine } from '../src/server/syncEngine';
import { getMockServer, getSyncEngine, refreshOnlineCache } from '../src/services/appServices';
import { getOfflineOverride, setOfflineOverride } from '../src/server/network';
import { listMeasurements } from '../src/services/dataService';
import type { SyncConflict } from '../src/domain/types';

const ENTITY_LABEL: Record<string, string> = {
  station: '测站',
  section: '断面',
  sectionVertical: '断面垂线',
  currentMeter: '流速仪',
  ratingCurve: '关系线',
  measurement: '测次',
  vertical: '测流垂线',
  measurePoint: '测点',
};

/** 冲突对比时只展示业务字段，隐藏同步内部字段 */
const HIDDEN_KEYS = new Set([
  'revision',
  'baseRevision',
  'updatedAt',
  'lastDeviceId',
  'deleted',
]);

const FIELD_LABEL: Record<string, string> = {
  code: '测次编号',
  stage: '水位',
  note: '备注',
  status: '状态',
  resultQ: '流量',
  resultArea: '断面面积',
  resultAvgVelocity: '平均流速',
  resultWidth: '水面宽',
  reviewFlag: '复核标记',
  name: '名称',
  distance: '起点距',
  depth: '水深',
  method: '测法',
  meanVelocity: '垂线均速',
  revolutions: '转数',
  duration: '历时',
  velocity: '流速',
};

export default function SyncScreen() {
  const [pending, setPending] = useState(0);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [offline, setOffline] = useState(false);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [measurements, setMeasurements] = useState<Awaited<ReturnType<typeof listMeasurements>>>([]);

  const load = useCallback(async () => {
    await refreshOnlineCache();
    setOffline(await getOfflineOverride());
    setOnline(typeof navigator === 'undefined' || navigator.onLine);
    setPending(await countOutbox());
    setConflicts(await listConflicts(false));
    setMeasurements(await listMeasurements());
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const toggleOffline = async () => {
    await setOfflineOverride(!offline);
    await load();
  };

  const doSync = async () => {
    setBusy(true);
    setReport(null);
    try {
      const r = await getSyncEngine().syncOnce();
      if (r.offline) {
        setReport('当前无网络（或处于演示离线状态），数据已留在本机，联网后再上传。');
      } else {
        setReport(
          `同步完成：推送 ${r.pushed} 条，拉取 ${r.pulled} 条，` +
            (r.conflicts > 0 ? `发现 ${r.conflicts} 条冲突待处理` : '无冲突') +
            (r.errors.length ? `；错误：${r.errors.join('；')}` : ''),
        );
      }
      await load();
    } catch (e) {
      setReport(`同步失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** 演示：让模拟后台代表"另一台手机"改一个测次，制造随后的推送冲突 */
  const simulateRemote = async () => {
    const target = measurements.find((m) => m.status === 'completed') ?? measurements[0];
    if (!target) {
      Alert.alert('没有可用测次');
      return;
    }
    setBusy(true);
    try {
      const server = getMockServer();
      // 1. 模拟另一台手机在服务端改了这条记录（服务端产生新版本）
      await server.simulateRemoteEdit(
        'measurement',
        target.id,
        {
          note: `另一台手机于 ${new Date().toLocaleTimeString('zh-CN')} 修改了备注`,
          stage: target.stage === null ? 100 : Number((target.stage + 0.11).toFixed(2)),
        },
        'dev-other-phone',
      );
      // 2. 本机也改同一记录（revision+1），并把 base 回退到本机改动前的版本，
      //    重现"两台手机基于同一版本各自修改"的真实离线场景 → 下次推送必冲突
      const db = await getDb();
      await db.runAsync(
        `UPDATE measurements
            SET revision = revision + 1,
                base_revision = MAX(base_revision - 1, 0),
                note = ?,
                updated_at = ?
          WHERE id = ?`,
        `本机于 ${new Date().toLocaleTimeString('zh-CN')} 改了备注`,
        Date.now(),
        target.id,
      );
      await db.runAsync(
        `INSERT OR IGNORE INTO sync_outbox (id, entity_type, entity_id, created_at, attempts, last_error)
         VALUES (?, 'measurement', ?, ?, 0, NULL)`,
        `obx_measurement_${target.id}`,
        target.id,
        Date.now(),
      );
      Alert.alert('已模拟两台手机同时修改', `测次 ${target.code} 本机和另一台设备都改了，现在点同步会产生冲突（不会互相覆盖）。`);
      await load();
    } catch (e) {
      Alert.alert('操作失败', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>网络状态</Text>
          <Badge text={online ? '设备在线' : '设备离线'} tone={online ? 'ok' : 'warn'} />
        </View>
        <Text style={{ color: colors.subtext, marginTop: 8 }}>
          离线时测验数据全部保存在手机 SQLite 中，不影响现场作业。
        </Text>
        <Button
          title={offline ? '取消"模拟离线"，恢复联网' : '模拟无网络（演示离线队列）'}
          variant="secondary"
          onPress={toggleOffline}
        />
      </Card>

      <Card>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 6 }}>
          待上传队列：{pending} 条
        </Text>
        <Button title="立即同步到站里" loading={busy} onPress={doSync} />
        <Button title="模拟另一台手机改数据（制造冲突）" variant="ghost" onPress={simulateRemote} />
        {report ? (
          <Text style={{ color: colors.info, marginTop: 8, lineHeight: 20 }}>{report}</Text>
        ) : null}
      </Card>

      <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text, marginBottom: 8 }}>
        冲突处理（{conflicts.length}）
      </Text>
      {conflicts.length === 0 ? (
        <EmptyState title="没有待处理冲突" hint="同一测次在两台手机上都被修改时，会在这里要求人工选择，系统不会静默覆盖" />
      ) : null}
      {conflicts.map((c) => (
        <ConflictCard key={c.id} conflict={c} onResolved={load} />
      ))}
    </ScrollView>
  );
}

function ConflictCard({ conflict, onResolved }: { conflict: SyncConflict; onResolved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { local, server } = parseConflictPayloads(conflict);
  const keys = Array.from(new Set([...Object.keys(local), ...Object.keys(server)])).filter(
    (k: string) => !HIDDEN_KEYS.has(k),
  );

  const resolve = async (which: 'local' | 'server') => {
    setBusy(true);
    try {
      // SyncEngine 实例无状态依赖，直接 new 也可；这里复用单例
      const engine: SyncEngine = getSyncEngine();
      await engine.resolveConflict(conflict.id, which);
      Alert.alert(which === 'local' ? '已保留本机版本' : '已采用对方版本', '选择已记录，可再次同步。');
      await onResolved();
    } catch (e) {
      Alert.alert('操作失败', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
          {ENTITY_LABEL[conflict.entityType] ?? conflict.entityType} 冲突
        </Text>
        <Badge text="两台设备都改过" tone="danger" />
      </View>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>
        记录 ID：{conflict.entityId}
      </Text>

      <View style={{ flexDirection: 'row', marginTop: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 8, overflow: 'hidden' }}>
        <View style={{ flex: 1, padding: 8, backgroundColor: colors.infoBg }}>
          <Text style={{ fontWeight: '800', color: colors.info, marginBottom: 6 }}>本机版本</Text>
          {keys.map((k) => (
            <DiffRow key={`l-${k}`} field={k} value={local[k]} different={String(local[k]) !== String(server[k])} />
          ))}
        </View>
        <View style={{ width: 1, backgroundColor: colors.border }} />
        <View style={{ flex: 1, padding: 8, backgroundColor: colors.warnBg }}>
          <Text style={{ fontWeight: '800', color: colors.warn, marginBottom: 6 }}>对方手机版本</Text>
          {keys.map((k) => (
            <DiffRow key={`s-${k}`} field={k} value={server[k]} different={String(local[k]) !== String(server[k])} />
          ))}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
        <Button title="保留本机" variant="secondary" loading={busy} onPress={() => resolve('local')} />
        <Button title="采用对方" loading={busy} onPress={() => resolve('server')} />
      </View>
    </Card>
  );
}

function DiffRow({ field, value, different }: { field: string; value: unknown; different: boolean }) {
  return (
    <View style={{ marginBottom: 4 }}>
      <Text style={{ fontSize: 11, color: colors.subtext }}>{FIELD_LABEL[field] ?? field}</Text>
      <Text
        style={{
          fontSize: 13,
          fontWeight: different ? '800' : '500',
          color: different ? colors.danger : colors.text,
        }}
        numberOfLines={2}
      >
        {value === null || value === undefined || value === '' ? '—' : String(value)}
      </Text>
    </View>
  );
}

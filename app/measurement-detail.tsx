import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Badge, Button, Card, EmptyState, StatRow, colors } from '../src/components/ui';
import { listPoints, listVerticals } from '../src/services/dataService';
import {
  computeLiveDischarge,
  finishMeasurement,
  getMeasurementDetail,
  reopenMeasurement,
  addVertical,
} from '../src/services/measurementService';
import { getSettings } from '../src/services/appServices';
import { fmt, verticalComplete } from '../src/domain/hydrology';
import { METHOD_LABEL } from '../src/domain/types';
import type { Measurement, Vertical } from '../src/domain/types';

interface Row {
  vertical: Vertical;
  pointsComplete: boolean;
  pointCount: number;
}

export default function MeasurementDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [measurement, setMeasurement] = useState<Measurement | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [live, setLive] = useState<Awaited<ReturnType<typeof computeLiveDischarge>> | null>(null);
  const [maxPartial, setMaxPartial] = useState(10);
  const [adding, setAdding] = useState(false);
  const [distanceText, setDistanceText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const detail = await getMeasurementDetail(id);
    setMeasurement(detail.measurement);
    const rs: Row[] = [];
    for (const v of detail.verticals) {
      const pts = await listPoints(v.id);
      rs.push({
        vertical: v,
        pointCount: pts.length,
        pointsComplete: pts.length > 0 && pts.every((p) => p.revolutions !== null && p.duration !== null),
      });
    }
    setRows(rs);
    setLive(await computeLiveDischarge(id));
    const settings = await getSettings();
    setMaxPartial(settings.maxPartialDischargePct);
  }, [id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const onFinish = async () => {
    setBusy(true);
    try {
      const result = await finishMeasurement(id);
      await load();
      const errorCount = result.issues.filter((i) => i.level === 'error').length;
      const warnCount = result.issues.filter((i) => i.level === 'warning').length;
      Alert.alert(
        result.measurement.status === 'completed' ? '测次已完成' : '还不能完成',
        result.issues.length === 0
          ? `流量 ${fmt(result.measurement.resultQ)} m³/s，断面面积 ${fmt(result.measurement.resultArea)} m²，平均流速 ${fmt(result.measurement.resultAvgVelocity)} m/s，水面宽 ${fmt(result.measurement.resultWidth)} m`
          : result.issues.map((i) => `· ${i.message}`).join('\n'),
        [{ text: '知道了' }],
      );
      void errorCount;
      void warnCount;
    } finally {
      setBusy(false);
    }
  };

  const onAdd = async () => {
    const d = Number(distanceText);
    if (!Number.isFinite(d) || d < 0) {
      Alert.alert('输入有误', '请输入有效的起点距');
      return;
    }
    await addVertical(id, d, rows.length);
    setAdding(false);
    setDistanceText('');
    await load();
  };

  if (!measurement) {
    return (
      <View style={{ padding: 24 }}>
        <Text>加载中…</Text>
      </View>
    );
  }

  const doneCount = rows.filter((r) =>
    verticalComplete({
      depth: r.vertical.depth,
      method: r.vertical.method,
      pointCount: r.pointCount,
      pointsComplete: r.pointsComplete,
    }),
  ).length;

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text }}>测次 {measurement.code}</Text>
          {measurement.status === 'in_progress' ? (
            <Badge text="进行中" tone="warn" />
          ) : (
            <Badge text="已完成" tone="ok" />
          )}
        </View>
        <Text style={{ color: colors.subtext, marginTop: 6 }}>
          {new Date(measurement.measuredAt).toLocaleString('zh-CN')}
          {measurement.stage !== null ? ` · 水位 ${fmt(measurement.stage)} m` : ''}
        </Text>
        <Text style={{ color: colors.subtext, marginTop: 2 }}>
          水边 {measurement.leftEdgeDistance} ~ {measurement.rightEdgeDistance} m ·
          岸边系数 {measurement.leftBankCoeff}/{measurement.rightBankCoeff}
        </Text>
      </Card>

      <Card>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 6 }}>
          实时试算（已测 {doneCount}/{rows.length} 条垂线）
        </Text>
        <StatRow label="断面流量 Q" value={fmt(live?.Q ?? null)} unit="m³/s" />
        <StatRow label="过水面积 A" value={fmt(live?.area ?? null)} unit="m²" />
        <StatRow label="平均流速" value={fmt(live?.avgVelocity ?? null)} unit="m/s" />
        <StatRow label="水面宽 B" value={fmt(live?.width ?? null)} unit="m" />
        <StatRow label="最大部分流量占比" value={fmt(live?.maxPartialRatioPct ?? null, 1)} unit="%" />
        {live?.ratedQ !== null && live?.ratedQ !== undefined ? (
          <StatRow label="关系线查算流量" value={fmt(live.ratedQ)} unit="m³/s" />
        ) : null}
        {live?.deviationPct !== null && live?.deviationPct !== undefined ? (
          <View style={{ marginTop: 6 }}>
            <Badge
              text={`与关系线偏差 ${fmt(live.deviationPct, 1)}%`}
              tone={live.deviationPct > maxPartial ? 'danger' : 'ok'}
            />
          </View>
        ) : null}
        {live && live.maxPartialRatioPct > maxPartial ? (
          <Text style={{ color: colors.warn, fontWeight: '700', marginTop: 8 }}>
            ⚠ 有部分流量占比超过 {maxPartial}%，应在对应两条垂线之间加测垂线
          </Text>
        ) : null}
      </Card>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button title="＋ 加测垂线" variant="secondary" onPress={() => setAdding(true)} />
        {measurement.status === 'in_progress' ? (
          <Button title="完成测次算流量" loading={busy} onPress={onFinish} />
        ) : (
          <Button title="重新打开补测" variant="secondary" onPress={async () => {
            await reopenMeasurement(id);
            await load();
          }} />
        )}
      </View>

      {rows.length === 0 ? <EmptyState title="还没有垂线" hint="加测第一条垂线开始测验" /> : null}

      {rows.map((r, idx) => {
        const v = r.vertical;
        const complete = verticalComplete({
          depth: v.depth,
          method: v.method,
          pointCount: r.pointCount,
          pointsComplete: r.pointsComplete,
        });
        return (
          <Pressable
            key={v.id}
            onPress={() => router.push({ pathname: '/vertical', params: { id: v.id, measurementId: id } })}
          >
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
                  #{idx + 1} · 起点距 {v.distance} m
                </Text>
                {complete ? <Badge text="已测完" tone="ok" /> : <Badge text="待测验" tone="warn" />}
              </View>
              <View style={{ flexDirection: 'row', gap: 16, marginTop: 8 }}>
                <Text style={cellText}>水深：{v.depth === null ? '未测' : `${fmt(v.depth)} m`}</Text>
                <Text style={cellText}>
                  测法：{v.method ? METHOD_LABEL[v.method] : '—'}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 16, marginTop: 4 }}>
                <Text style={cellText}>测点：{r.pointCount} 个</Text>
                <Text style={cellText}>
                  垂线均速：{v.meanVelocity === null ? '—' : `${fmt(v.meanVelocity, 3)} m/s`}
                </Text>
              </View>
            </Card>
          </Pressable>
        );
      })}

      <Modal visible={adding} transparent animationType="fade" onRequestClose={() => setAdding(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#fff', borderRadius: 14, padding: 18 }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text, marginBottom: 12 }}>
              加测垂线
            </Text>
            <Text style={{ color: colors.subtext, marginBottom: 6 }}>起点距（m）</Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 18,
                marginBottom: 14,
              }}
              value={distanceText}
              onChangeText={setDistanceText}
              keyboardType="numeric"
              placeholder="如：14"
              autoFocus
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="取消" variant="ghost" onPress={() => setAdding(false)} />
              <Button title="确定" onPress={onAdd} />
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const cellText = { color: colors.subtext, fontSize: 14, fontWeight: '600' as const };

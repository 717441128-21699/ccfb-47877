import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, Text, TextInput, View } from 'react-native';
import { Badge, Button, Card, colors } from '../src/components/ui';
import { getVertical, listPoints, getMeter, getMeasurement } from '../src/services/dataService';
import {
  checkPoint,
  overrideVerticalMethod,
  savePointReading,
  setVerticalDepth,
} from '../src/services/measurementService';
import { getSettings } from '../src/services/appServices';
import { fmt, planPoints } from '../src/domain/hydrology';
import { relativeDepthLabel } from '../src/domain/settings';
import { METHOD_LABEL } from '../src/domain/types';
import type { MeasurePoint, PointMethod, Vertical } from '../src/domain/types';

const METHODS: PointMethod[] = ['one', 'two', 'three', 'five'];

export default function VerticalScreen() {
  const { id, measurementId } = useLocalSearchParams<{ id: string; measurementId: string }>();
  const [vertical, setVertical] = useState<Vertical | null>(null);
  const [points, setPoints] = useState<MeasurePoint[]>([]);
  const [depthText, setDepthText] = useState('');
  const [minDuration, setMinDuration] = useState(100);
  const [meterK, setMeterK] = useState(0.25);
  const [meterC, setMeterC] = useState(0);
  const [meterLabel, setMeterLabel] = useState('');
  const [issuesByPoint, setIssuesByPoint] = useState<Record<string, string[]>>({});

  const load = useCallback(async () => {
    const v = await getVertical(id);
    if (!v) return;
    setVertical(v);
    setDepthText(v.depth === null ? '' : String(v.depth));
    const pts = await listPoints(id);
    setPoints(pts);
    const settings = await getSettings();
    setMinDuration(settings.minDurationSec);
    const m = await getMeasurement(measurementId);
    if (m) {
      const meter = await getMeter(m.meterId);
      if (meter) {
        setMeterK(meter.formulaK);
        setMeterC(meter.formulaC);
        setMeterLabel(`${meter.serialNo}：v = ${meter.formulaK}·N/T ${meter.formulaC >= 0 ? '+' : '−'} ${Math.abs(meter.formulaC)}`);
      }
    }
    const issueMap: Record<string, string[]> = {};
    for (const p of pts) {
      const iss = await checkPoint(p.id);
      if (iss.length) issueMap[p.id] = iss.map((x) => x.message);
    }
    setIssuesByPoint(issueMap);
  }, [id, measurementId]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const onSaveDepth = async () => {
    const d = Number(depthText);
    if (!Number.isFinite(d) || d <= 0) {
      Alert.alert('输入有误', '请输入大于 0 的水深（m）');
      return;
    }
    await setVerticalDepth(id, d);
    await load();
  };

  const onOverride = async (method: PointMethod) => {
    await overrideVerticalMethod(id, method);
    await load();
  };

  const onReading = async (pointId: string, field: 'revolutions' | 'duration', text: string) => {
    const n = text.trim() === '' ? null : Number(text);
    if (n !== null && (!Number.isFinite(n) || n < 0)) return;
    const current = points.find((p) => p.id === pointId);
    await savePointReading(pointId, {
      revolutions: field === 'revolutions' ? n : current?.revolutions ?? null,
      duration: field === 'duration' ? n : current?.duration ?? null,
    });
    await load();
  };

  if (!vertical) {
    return (
      <View style={{ padding: 24 }}>
        <Text>加载中…</Text>
      </View>
    );
  }

  const planned = vertical.depth !== null && vertical.method ? planPoints(vertical.depth, vertical.method) : [];

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <Card>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
          起点距 {vertical.distance} m 的垂线
        </Text>
        {meterLabel ? (
          <Text style={{ color: colors.primary, fontWeight: '700', marginTop: 6 }}>{meterLabel}</Text>
        ) : null}
      </Card>

      {/* 第一步：测水深 */}
      <Card>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 8 }}>
          ① 测水深
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.subtext, marginBottom: 4 }}>垂线水深 (m)</Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 20,
                fontWeight: '700',
              }}
              value={depthText}
              onChangeText={setDepthText}
              keyboardType="numeric"
              placeholder="如：3.45"
            />
          </View>
          <Button title={vertical.depth === null ? '确定布点' : '更新水深'} onPress={onSaveDepth} />
        </View>
        {vertical.method ? (
          <View style={{ marginTop: 10 }}>
            <Badge text={`自动选测法：${METHOD_LABEL[vertical.method]}`} tone="info" />
          </View>
        ) : null}
      </Card>

      {/* 测法人工调整 */}
      {vertical.method ? (
        <Card>
          <Text style={{ fontWeight: '800', color: colors.text, marginBottom: 8 }}>测法（可人工调整）</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {METHODS.map((m) => (
              <View
                key={m}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 999,
                  borderWidth: 1,
                  backgroundColor: vertical.method === m ? colors.primary : '#fff',
                  borderColor: vertical.method === m ? colors.primary : colors.border,
                }}
              >
                <Text
                  onPress={() => onOverride(m)}
                  style={{ color: vertical.method === m ? '#fff' : colors.text, fontWeight: '700', fontSize: 13 }}
                >
                  {METHOD_LABEL[m]}
                </Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {/* 第二步：逐点记转数历时 */}
      {planned.length > 0 ? (
        <Card>
          <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 4 }}>
            ② 逐测点记录（历时不少于 {minDuration} 秒）
          </Text>
          {planned.map((pp, i) => {
            const point = points[i];
            const issues = point ? issuesByPoint[point.id] ?? [] : [];
            return (
              <View
                key={pp.relativeDepth}
                style={{
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 10,
                  padding: 12,
                  marginTop: 10,
                  backgroundColor: '#fafcfb',
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontWeight: '800', color: colors.text }}>
                    {relativeDepthLabel(pp.relativeDepth)} · 下放 {fmt(pp.absoluteDepth)} m
                  </Text>
                  {point && point.velocity !== null && point.velocity !== undefined ? (
                    <Badge text={`v = ${fmt(point.velocity, 3)} m/s`} tone="ok" />
                  ) : (
                    <Badge text="未测" tone="muted" />
                  )}
                </View>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.subtext, marginBottom: 4 }}>总转数 N（圈）</Text>
                    <TextInput
                      style={readingInput}
                      value={point?.revolutions === null || point?.revolutions === undefined ? '' : String(point.revolutions)}
                      onChangeText={(t) => point && onReading(point.id, 'revolutions', t)}
                      keyboardType="numeric"
                      placeholder="如：268"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.subtext, marginBottom: 4 }}>历时 T（秒）</Text>
                    <TextInput
                      style={[readingInput, point && point.duration !== null && point.duration !== undefined && point.duration < minDuration ? { borderColor: colors.danger } : null]}
                      value={point?.duration === null || point?.duration === undefined ? '' : String(point.duration)}
                      onChangeText={(t) => point && onReading(point.id, 'duration', t)}
                      keyboardType="numeric"
                      placeholder={`≥ ${minDuration}`}
                    />
                  </View>
                </View>
                {issues.map((msg, j) => (
                  <Text key={j} style={{ color: colors.danger, fontSize: 13, marginTop: 6, fontWeight: '600' }}>
                    ⚠ {msg}
                  </Text>
                ))}
                {point && point.velocity !== null && point.velocity !== undefined ? (
                  <Text style={{ color: colors.subtext, fontSize: 12, marginTop: 6 }}>
                    计算式：{meterK} × {point.revolutions}/{point.duration} {meterC >= 0 ? '+' : '−'} {Math.abs(meterC)} = {fmt(point.velocity, 3)} m/s
                  </Text>
                ) : null}
              </View>
            );
          })}
        </Card>
      ) : null}

      {/* 第三步：垂线平均流速 */}
      <Card>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 6 }}>
          ③ 垂线平均流速
        </Text>
        <Text style={{ fontSize: 26, fontWeight: '900', color: vertical.meanVelocity === null ? colors.muted : colors.primary }}>
          {vertical.meanVelocity === null ? '测点未齐' : `${fmt(vertical.meanVelocity, 3)} m/s`}
        </Text>
        <Button title="返回测次" variant="secondary" onPress={() => router.back()} />
      </Card>
    </ScrollView>
  );
}

const readingInput = {
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 8,
  paddingHorizontal: 10,
  paddingVertical: 8,
  fontSize: 18,
  fontWeight: '700' as const,
  backgroundColor: '#fff',
};

import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Badge, Button, Card, EmptyState, colors } from '../src/components/ui';
import { listMeasurements, listStations } from '../src/services/dataService';
import { fmt } from '../src/domain/hydrology';
import type { Measurement, Station } from '../src/domain/types';

export default function MeasurementsScreen() {
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [stations, setStations] = useState<Station[]>([]);

  const load = useCallback(async () => {
    const [m, s] = await Promise.all([listMeasurements(), listStations()]);
    setMeasurements(m);
    setStations(s);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const stationName = (id: string) => stations.find((s) => s.id === id)?.name ?? '—';

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Button title="新建测次" onPress={() => router.push('/measurement-new')} />
      {measurements.length === 0 ? (
        <EmptyState title="还没有测次" hint="新建测次后到现场按垂线逐条测验" />
      ) : null}
      {measurements.map((m) => (
        <Pressable
          key={m.id}
          onPress={() => router.push({ pathname: '/measurement-detail', params: { id: m.id } })}
        >
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>
                测次 {m.code}
              </Text>
              {m.status === 'in_progress' ? (
                <Badge text="进行中" tone="warn" />
              ) : (
                <Badge text="已完成" tone="ok" />
              )}
            </View>
            <Text style={{ color: colors.subtext, marginTop: 4 }}>
              {stationName(m.stationId)} · {new Date(m.measuredAt).toLocaleDateString('zh-CN')}
              {m.stage !== null ? ` · 水位 ${fmt(m.stage, 2)} m` : ''}
            </Text>
            {m.status === 'completed' ? (
              <View style={{ marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <Metric label="流量" value={`${fmt(m.resultQ)}`} unit="m³/s" />
                <Metric label="平均流速" value={`${fmt(m.resultAvgVelocity)}`} unit="m/s" />
                <Metric label="水面宽" value={`${fmt(m.resultWidth)}`} unit="m" />
              </View>
            ) : null}
            {m.reviewFlag === 1 ? (
              <View style={{ marginTop: 8 }}>
                <Badge
                  text={`偏差超限 ${fmt(m.resultDeviationPct, 1)}%，需复核`}
                  tone="danger"
                />
              </View>
            ) : null}
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function Metric({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <View>
      <Text style={{ fontSize: 12, color: colors.subtext }}>{label}</Text>
      <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
        {value} <Text style={{ fontSize: 12, color: colors.subtext }}>{unit}</Text>
      </Text>
    </View>
  );
}

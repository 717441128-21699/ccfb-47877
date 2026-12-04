import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Badge, Button, Card, EmptyState, colors } from '../src/components/ui';
import { deleteMeter, listMeters, listStations } from '../src/services/dataService';
import type { CurrentMeter, Station } from '../src/domain/types';

export default function MetersScreen() {
  const [meters, setMeters] = useState<CurrentMeter[]>([]);
  const [stations, setStations] = useState<Station[]>([]);

  const load = useCallback(async () => {
    const [m, s] = await Promise.all([listMeters(), listStations()]);
    setMeters(m);
    setStations(s);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const stationName = (id: string | null) =>
    id ? stations.find((s) => s.id === id)?.name ?? '—' : '全局共用';

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Button title="登记流速仪" onPress={() => router.push('/meter-edit')} />
      {meters.length === 0 ? <EmptyState title="还没有流速仪" /> : null}
      {meters.map((m) => (
        <Card key={m.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>{m.serialNo}</Text>
            <Badge text={stationName(m.stationId)} tone="muted" />
          </View>
          <Text style={{ fontSize: 16, color: colors.primary, fontWeight: '700', marginTop: 8 }}>
            v = {m.formulaK} × (N/T) {m.formulaC >= 0 ? '+' : '−'} {Math.abs(m.formulaC)}
          </Text>
          <Text style={{ color: colors.subtext, marginTop: 4 }}>
            检定转率范围：{m.minRps ?? '?'} ~ {m.maxRps ?? '?'} r/s
          </Text>
          {m.note ? <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{m.note}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
            <Button
              title="编辑"
              small
              variant="secondary"
              onPress={() => router.push({ pathname: '/meter-edit', params: { id: m.id } })}
            />
            <Button
              title="删除"
              small
              variant="ghost"
              onPress={() =>
                Alert.alert('删除流速仪', `确定删除 ${m.serialNo}？`, [
                  { text: '取消', style: 'cancel' },
                  {
                    text: '删除',
                    style: 'destructive',
                    onPress: async () => {
                      await deleteMeter(m.id);
                      await load();
                    },
                  },
                ])
              }
            />
          </View>
        </Card>
      ))}
    </ScrollView>
  );
}

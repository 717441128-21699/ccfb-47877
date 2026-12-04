import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Badge, Button, Card, EmptyState, colors } from '../src/components/ui';
import { deleteStation, listStations } from '../src/services/dataService';
import type { Station } from '../src/domain/types';

export default function StationsScreen() {
  const [stations, setStations] = useState<Station[]>([]);

  const load = useCallback(async () => {
    setStations(await listStations());
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const onDelete = (s: Station) => {
    Alert.alert('删除测站', `确定删除「${s.name}」？删除会在同步时通知其他设备。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          await deleteStation(s.id);
          await load();
        },
      },
    ]);
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Button title="新建测站" onPress={() => router.push('/station-edit')} />
      {stations.length === 0 ? (
        <EmptyState title="还没有测站" hint="点上面的按钮新建第一个测站" />
      ) : (
        stations.map((s) => (
          <Pressable
            key={s.id}
            onPress={() => router.push({ pathname: '/sections', params: { stationId: s.id } })}
          >
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>{s.name}</Text>
                  <Text style={{ color: colors.subtext, marginTop: 3 }}>
                    {s.riverName} · 站码 {s.code}
                  </Text>
                  {s.location ? (
                    <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{s.location}</Text>
                  ) : null}
                </View>
                <Badge text="断面 →" tone="info" />
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <Button
                  title="编辑"
                  small
                  variant="secondary"
                  onPress={() => router.push({ pathname: '/station-edit', params: { id: s.id } })}
                />
                <Button title="删除" small variant="ghost" onPress={() => onDelete(s)} />
              </View>
            </Card>
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}

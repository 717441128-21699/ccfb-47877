import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Badge, Button, Card, EmptyState, colors } from '../src/components/ui';
import {
  deleteSection,
  deleteSectionVertical,
  listSectionVerticals,
  listSections,
  listStations,
  saveSectionVertical,
} from '../src/services/dataService';
import type { Section, SectionVertical, Station } from '../src/domain/types';

export default function SectionsScreen() {
  const { stationId } = useLocalSearchParams<{ stationId: string }>();
  const [station, setStation] = useState<Station | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [verticals, setVerticals] = useState<Record<string, SectionVertical[]>>({});
  const [addingFor, setAddingFor] = useState<Section | null>(null);
  const [distanceText, setDistanceText] = useState('');

  const load = useCallback(async () => {
    const [s, secs] = await Promise.all([listStations(), listSections(stationId)]);
    setStation(s.find((x) => x.id === stationId) ?? null);
    setSections(secs);
    const map: Record<string, SectionVertical[]> = {};
    for (const sec of secs) {
      map[sec.id] = await listSectionVerticals(sec.id);
    }
    setVerticals(map);
  }, [stationId]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const onDeleteSection = (sec: Section) => {
    Alert.alert('删除断面', `确定删除「${sec.name}」？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          await deleteSection(sec.id);
          await load();
        },
      },
    ]);
  };

  const confirmAdd = async () => {
    const d = Number(distanceText);
    if (!addingFor || !Number.isFinite(d) || d < 0) {
      Alert.alert('输入有误', '请输入不小于 0 的起点距');
      return;
    }
    const count = (verticals[addingFor.id] ?? []).length;
    await saveSectionVertical({ sectionId: addingFor.id, distance: d, sortOrder: count });
    setAddingFor(null);
    setDistanceText('');
    await load();
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Card>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
          {station?.name ?? '测站'}
        </Text>
        <Text style={{ color: colors.subtext, marginTop: 4 }}>
          固定垂线按起点距布置，测验时还可临时加测
        </Text>
      </Card>

      <Button
        title="新建断面"
        onPress={() => router.push({ pathname: '/section-edit', params: { stationId } })}
      />

      {sections.length === 0 ? <EmptyState title="还没有断面" /> : null}

      {sections.map((sec) => (
        <Card key={sec.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>{sec.name}</Text>
            <Badge text={`${verticals[sec.id]?.length ?? 0} 条固定垂线`} tone="info" />
          </View>
          <Text style={{ color: colors.subtext, marginTop: 4 }}>
            岸边系数：左 {sec.leftBankCoeff} / 右 {sec.rightBankCoeff}
          </Text>

          <View style={{ marginTop: 8, gap: 6 }}>
            {(verticals[sec.id] ?? []).map((v) => (
              <View
                key={v.id}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                  backgroundColor: '#f2f5f3',
                  borderRadius: 8,
                }}
              >
                <Text style={{ color: colors.text, fontWeight: '600' }}>
                  #{v.sortOrder + 1} · 起点距 {v.distance} m
                </Text>
                <Pressable
                  hitSlop={10}
                  onPress={() =>
                    Alert.alert('移除垂线', '移除这条固定垂线？', [
                      { text: '取消', style: 'cancel' },
                      {
                        text: '移除',
                        style: 'destructive',
                        onPress: async () => {
                          await deleteSectionVertical(v.id);
                          await load();
                        },
                      },
                    ])
                  }
                >
                  <Text style={{ color: colors.danger, fontWeight: '700' }}>移除</Text>
                </Pressable>
              </View>
            ))}
          </View>

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
            <Button title="加固定垂线" small variant="secondary" onPress={() => setAddingFor(sec)} />
            <Button
              title="编辑断面"
              small
              variant="secondary"
              onPress={() => router.push({ pathname: '/section-edit', params: { stationId, id: sec.id } })}
            />
            <Button title="删除" small variant="ghost" onPress={() => onDeleteSection(sec)} />
          </View>
        </Card>
      ))}

      <Modal visible={addingFor !== null} transparent animationType="fade" onRequestClose={() => setAddingFor(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#fff', borderRadius: 14, padding: 18 }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text, marginBottom: 12 }}>
              新增固定垂线{addingFor ? `（${addingFor.name}）` : ''}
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
              placeholder="如：12"
              autoFocus
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="取消" variant="ghost" onPress={() => setAddingFor(null)} />
              <Button title="确定" onPress={confirmAdd} />
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

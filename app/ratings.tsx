import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Button, Card, EmptyState, colors } from '../src/components/ui';
import { listRatingCurves, listStations, saveRatingCurve } from '../src/services/dataService';
import type { RatingCurve, RatingPoint, Station } from '../src/domain/types';

export default function RatingsScreen() {
  const [stations, setStations] = useState<Station[]>([]);
  const [curves, setCurves] = useState<RatingCurve[]>([]);
  const [editing, setEditing] = useState<{ stationId: string; curve: RatingCurve | null } | null>(null);

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([listStations(), listRatingCurvesAll()]);
    setStations(s);
    setCurves(c);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const pointsOf = (c: RatingCurve): RatingPoint[] => {
    try {
      return JSON.parse(c.pointsJson) as RatingPoint[];
    } catch {
      return [];
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      {stations.length === 0 ? <EmptyState title="请先建立测站" /> : null}
      {stations.map((s) => {
        const mine = curves.filter((c) => c.stationId === s.id);
        return (
          <Card key={s.id}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>{s.name}</Text>
            {mine.length === 0 ? (
              <Text style={{ color: colors.muted, marginTop: 6 }}>暂无关系线</Text>
            ) : (
              mine.map((c) => (
                <Pressable
                  key={c.id}
                  onPress={() => setEditing({ stationId: s.id, curve: c })}
                  style={{ marginTop: 8, backgroundColor: '#f2f5f3', borderRadius: 8, padding: 10 }}
                >
                  <Text style={{ fontWeight: '700', color: colors.text }}>{c.name}</Text>
                  <Text style={{ color: colors.subtext, marginTop: 4 }}>
                    {pointsOf(c)
                      .map((p) => `${p.stage.toFixed(1)}m→${Math.round(p.discharge)}m³/s`)
                      .join('  ')}
                  </Text>
                </Pressable>
              ))
            )}
            <Button
              title={mine.length ? '编辑关系线' : '新建关系线'}
              small
              variant="secondary"
              onPress={() => setEditing({ stationId: s.id, curve: mine[0] ?? null })}
            />
          </Card>
        );
      })}

      {editing ? (
        <RatingEditor
          stationId={editing.stationId}
          curve={editing.curve}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      ) : null}
    </ScrollView>
  );
}

async function listRatingCurvesAll(): Promise<RatingCurve[]> {
  const stations = await listStations();
  const all = await Promise.all(stations.map((s) => listRatingCurves(s.id)));
  return all.flat();
}

function RatingEditor({
  stationId,
  curve,
  onClose,
  onSaved,
}: {
  stationId: string;
  curve: RatingCurve | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(curve?.name ?? '2026 年汛期临时曲线');
  const initial = curve
    ? (JSON.parse(curve.pointsJson) as RatingPoint[]).map((p) => ({
        stage: String(p.stage),
        discharge: String(p.discharge),
      }))
    : [{ stage: '', discharge: '' }];
  const [rows, setRows] = useState<Array<{ stage: string; discharge: string }>>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const points: RatingPoint[] = [];
    for (const r of rows) {
      const st = Number(r.stage);
      const q = Number(r.discharge);
      if (r.stage.trim() === '' && r.discharge.trim() === '') continue;
      if (!Number.isFinite(st) || !Number.isFinite(q) || q < 0) {
        setError('每行都要填有效的水位和流量');
        return;
      }
      points.push({ stage: st, discharge: q });
    }
    if (points.length < 2) {
      setError('至少需要 2 个节点才能内插');
      return;
    }
    points.sort((a, b) => a.stage - b.stage);
    setSaving(true);
    try {
      await saveRatingCurve({
        id: curve?.id,
        stationId,
        name: name.trim() || '未命名关系线',
        pointsJson: JSON.stringify(points),
      });
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: colors.bg, maxHeight: '88%', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16 }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: 10 }}>
            水位流量关系线
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="曲线名称"
            style={{
              backgroundColor: '#fff',
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 8,
              padding: 10,
              fontSize: 16,
              marginBottom: 10,
            }}
          />
          <View style={{ flexDirection: 'row', marginBottom: 6 }}>
            <Text style={{ flex: 1, fontWeight: '700', color: colors.subtext }}>水位 (m)</Text>
            <Text style={{ flex: 1, fontWeight: '700', color: colors.subtext }}>流量 (m³/s)</Text>
            <View style={{ width: 60 }} />
          </View>
          <ScrollView style={{ maxHeight: 360 }}>
            {rows.map((r, i) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                <TextInput
                  style={cellInput}
                  value={r.stage}
                  onChangeText={(t) =>
                    setRows((prev) => prev.map((x, j) => (j === i ? { ...x, stage: t } : x)))
                  }
                  keyboardType="numeric"
                  placeholder="100.0"
                />
                <TextInput
                  style={cellInput}
                  value={r.discharge}
                  onChangeText={(t) =>
                    setRows((prev) => prev.map((x, j) => (j === i ? { ...x, discharge: t } : x)))
                  }
                  keyboardType="numeric"
                  placeholder="62"
                />
                <Pressable
                  hitSlop={10}
                  style={{ width: 60, alignItems: 'center' }}
                  onPress={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                >
                  <Text style={{ color: colors.danger, fontWeight: '800' }}>删除</Text>
                </Pressable>
              </View>
            ))}
            <Button
              title="＋ 增加节点"
              variant="ghost"
              onPress={() => setRows((prev) => [...prev, { stage: '', discharge: '' }])}
            />
          </ScrollView>
          {error ? (
            <Text style={{ color: colors.danger, marginVertical: 6 }}>{error}</Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="取消" variant="ghost" onPress={onClose} />
            <Button title="保存关系线" loading={saving} onPress={save} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const cellInput = {
  flex: 1,
  backgroundColor: '#fff',
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 8,
  paddingHorizontal: 10,
  paddingVertical: 8,
  fontSize: 16,
  marginRight: 8,
};

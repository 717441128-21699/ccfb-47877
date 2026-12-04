import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Button, Card, Field, colors } from '../src/components/ui';
import { parseNumber } from '../src/components/useFocusRefresh';
import { getMeter, listStations, saveMeter } from '../src/services/dataService';

export default function MeterEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [stationId, setStationId] = useState<string | null>(null);
  const [serialNo, setSerialNo] = useState('');
  const [K, setK] = useState('0.25');
  const [C, setC] = useState('0.005');
  const [minRps, setMinRps] = useState('');
  const [maxRps, setMaxRps] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [stationList, setStationList] = useState<Awaited<ReturnType<typeof listStations>>>([]);

  useEffect(() => {
    void listStations().then(setStationList);
  }, []);

  useEffect(() => {
    if (id) {
      void getMeter(id).then((m) => {
        if (m) {
          setStationId(m.stationId);
          setSerialNo(m.serialNo);
          setK(String(m.formulaK));
          setC(String(m.formulaC));
          setMinRps(m.minRps === null ? '' : String(m.minRps));
          setMaxRps(m.maxRps === null ? '' : String(m.maxRps));
          setNote(m.note);
        }
      });
    }
  }, [id]);

  const onSave = async () => {
    const k = parseNumber(K);
    const c = parseNumber(C);
    if (!serialNo.trim()) return setError('仪器编号必填');
    if (k === null || k <= 0) return setError('K 必须为正数');
    if (c === null) return setError('c 必须是数字');
    setSaving(true);
    try {
      await saveMeter({
        id,
        stationId,
        serialNo: serialNo.trim(),
        formulaK: k,
        formulaC: c,
        minRps: parseNumber(minRps),
        maxRps: parseNumber(maxRps),
        note,
      });
      router.back();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Field label="仪器编号" value={serialNo} onChangeText={setSerialNo} placeholder="如：LS25-3A-0612" />

        <Text style={{ fontWeight: '700', color: colors.subtext, marginBottom: 6 }}>所属测站</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
          <Chip label="全局共用" selected={stationId === null} onPress={() => setStationId(null)} />
          {stationList.map((s) => (
            <Chip key={s.id} label={s.name} selected={stationId === s.id} onPress={() => setStationId(s.id)} />
          ))}
        </View>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Field label="螺距系数 K" value={K} onChangeText={setK} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="摩阻 c（m/s）" value={C} onChangeText={setC} keyboardType="numeric" />
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Field label="转率下限（r/s）" value={minRps} onChangeText={setMinRps} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="转率上限（r/s）" value={maxRps} onChangeText={setMaxRps} keyboardType="numeric" />
          </View>
        </View>
        <Field label="备注" value={note} onChangeText={setNote} placeholder="检定日期、送检情况等" />
        {error ? <Text style={{ color: colors.danger, marginBottom: 8 }}>{error}</Text> : null}
        <Button title="保存" loading={saving} onPress={onSave} />
      </Card>
    </ScrollView>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <View
      style={{
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 999,
        borderWidth: 1,
        backgroundColor: selected ? colors.primary : '#fff',
        borderColor: selected ? colors.primary : colors.border,
      }}
    >
      <Text
        onPress={onPress}
        style={{ color: selected ? '#fff' : colors.text, fontWeight: '700', fontSize: 13 }}
      >
        {label}
      </Text>
    </View>
  );
}

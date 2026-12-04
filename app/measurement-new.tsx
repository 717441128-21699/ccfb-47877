import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View, type TextStyle } from 'react-native';
import { Button, Card, Field, colors } from '../src/components/ui';
import { parseNumber } from '../src/components/useFocusRefresh';
import {
  listMeters,
  listSectionVerticals,
  listSections,
  listStations,
} from '../src/services/dataService';
import { createMeasurement, addVertical } from '../src/services/measurementService';
import type { CurrentMeter, Section, Station } from '../src/domain/types';

export default function NewMeasurementScreen() {
  const [stations, setStations] = useState<Station[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [meters, setMeters] = useState<CurrentMeter[]>([]);
  const [fixedDistances, setFixedDistances] = useState<number[]>([]);

  const [stationId, setStationId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [meterId, setMeterId] = useState('');
  const [code, setCode] = useState('');
  const [stage, setStage] = useState('');
  const [leftEdge, setLeftEdge] = useState('');
  const [rightEdge, setRightEdge] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void listStations().then((s) => {
      setStations(s);
      if (s[0]) setStationId(s[0].id);
    });
  }, []);

  useEffect(() => {
    if (!stationId) return;
    void listSections(stationId).then(async (secs) => {
      setSections(secs);
      setSectionId(secs[0]?.id ?? '');
      const ms = await listMeters(stationId);
      setMeters(ms);
      setMeterId(ms[0]?.id ?? '');
    });
  }, [stationId]);

  useEffect(() => {
    if (!sectionId) {
      setFixedDistances([]);
      return;
    }
    void listSectionVerticals(sectionId).then((vs) => {
      setFixedDistances(vs.map((v) => v.distance));
      const sec = sections.find((x) => x.id === sectionId);
      // 水边起点距没有独立字段，用固定垂线范围给个可改的默认值
      if (vs.length > 0) {
        const min = vs[0]!.distance;
        const max = vs[vs.length - 1]!.distance;
        setLeftEdge(String(Math.max(0, min - 3)));
        setRightEdge(String(max + 3));
      } else if (sec) {
        setLeftEdge('');
        setRightEdge('');
      }
    });
  }, [sectionId, sections]);

  const onStart = async () => {
    setError(null);
    if (!stationId || !sectionId || !meterId) return setError('请选择测站、断面和流速仪');
    if (!code.trim()) return setError('请填写测次编号');
    const le = parseNumber(leftEdge);
    const re = parseNumber(rightEdge);
    if (le === null || re === null || re <= le) return setError('水边起点距填写有误，右岸应大于左岸');

    setSaving(true);
    try {
      const m = await createMeasurement({
        stationId,
        sectionId,
        meterId,
        code: code.trim(),
        measuredAt: Date.now(),
        stage: parseNumber(stage),
        leftEdgeDistance: le,
        rightEdgeDistance: re,
      });
      // 按断面固定垂线预建测验垂线（水深到现场再测）
      for (let i = 0; i < fixedDistances.length; i++) {
        await addVertical(m.id, fixedDistances[i]!, i);
      }
      router.replace({ pathname: '/measurement-detail', params: { id: m.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Text style={labelStyle}>测站</Text>
        <Selector items={stations.map((s) => ({ value: s.id, label: s.name }))} selected={stationId} onSelect={setStationId} />

        <Text style={labelStyle}>测验断面</Text>
        <Selector items={sections.map((s) => ({ value: s.id, label: s.name }))} selected={sectionId} onSelect={setSectionId} />
        {fixedDistances.length > 0 ? (
          <Text style={{ color: colors.subtext, fontSize: 13, marginBottom: 10 }}>
            已带 {fixedDistances.length} 条固定垂线：{fixedDistances.join('、')} m
          </Text>
        ) : (
          <Text style={{ color: colors.warn, fontSize: 13, marginBottom: 10 }}>
            该断面没有固定垂线，测验时可在详情页逐条添加
          </Text>
        )}

        <Text style={labelStyle}>流速仪</Text>
        <Selector
          items={meters.map((m) => ({ value: m.id, label: `${m.serialNo}（K=${m.formulaK}, c=${m.formulaC}）` }))}
          selected={meterId}
          onSelect={setMeterId}
        />

        <Field label="测次编号" value={code} onChangeText={setCode} placeholder="如：2026-19" keyboardType="numeric" />
        <Field label="水位（m，可暂不填）" value={stage} onChangeText={setStage} keyboardType="numeric" />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Field label="左岸水边起点距 (m)" value={leftEdge} onChangeText={setLeftEdge} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="右岸水边起点距 (m)" value={rightEdge} onChangeText={setRightEdge} keyboardType="numeric" />
          </View>
        </View>

        {error ? <Text style={{ color: colors.danger, marginBottom: 8 }}>{error}</Text> : null}
        <Button title="开始测验" loading={saving} onPress={onStart} />
      </Card>
    </ScrollView>
  );
}

const labelStyle: TextStyle = { fontWeight: '700', color: colors.subtext, marginBottom: 6, marginTop: 8 };

function Selector({
  items,
  selected,
  onSelect,
}: {
  items: Array<{ value: string; label: string }>;
  selected: string;
  onSelect: (v: string) => void;
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
      {items.map((it) => (
        <View
          key={it.value}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 999,
            borderWidth: 1,
            backgroundColor: selected === it.value ? colors.primary : '#fff',
            borderColor: selected === it.value ? colors.primary : colors.border,
          }}
        >
          <Text
            onPress={() => onSelect(it.value)}
            style={{ color: selected === it.value ? '#fff' : colors.text, fontWeight: '700', fontSize: 13 }}
          >
            {it.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

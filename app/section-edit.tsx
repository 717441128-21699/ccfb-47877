import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { Button, Card, Field, colors } from '../src/components/ui';
import { parseNumber } from '../src/components/useFocusRefresh';
import { getSection, saveSection } from '../src/services/dataService';

export default function SectionEditScreen() {
  const { stationId, id } = useLocalSearchParams<{ stationId: string; id?: string }>();
  const [name, setName] = useState('');
  const [left, setLeft] = useState('0.7');
  const [right, setRight] = useState('0.7');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (id) {
      void getSection(id).then((s) => {
        if (s) {
          setName(s.name);
          setLeft(String(s.leftBankCoeff));
          setRight(String(s.rightBankCoeff));
        }
      });
    }
  }, [id]);

  const onSave = async () => {
    const l = parseNumber(left);
    const r = parseNumber(right);
    if (!name.trim()) return setError('断面名称必填');
    if (l === null || r === null || l <= 0 || l > 1 || r <= 0 || r > 1) {
      return setError('岸边系数应在 0~1 之间（斜坡常用 0.67~0.75）');
    }
    setSaving(true);
    try {
      await saveSection({ id, stationId, name: name.trim(), leftBankCoeff: l, rightBankCoeff: r });
      router.back();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Field label="断面名称" value={name} onChangeText={setName} placeholder="如：基本水尺断面" />
        <Field label="左岸岸边系数 α" value={left} onChangeText={setLeft} keyboardType="numeric" />
        <Field label="右岸岸边系数 α" value={right} onChangeText={setRight} keyboardType="numeric" />
        <Text style={{ color: colors.subtext, fontSize: 13, marginBottom: 10 }}>
          陡岸可取 0.8~0.9，斜坡 0.67~0.75，死水边 0.5
        </Text>
        {error ? <Text style={{ color: colors.danger, marginBottom: 8 }}>{error}</Text> : null}
        <Button title="保存" loading={saving} onPress={onSave} />
      </Card>
    </ScrollView>
  );
}

import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { Button, Card, Field } from '../src/components/ui';
import { getStation, saveStation } from '../src/services/dataService';

export default function StationEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [riverName, setRiverName] = useState('');
  const [location, setLocation] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (id) {
      void getStation(id).then((s) => {
        if (s) {
          setName(s.name);
          setCode(s.code);
          setRiverName(s.riverName);
          setLocation(s.location);
        }
      });
    }
  }, [id]);

  const onSave = async () => {
    if (!name.trim() || !code.trim() || !riverName.trim()) {
      setError('站名、站码、河名必填');
      return;
    }
    setSaving(true);
    try {
      await saveStation({ id, name: name.trim(), code: code.trim(), riverName: riverName.trim(), location: location.trim() });
      router.back();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Field label="测站名称" value={name} onChangeText={setName} placeholder="如：青兰溪水文站" />
        <Field label="站码" value={code} onChangeText={setCode} placeholder="如：70103500" keyboardType="numeric" />
        <Field label="河名" value={riverName} onChangeText={setRiverName} placeholder="如：青兰溪" />
        <Field label="位置（可选）" value={location} onChangeText={setLocation} placeholder="村镇/参照物" />
        {error ? <Text style={{ color: '#b3261e', marginBottom: 8 }}>{error}</Text> : null}
        <Button title="保存" loading={saving} onPress={onSave} />
      </Card>
    </ScrollView>
  );
}

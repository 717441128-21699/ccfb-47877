import { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Button, Card, Field, colors } from '../src/components/ui';
import { parseNumber } from '../src/components/useFocusRefresh';
import { getSettings, saveSettings } from '../src/services/appServices';
import { DEFAULT_SETTINGS } from '../src/domain/settings';
import { METHOD_LABEL } from '../src/domain/types';
import type { AppSettings, PointMethod } from '../src/domain/types';

export default function SettingsScreen() {
  const [s, setS] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void getSettings().then((x) => {
      setS(x);
      setLoaded(true);
    });
  }, []);

  const set = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) =>
    setS((prev) => ({ ...prev, [key]: value }));

  const num = (v: number) => String(v);

  const onSave = async () => {
    if (
      !(s.depthThresholdOne < s.depthThresholdTwo) ||
      !(s.depthThresholdTwo < s.depthThresholdThree)
    ) {
      Alert.alert('参数有误', '三个水深阈值需要依次增大');
      return;
    }
    if (s.minDurationSec <= 0 || s.maxPartialDischargePct <= 0 || s.maxRatingDeviationPct <= 0) {
      Alert.alert('参数有误', '历时秒数和百分比都必须为正数');
      return;
    }
    await saveSettings(s);
    Alert.alert('已保存', '规范参数已更新，后续测验按新参数分档和校验。');
  };

  if (!loaded) return null;

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Card>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 8 }}>
          测点布置水深分档（m）
        </Text>
        <Field
          label="水深小于该值 → 一点法（0.6h）"
          value={num(s.depthThresholdOne)}
          onChangeText={(t) => parseNumber(t) !== null && set('depthThresholdOne', parseNumber(t)!)}
          keyboardType="numeric"
          unit="m"
        />
        <Field
          label="水深小于该值 → 二点法（0.2h、0.8h）"
          value={num(s.depthThresholdTwo)}
          onChangeText={(t) => parseNumber(t) !== null && set('depthThresholdTwo', parseNumber(t)!)}
          keyboardType="numeric"
          unit="m"
        />
        <Field
          label="水深小于该值 → 三点法"
          value={num(s.depthThresholdThree)}
          onChangeText={(t) => parseNumber(t) !== null && set('depthThresholdThree', parseNumber(t)!)}
          keyboardType="numeric"
          unit="m"
        />
        <Text style={{ color: colors.subtext, marginBottom: 6 }}>
          更深的水采用：
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
          {(['three', 'five'] as const).map((m: AppSettings['deepMethod']) => (
            <View
              key={m}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 999,
                borderWidth: 1,
                backgroundColor: s.deepMethod === m ? colors.primary : '#fff',
                borderColor: s.deepMethod === m ? colors.primary : colors.border,
              }}
            >
              <Text
                onPress={() => set('deepMethod', m)}
                style={{ color: s.deepMethod === m ? '#fff' : colors.text, fontWeight: '700' }}
              >
                {METHOD_LABEL[m]}
              </Text>
            </View>
          ))}
        </View>
      </Card>

      <Card>
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 8 }}>
          校验规则
        </Text>
        <Field
          label="每个测点最短历时"
          value={num(s.minDurationSec)}
          onChangeText={(t) => parseNumber(t) !== null && set('minDurationSec', parseNumber(t)!)}
          keyboardType="numeric"
          unit="秒"
        />
        <Field
          label="相邻垂线部分流量占全断面比例上限"
          value={num(s.maxPartialDischargePct)}
          onChangeText={(t) => parseNumber(t) !== null && set('maxPartialDischargePct', parseNumber(t)!)}
          keyboardType="numeric"
          unit="%"
        />
        <Field
          label="实测流量与关系线查算值允许偏差"
          value={num(s.maxRatingDeviationPct)}
          onChangeText={(t) => parseNumber(t) !== null && set('maxRatingDeviationPct', parseNumber(t)!)}
          keyboardType="numeric"
          unit="%"
        />
        <Field
          label="默认岸边系数 α"
          value={num(s.defaultBankCoeff)}
          onChangeText={(t) => parseNumber(t) !== null && set('defaultBankCoeff', parseNumber(t)!)}
          keyboardType="numeric"
        />
      </Card>

      <Button title="保存设置" onPress={onSave} />
      <Button
        title="恢复默认值"
        variant="ghost"
        onPress={() => setS(DEFAULT_SETTINGS)}
      />
    </ScrollView>
  );
}

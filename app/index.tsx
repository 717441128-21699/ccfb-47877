import { Link, useRouter } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { Button, Card, colors } from '../src/components/ui';
import { useFocusRefresh } from '../src/components/useFocusRefresh';
import { countOutbox } from '../src/db/repository';
import { listConflicts } from '../src/server/syncEngine';
import { listMeasurements } from '../src/services/dataService';
import { platformOnline } from '../src/server/network';

export default function HomeScreen() {
  const router = useRouter();
  const { data, reload } = useFocusRefresh(async () => {
    const [pending, conflicts, meas] = await Promise.all([
      countOutbox(),
      listConflicts(false),
      listMeasurements(),
    ]);
    const inProgress = meas.filter((m) => m.status === 'in_progress').length;
    return { pending, conflictCount: conflicts.length, inProgress, total: meas.length };
  }, []);

  const online = platformOnline();

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Card>
        <Text style={{ fontSize: 20, fontWeight: '800', color: colors.text, marginBottom: 4 }}>
          青山县水文站 · 流量测验
        </Text>
        <Text style={{ fontSize: 14, color: colors.subtext }}>
          离线可用，数据先存手机，联网后上传站里
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <BadgePill text={online ? '当前有网' : '当前离线'} tone={online ? 'ok' : 'warn'} />
          <BadgePill text={`待上传 ${data?.pending ?? 0} 条`} tone={data && data.pending > 0 ? 'warn' : 'muted'} />
          <BadgePill
            text={`冲突 ${data?.conflictCount ?? 0} 条`}
            tone={data && data.conflictCount > 0 ? 'danger' : 'muted'}
          />
        </View>
      </Card>

      <Card>
        <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 8 }}>
          现场测验
        </Text>
        <Button title="开始 / 继续测流" onPress={() => router.push('/measurements')} />
        {data && data.inProgress > 0 ? (
          <Text style={{ color: colors.warn, marginTop: 6, fontWeight: '600' }}>
            有 {data.inProgress} 个测次正在进行中
          </Text>
        ) : null}
      </Card>

      <Card>
        <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 8 }}>
          基础资料
        </Text>
        <Button title="测站与断面" variant="secondary" onPress={() => router.push('/stations')} />
        <Button title="流速仪检定公式" variant="secondary" onPress={() => router.push('/meters')} />
        <Button title="水位流量关系线" variant="secondary" onPress={() => router.push('/ratings')} />
      </Card>

      <Card>
        <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 8 }}>
          数据与系统
        </Text>
        <Button title="同步与冲突处理" variant="secondary" onPress={() => router.push('/sync')} />
        <Button title="规范参数设置" variant="ghost" onPress={() => router.push('/settings')} />
        <Link href="/measurements" onPress={reload} style={{ display: 'none' }} />
      </Card>

      <Text style={{ textAlign: 'center', color: colors.muted, fontSize: 12, marginTop: 8 }}>
        共 {data?.total ?? 0} 个测次 · 部分面积法 · GB 50179
      </Text>
    </ScrollView>
  );
}

function BadgePill({ text, tone }: { text: string; tone: 'ok' | 'warn' | 'danger' | 'muted' }) {
  const map = {
    ok: { bg: colors.okBg, c: colors.ok },
    warn: { bg: colors.warnBg, c: colors.warn },
    danger: { bg: colors.dangerBg, c: colors.danger },
    muted: { bg: '#eef1f4', c: colors.subtext },
  }[tone];
  return (
    <View style={{ backgroundColor: map.bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text style={{ color: map.c, fontWeight: '700', fontSize: 12 }}>{text}</Text>
    </View>
  );
}

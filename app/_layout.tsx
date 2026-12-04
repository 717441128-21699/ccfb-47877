import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getDb } from '../src/db/database';
import { seedDemoData } from '../src/services/seed';
import { refreshOnlineCache } from '../src/services/appServices';
import { colors } from '../src/components/ui';

export default function RootLayout() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      await getDb();
      await refreshOnlineCache();
      await seedDemoData();
      setReady(true);
    })().catch((e) => {
      console.error('初始化失败', e);
      setReady(true);
    });
  }, []);

  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.primary },
          headerTintColor: '#fff',
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: '水文测流' }} />
        <Stack.Screen name="stations" options={{ title: '测站管理' }} />
        <Stack.Screen name="station-edit" options={{ title: '测站资料' }} />
        <Stack.Screen name="sections" options={{ title: '测验断面' }} />
        <Stack.Screen name="section-edit" options={{ title: '断面资料' }} />
        <Stack.Screen name="meters" options={{ title: '流速仪' }} />
        <Stack.Screen name="meter-edit" options={{ title: '流速仪检定' }} />
        <Stack.Screen name="ratings" options={{ title: '水位流量关系线' }} />
        <Stack.Screen name="measurements" options={{ title: '测次记录' }} />
        <Stack.Screen name="measurement-new" options={{ title: '新建测次' }} />
        <Stack.Screen name="measurement-detail" options={{ title: '测次详情' }} />
        <Stack.Screen name="vertical" options={{ title: '垂线测验' }} />
        <Stack.Screen name="sync" options={{ title: '同步与冲突' }} />
        <Stack.Screen name="settings" options={{ title: '规范参数设置' }} />
      </Stack>
    </SafeAreaProvider>
  );
}

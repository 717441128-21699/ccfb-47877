/**
 * 现场使用的 UI 组件：大按钮、大字号、高对比，适合河边强光下操作。
 */
import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

export const colors = {
  bg: '#f4f6f8',
  card: '#ffffff',
  border: '#d6dde4',
  text: '#1c2733',
  subtext: '#5b6b7b',
  primary: '#0b6e4f',
  primaryText: '#ffffff',
  warn: '#b25f00',
  warnBg: '#fff4e0',
  danger: '#b3261e',
  dangerBg: '#fde8e6',
  ok: '#0b6e4f',
  okBg: '#e3f4ec',
  info: '#1f5fa8',
  infoBg: '#e7f0fb',
  muted: '#8a97a3',
};

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

type ButtonProps = {
  title: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  loading?: boolean;
  small?: boolean;
};

export function Button({ title, onPress, variant = 'primary', disabled, loading, small }: ButtonProps) {
  const base = small ? styles.btnSmall : styles.btn;
  const variantStyle =
    variant === 'primary'
      ? styles.btnPrimary
      : variant === 'secondary'
        ? styles.btnSecondary
        : variant === 'danger'
          ? styles.btnDanger
          : styles.btnGhost;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        base,
        variantStyle,
        (disabled || loading) && styles.btnDisabled,
        pressed && !disabled && styles.btnPressed,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' || variant === 'danger' ? '#fff' : colors.primary} />
      ) : (
        <Text
          style={[
            styles.btnText,
            small && styles.btnTextSmall,
            variant !== 'primary' && variant !== 'danger' && styles.btnTextDark,
          ]}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
  unit,
  editable = true,
}: {
  label: string;
  value: string;
  onChangeText?: (t: string) => void;
  placeholder?: string;
  keyboardType?: TextInputProps['keyboardType'];
  unit?: string;
  editable?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.inputRow}>
        <TextInput
          style={[styles.input, !editable && styles.inputReadOnly]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          keyboardType={keyboardType}
          editable={editable}
          underlineColorAndroid="transparent"
        />
        {unit ? <Text style={styles.unit}>{unit}</Text> : null}
      </View>
    </View>
  );
}

export function Badge({
  text,
  tone = 'info',
}: {
  text: string;
  tone?: 'info' | 'warn' | 'danger' | 'ok' | 'muted';
}) {
  const toneStyle: { container: ViewStyle; color: string } = {
    info: { container: styles.badgeInfo, color: colors.info },
    warn: { container: styles.badgeWarn, color: colors.warn },
    danger: { container: styles.badgeDanger, color: colors.danger },
    ok: { container: styles.badgeOk, color: colors.ok },
    muted: { container: styles.badgeMuted, color: colors.subtext },
  }[tone];
  return (
    <View style={[styles.badge, toneStyle.container]}>
      <Text style={[styles.badgeText, { color: toneStyle.color }]}>{text}</Text>
    </View>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
    </View>
  );
}

export function StatRow({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <View style={styles.statRow}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>
        {value}
        {unit ? <Text style={styles.statUnit}> {unit}</Text> : null}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginBottom: 12,
  },
  btn: {
    minHeight: 52,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    marginVertical: 6,
  },
  btnSmall: {
    minHeight: 38,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  btnPrimary: { backgroundColor: colors.primary },
  btnSecondary: { backgroundColor: '#e7efeb', borderWidth: 1, borderColor: '#b9d3c8' },
  btnDanger: { backgroundColor: colors.danger },
  btnGhost: { backgroundColor: 'transparent' },
  btnDisabled: { opacity: 0.45 },
  btnPressed: { opacity: 0.82 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  btnTextSmall: { fontSize: 14 },
  btnTextDark: { color: colors.text },
  field: { marginBottom: 12 },
  fieldLabel: { fontSize: 14, color: colors.subtext, marginBottom: 5, fontWeight: '600' },
  inputRow: { flexDirection: 'row', alignItems: 'center' },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 17,
    color: colors.text,
    backgroundColor: '#fff',
  },
  inputReadOnly: { backgroundColor: '#eef1f4', color: colors.subtext },
  unit: { marginLeft: 8, fontSize: 15, color: colors.subtext, fontWeight: '600' },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    alignSelf: 'flex-start',
    borderWidth: 1,
  },
  badgeInfo: { backgroundColor: colors.infoBg, borderColor: '#bcd5f2' },
  badgeWarn: { backgroundColor: colors.warnBg, borderColor: '#f0d2a3' },
  badgeDanger: { backgroundColor: colors.dangerBg, borderColor: '#f3c4c0' },
  badgeOk: { backgroundColor: colors.okBg, borderColor: '#b7dfcd' },
  badgeMuted: { backgroundColor: '#eef1f4', borderColor: colors.border },
  badgeText: { fontSize: 12, fontWeight: '700' },
  empty: { padding: 32, alignItems: 'center' },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: 6 },
  emptyHint: { fontSize: 14, color: colors.subtext, textAlign: 'center' },
  statRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  statLabel: { fontSize: 15, color: colors.subtext },
  statValue: { fontSize: 18, fontWeight: '800', color: colors.text },
  statUnit: { fontSize: 13, fontWeight: '600', color: colors.subtext },
});

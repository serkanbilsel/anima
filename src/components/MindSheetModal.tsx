import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BondRole, CemaaBrainState, getLifeStage } from '../types/cemaa';
import { ROLE_TITLES, shortLangFromBcp47 } from '../brain/languageEngine';
import { openAndroidFullAccessSettings } from '../services/autonomousWakeService';

interface MindSheetModalProps {
  visible: boolean;
  state: CemaaBrainState;
  brainStatus: string;
  onClose: () => void;
  onChangeRole: (role: BondRole) => void;
  onAddTeachRule: (instruction: string) => void;
  onDeleteMemory: (id: string) => void;
  onToggleWake: (enabled: boolean) => void;
  onChangeWakeInterval: (minutes: number) => void;
  onTriggerAutonomousNow: () => void;
  onRetryBrain: () => void;
  onResetRebirth: () => void;
}

const ROLES: BondRole[] = ['sibling', 'partner', 'mother', 'soulmate'];
const INTERVALS = [15, 30, 60, 180];

const BLUE = '#0a84ff';
const SURFACE = '#1c1c1e';

export const MindSheetModal: React.FC<MindSheetModalProps> = ({
  visible,
  state,
  brainStatus,
  onClose,
  onChangeRole,
  onAddTeachRule,
  onDeleteMemory,
  onToggleWake,
  onChangeWakeInterval,
  onTriggerAutonomousNow,
  onRetryBrain,
  onResetRebirth,
}) => {
  const [ruleInput, setRuleInput] = useState('');
  const lang = shortLangFromBcp47(state.detectedLanguage);
  const stage = getLifeStage(state.xp);

  const submitRule = () => {
    const clean = ruleInput.trim();
    if (!clean) return;
    onAddTeachRule(clean);
    setRuleInput('');
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{state.name}</Text>
              <Text style={styles.subtitle}>
                {(stage.labels[lang] || stage.labels.tr).split('•')[0].trim()} · {state.xp} XP ·{' '}
                {state.memories.length} anı
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.doneBtn}>
              <Text style={styles.doneText}>Bitti</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <Text style={styles.label}>BAĞ</Text>
            <View style={styles.chips}>
              {ROLES.map((r) => {
                const active = state.bondRole === r;
                return (
                  <Pressable
                    key={r}
                    onPress={() => onChangeRole(r)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {ROLE_TITLES[r][lang] || ROLE_TITLES[r].tr}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>YAPAY ZEKÂ</Text>
            <View style={styles.card}>
              <Text style={styles.rowTitle}>Cihazdaki beyin</Text>
              <Text style={styles.rowDesc}>{brainStatus}</Text>
              {!state.modelConfig.isLoaded && (
                <Pressable onPress={onRetryBrain} style={styles.linkBtn}>
                  <Text style={styles.linkText}>Yeniden dene</Text>
                </Pressable>
              )}
            </View>

            <Text style={styles.label}>ONU EĞİT</Text>
            <View style={styles.inputRow}>
              <TextInput
                value={ruleInput}
                onChangeText={setRuleInput}
                placeholder="Örn: Bana kısa ve esprili cevap ver"
                placeholderTextColor="#8e8e93"
                style={styles.input}
                onSubmitEditing={submitRule}
                returnKeyType="done"
              />
              <Pressable onPress={submitRule} style={styles.addBtn}>
                <Text style={styles.addBtnText}>Öğret</Text>
              </Pressable>
            </View>
            {state.teachRules.slice(-5).map((r) => (
              <Text key={r.id} style={styles.rule}>
                • {r.instruction}
              </Text>
            ))}

            <Text style={styles.label}>KENDİ KENDİNE DÜŞÜNME</Text>
            <View style={styles.card}>
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>Kapalıyken de uyansın</Text>
                  <Text style={styles.rowDesc}>Seni merak edip bildirim ve soru gönderir.</Text>
                </View>
                <Switch
                  value={state.wakeConfig.enabled}
                  onValueChange={onToggleWake}
                  trackColor={{ false: '#39393d', true: BLUE }}
                />
              </View>
              <View style={styles.chips}>
                {INTERVALS.map((m) => {
                  const on = state.wakeConfig.intervalMinutes === m;
                  return (
                    <Pressable
                      key={m}
                      onPress={() => onChangeWakeInterval(m)}
                      style={[styles.chip, on && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, on && styles.chipTextActive]}>
                        {m < 60 ? `${m} dk` : `${m / 60} sa`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.linksRow}>
                <Pressable onPress={onTriggerAutonomousNow} style={styles.linkBtn}>
                  <Text style={styles.linkText}>Şimdi düşünsün</Text>
                </Pressable>
                <Pressable onPress={openAndroidFullAccessSettings} style={styles.linkBtn}>
                  <Text style={styles.linkText}>Tam ekran izni</Text>
                </Pressable>
              </View>
            </View>

            <Text style={styles.label}>HATIRALAR</Text>
            {state.memories.length === 0 ? (
              <Text style={styles.rowDesc}>Henüz anı yok. Konuştukça burada birikir.</Text>
            ) : (
              state.memories
                .slice()
                .reverse()
                .slice(0, 12)
                .map((m) => (
                  <View key={m.id} style={styles.memory}>
                    <Text style={styles.memoryText} numberOfLines={2}>
                      {m.content}
                    </Text>
                    <Pressable onPress={() => onDeleteMemory(m.id)} hitSlop={10}>
                      <Text style={styles.del}>Sil</Text>
                    </Pressable>
                  </View>
                ))
            )}

            <Text style={styles.credit}>
              Yüz modeli: &quot;Infinite&quot; 3D Head Scan, Lee Perry-Smith (triplegangers.com), CC BY 3.0.
            </Text>
            <Pressable onPress={onResetRebirth} style={styles.reset}>
              <Text style={styles.resetText}>Baştan başla</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#0b0b0d',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: '90%',
    paddingTop: 8,
  },
  handle: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: '#3a3a3c' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14 },
  title: { color: '#fff', fontSize: 24, fontWeight: '700' },
  subtitle: { color: '#a1a1a6', fontSize: 13, marginTop: 2 },
  doneBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: SURFACE },
  doneText: { color: BLUE, fontSize: 16, fontWeight: '600' },
  content: { paddingHorizontal: 20, paddingBottom: 40, gap: 10 },
  label: { color: '#8e8e93', fontSize: 12, fontWeight: '600', letterSpacing: 0.8, marginTop: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18, backgroundColor: SURFACE },
  chipActive: { backgroundColor: BLUE },
  chipText: { color: '#d1d1d6', fontSize: 14, fontWeight: '600' },
  chipTextActive: { color: '#fff' },
  card: { backgroundColor: SURFACE, borderRadius: 18, padding: 16, gap: 10 },
  rowTitle: { color: '#fff', fontSize: 16, fontWeight: '600' },
  rowDesc: { color: '#a1a1a6', fontSize: 14, lineHeight: 20 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  linksRow: { flexDirection: 'row', gap: 18 },
  linkBtn: { paddingVertical: 4 },
  linkText: { color: BLUE, fontSize: 15, fontWeight: '600' },
  inputRow: { flexDirection: 'row', gap: 8 },
  input: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    backgroundColor: SURFACE,
    color: '#fff',
    fontSize: 15,
    paddingHorizontal: 14,
  },
  addBtn: { paddingHorizontal: 18, borderRadius: 14, backgroundColor: BLUE, justifyContent: 'center' },
  addBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  rule: { color: '#d1d1d6', fontSize: 14 },
  memory: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: SURFACE,
    borderRadius: 14,
    padding: 12,
  },
  memoryText: { flex: 1, color: '#e5e5ea', fontSize: 14, lineHeight: 19 },
  del: { color: '#ff453a', fontSize: 14, fontWeight: '600' },
  credit: { color: '#636366', fontSize: 11, marginTop: 18 },
  reset: { alignSelf: 'flex-start', paddingVertical: 8 },
  resetText: { color: '#ff453a', fontSize: 15, fontWeight: '600' },
});

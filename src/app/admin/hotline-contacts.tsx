import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AdminLogin, AdminShell, adminFetch, useAdminSession } from '@/components/admin-shell';

export default function HotlineContacts() {
  const session = useAdminSession();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  if (!session.token) return <AdminLogin onLogin={session.setToken} />;
  const save = async () => {
    if (saving || !session.token) return;
    setSaving(true);
    setMessage('');
    try {
      const response = await adminFetch(session.token, '/api/admin/hotline-contacts', {
        method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: text,
      });
      const result = await response.json() as { error?: string; imported?: number; skipped?: number; conflicts?: number };
      if (!response.ok) throw new Error(result.error || 'Unable to import contacts');
      setMessage(`Saved ${result.imported} greetings. Skipped ${result.skipped} entries and ${result.conflicts} conflicting numbers.`);
      setText('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to import contacts');
    } finally { setSaving(false); }
  };
  return <AdminShell token={session.token} title="Hotline greetings">
    <View style={styles.panel}>
      <Text style={styles.heading}>Import Google Contacts</Text>
      <Text style={styles.copy}>Paste your Google CSV or copied contact table, including the header row. Importing replaces the previous greeting list.</Text>
      <Text style={styles.copy}>Duplicate entries are merged. Conflicting names, invalid numbers, and entries without a usable first name keep the regular welcome.</Text>
      <TextInput accessibilityLabel="Google contact table" multiline value={text} onChangeText={setText} editable={!saving} style={styles.input} />
      <Pressable accessibilityRole="button" disabled={saving || !text.trim()} onPress={() => void save()} style={styles.button}>
        <Text style={styles.buttonText}>{saving ? 'Importing…' : 'Save caller greetings'}</Text>
      </Pressable>
      {message ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{message}</Text> : null}
    </View>
  </AdminShell>;
}
const styles = StyleSheet.create({
  panel: { padding: 20, gap: 16, borderRadius: 16, backgroundColor: '#ffffff' },
  heading: { color: '#ffffff', fontSize: 22, fontWeight: '700' },
  copy: { color: '#50686d', fontSize: 15, lineHeight: 23 },
  input: { color: '#ffffff', backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderWidth: 1, borderRadius: 10, padding: 12, minHeight: 240, textAlignVertical: 'top' },
  button: { backgroundColor: '#086963', padding: 14, borderRadius: 10 },
  buttonText: { color: '#ffffff', fontWeight: '700', textAlign: 'center' },
});

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  listOfflineMutations,
  removeOfflineMutation,
  retryOfflineMutation,
  type OfflineMutation,
} from '../offline-queue';
import { sessionUserId, syncOfflineChanges } from '../session';
import type { OfflineRole } from '../offline-queue-policy';

const titleFor = (item: OfflineMutation) => {
  if (item.path === '/customers/me') return 'Customer profile update';
  if (item.path === '/agents/me') return 'Agent profile update';
  if (item.path === '/providers/me') return 'Provider profile update';
  if (item.path.includes('/provider-offerings/')) return 'Service listing update';
  if (item.path.includes('/working-hours/')) return 'Working hours update';
  if (item.path.includes('/coverage/')) return 'Service coverage update';
  return 'Profile or service update';
};

export function OfflineQueuePanel({ role }: { role: OfflineRole }) {
  const [items, setItems] = useState<OfflineMutation[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    const userId = await sessionUserId();
    if (!userId) {
      setItems([]);
      return;
    }
    setItems(await listOfflineMutations(userId, role));
  }, [role]);

  const sync = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await syncOfflineChanges(role);
      await refresh();
      setMessage(
        result.sent
          ? result.sent + ' offline change' + (result.sent === 1 ? '' : 's') + ' synchronized.'
          : result.retried
            ? 'Connection is unavailable. Your changes remain encrypted and queued.'
            : result.conflicts || result.blocked
              ? 'Some changes need your review before they can be synchronized.'
              : 'No changes were ready to synchronize.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to synchronize offline changes.');
      await refresh();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [refresh, role]);

  useEffect(() => {
    void refresh().then(() => sync()).catch(() => setMessage('Secure offline storage is unavailable on this device.'));
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync();
    });
    return () => subscription.remove();
  }, [refresh, sync]);

  async function retry(id: string) {
    const userId = await sessionUserId();
    if (!userId) return;
    await retryOfflineMutation(id, userId, role);
    await refresh();
    setMessage('Change marked for retry. Review the current server state if the earlier result was uncertain.');
  }

  async function discard(id: string) {
    const userId = await sessionUserId();
    if (!userId) return;
    await removeOfflineMutation(id, userId, role);
    await refresh();
    setMessage('Saved offline change discarded.');
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.grow}>
          <Text style={styles.title}>Offline changes</Text>
          <Text style={styles.caption}>Encrypted on this device · {items.length} pending</Text>
        </View>
        <Pressable disabled={busy || items.length === 0} style={[styles.sync, (busy || items.length === 0) && styles.disabled]} onPress={() => void sync()}>
          <Text style={styles.syncText}>{busy ? 'Syncing…' : 'Sync now'}</Text>
        </Pressable>
      </View>
      {items.length === 0
        ? <Text style={styles.caption}>No pending profile or service updates.</Text>
        : items.map((item) => (
          <View key={item.id} style={styles.item}>
            <View style={styles.grow}>
              <Text style={styles.itemTitle}>{titleFor(item)}</Text>
              <Text style={styles.status}>{item.status} · {item.attempts} attempt{item.attempts === 1 ? '' : 's'}</Text>
              {!!item.lastError && <Text style={styles.error}>{item.lastError}</Text>}
            </View>
            {item.status !== 'SYNCING' && (
              <View style={styles.actions}>
                {item.status === 'CONFLICT' || item.status === 'BLOCKED' || item.status === 'ATTENTION' || item.status === 'RETRY'
                  ? <Pressable onPress={() => void retry(item.id)}><Text style={styles.action}>Retry</Text></Pressable>
                  : null}
                <Pressable onPress={() => void discard(item.id)}><Text style={styles.discard}>Discard</Text></Pressable>
              </View>
            )}
          </View>
        ))}
      {!!message && <Text accessibilityRole="alert" style={styles.message}>{message}</Text>}
      <Text style={styles.footnote}>Only repeatable profile and service settings are queued. Bookings, cancellations, documents and payments are never auto-replayed.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderColor: '#DCE9E0', borderWidth: 1, borderRadius: 14, padding: 14, marginVertical: 12, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  grow: { flex: 1 },
  title: { color: '#174631', fontSize: 16, fontWeight: '900' },
  caption: { color: '#66786D', fontSize: 12, marginTop: 3 },
  sync: { backgroundColor: '#087A4B', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
  syncText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  disabled: { opacity: 0.45 },
  item: { borderTopWidth: 1, borderTopColor: '#E7EFE9', paddingTop: 9, flexDirection: 'row', gap: 10, alignItems: 'center' },
  itemTitle: { color: '#193D2B', fontWeight: '700', fontSize: 13 },
  status: { color: '#65786B', fontSize: 11, marginTop: 3 },
  error: { color: '#9C3A29', fontSize: 11, marginTop: 3 },
  actions: { gap: 8, alignItems: 'flex-end' },
  action: { color: '#087A4B', fontSize: 12, fontWeight: '800' },
  discard: { color: '#A33B2D', fontSize: 12, fontWeight: '700' },
  message: { color: '#275E77', fontSize: 12, lineHeight: 18 },
  footnote: { color: '#7B877F', fontSize: 10, lineHeight: 15 },
});

function createHotlineMonitor({ read, write, now = Date.now }) {
  const events = new Map(); let loaded = false, dirty = false, lastSaved = 0, pending;
  function note(kind, id) {
    if (!id) return;
    const key = `${kind}:${String(id).slice(0, 160)}`;
    const value = events.get(key) || { kind, id: String(id).slice(0, 160), count: 0 };
    events.delete(key); events.set(key, { ...value, count: value.count + 1, lastAt: now() });
    while (events.size > 200) events.delete(events.keys().next().value);
    dirty = true;
  }
  async function load() {
    if (loaded) return;
    const bytes = await read('hotline-failure-monitor.json');
    for (const value of bytes ? JSON.parse(bytes.toString('utf8')).events || [] : []) {
      const key = `${value.kind}:${value.id}`;
      const current = events.get(key);
      events.set(key, current ? { ...current, count: current.count + value.count, lastAt: Math.max(current.lastAt, value.lastAt) } : value);
    }
    while (events.size > 200) events.delete(events.keys().next().value);
    loaded = true;
  }
  async function flush() {
    if (pending) return pending;
    if (!dirty || now() - lastSaved < 300_000) return;
    pending = (async () => {
      await load(); dirty = false;
      try { await write('hotline-failure-monitor.json', JSON.stringify({ events: [...events.values()] }), 'Save Shivti hotline failure diagnostics'); lastSaved = now(); }
      catch (error) { dirty = true; throw error; }
    })().finally(() => { pending = null; });
    return pending;
  }
  return { note, load, flush, summary: () => [...events.values()].sort((a, b) => b.count - a.count).slice(0, 20) };
}
module.exports = { createHotlineMonitor };

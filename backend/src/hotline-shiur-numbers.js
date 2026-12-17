function createShiurNumbers({ read, write }) {
  let entries = {}, loaded = false, pending = Promise.resolve();
  function assign(recordings) {
    const operation = pending.catch(() => {}).then(async () => {
      if (loaded && recordings.every((recording) => Object.hasOwn(entries, recording.id))) return recordings.map((recording) => ({ ...recording, shiurNumber: entries[recording.id] }));
      for (let attempt = 0; attempt < 3; attempt++) {
        const bytes = await read('hotline-shiur-numbers.json', { strict: true, fresh: true });
        const saved = bytes ? JSON.parse(bytes.toString('utf8')) : { entries: {}, next: 1000 };
        const values = Object.values(saved.entries || {});
        if (values.some((value) => !/^\d{4,9}$/.test(String(value))) || new Set(values).size !== values.length) throw new Error('Invalid shiur number registry');
        const updated = { ...saved.entries };
        let next = values.reduce((maximum, value) => Math.max(maximum, Number(value) + 1), Math.max(Number(saved.next) || 1000, 1000));
        let changed = false;
        for (const recording of recordings) if (!Object.hasOwn(updated, recording.id)) { updated[recording.id] = String(next++); changed = true; }
        try {
          if (changed) await write('hotline-shiur-numbers.json', JSON.stringify({ entries: updated, next }), 'Assign permanent Shivti shiur numbers', { expectedBytes: bytes || null });
          entries = updated; loaded = true;
          return recordings.map((recording) => ({ ...recording, shiurNumber: entries[recording.id] }));
        } catch (error) {
          if (Number(error.status || error.code) !== 409 || attempt === 2) throw error;
        }
      }
    });
    pending = operation;
    return operation;
  }
  return { assign, numberFor: (id) => Object.hasOwn(entries, id) ? entries[id] : null };
}
module.exports = { createShiurNumbers };

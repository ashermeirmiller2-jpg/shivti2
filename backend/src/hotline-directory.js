const keypad = '22233344455566677778889999';
function speakerCode(name) {
  const parts = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(?:rabbi|reb|rav|rebbe|harav|hagaon)\b/gi, '').match(/[a-z]+/gi) || [];
  const letters = ((parts[0] || 'x')[0] + (parts.at(-1) || 'xxx').padEnd(3, 'x').slice(0, 3)).toLowerCase();
  return [...letters].map(letter => keypad[letter.charCodeAt(0) - 97]).join('');
}
function suffix(index) {
  if (index < 10) return String(index);
  const digits = String(index);
  return '0' + digits.length + digits;
}
function createHotlineDirectory({ read, write }) {
  let registry = { nodes: {}, next: {} }, loaded = false, pending = Promise.resolve();
  let codesById = new Map();
  async function update(recordings) {
      const bytes = await read('hotline-directory.json', { strict: true, fresh: true });
      const saved = bytes ? JSON.parse(bytes.toString('utf8')) : { nodes: {}, next: {} };
      const draft = saved.version === 2
        ? { version: 2, nodes: { ...saved.nodes }, next: { ...saved.next }, aliases: saved.aliases || {} }
        : { version: 2, nodes: {}, next: {}, aliases: Object.fromEntries(Object.values(saved.nodes).map(node => [node.code, node])) };
      const used = new Set(Object.values(draft.nodes).map(node => node.code));
      if (used.size !== Object.keys(draft.nodes).length) throw Error('Duplicate hotline codes');
      function child(key, parent, data) {
        if (draft.nodes[key]) return draft.nodes[key];
        const index = (draft.next[parent.code] || 0) + 1;
        draft.next[parent.code] = index;
        const code = parent.code + suffix(index);
        if (used.has(code)) throw Error('Hotline directory collision');
        used.add(code);
        return draft.nodes[key] = { ...data, code };
      }
      const ordered = [...recordings].sort((a, b) => {
        const date = item => Date.parse(item.recordedAt || item.recordingDate || item.createdTime || '') || 0;
        return date(a) - date(b) || String(a.id).localeCompare(String(b.id));
      });
      const speakers = new Map();
      for (const recording of ordered) {
        const id = recording.rabbiId || recording.rabbiName || 'unknown';
        if (!speakers.has(id)) speakers.set(id, { id, name: recording.rabbiName || 'Shivti' });
      }
      for (const speaker of [...speakers.values()].sort((a,b) => a.id.localeCompare(b.id))) {
        const key = 'rabbi:' + speaker.id;
        if (draft.nodes[key]) continue;
        let code = speakerCode(speaker.name);
        while (used.has(code)) code = String(2000 + (Number(code) - 1999) % 8000);
        used.add(code);
        draft.nodes[key] = { kind: 'rabbi', id: speaker.id, name: speaker.name, code };
      }
      // Register folders before direct shiurim. Siblings share one sequence.
      for (const recording of ordered) {
        let parent = draft.nodes['rabbi:' + (recording.rabbiId || recording.rabbiName || 'unknown')];
        for (const folder of (recording.folderPath || []).slice(1)) {
          parent = child('folder:' + parent.code + ':' + folder.id, parent,
            { kind: 'folder', id: folder.id, rabbiId: recording.rabbiId, name: folder.name });
        }
      }
      for (const recording of ordered) {
        let parent = draft.nodes['rabbi:' + (recording.rabbiId || recording.rabbiName || 'unknown')];
        for (const folder of (recording.folderPath || []).slice(1)) parent = draft.nodes['folder:' + parent.code + ':' + folder.id];
        // Recording IDs stay stable if a file is moved or an older shiur is imported later.
        child('recording:' + recording.id, parent, { kind: 'recording', id: recording.id });
      }
      if (JSON.stringify(draft) !== JSON.stringify(saved)) {
        await write('hotline-directory.json', JSON.stringify(draft), 'Assign permanent hierarchical hotline codes', { expectedBytes: bytes || null });
      }
      registry = draft;
      codesById = new Map(Object.values(draft.nodes).map(node => [node.id, node.code]));
      loaded = true;
      return recordings.map(decorate);
  }
  function assign(recordings) {
    const operation = pending.catch(() => {}).then(async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try { return await update(recordings); }
        catch (error) {
          if (Number(error.status || error.code) !== 409 || attempt === 2) throw error;
        }
      }
    });
    pending = operation;
    return operation;
  }
  function decorate(recording) {
    return { ...recording, hotlineId: registry.nodes['recording:' + recording.id]?.code || null };
  }
  function rabbiCode(rabbi) {
    return registry.nodes['rabbi:' + rabbi.id]?.code || (loaded ? null : speakerCode(rabbi.name));
  }
  function resolve(code) {
    return Object.values(registry.nodes).find(node => node.code === code) || registry.aliases?.[code] || null;
  }
  return { assign, decorate, rabbiCode, resolve, codeFor: id => codesById.get(id) || null };
}
module.exports = { createHotlineDirectory, speakerCode };

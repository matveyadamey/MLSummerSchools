// A snapshot is for display, never for uploading. Only explicit changes leave this browser.
export function favoriteStore(storage) {
  const guestKey = 'ml.guest';
  const accountKey = 'ml.account';
  const saved = new Set();
  let account = '', signedIn = false;
  const key = () => `ml.favorites.${account}`;
  const state = () => JSON.parse(storage.getItem(key()) || '{"ids":[],"pending":[]}');
  const guests = () => JSON.parse(storage.getItem(guestKey) || '[]');

  function load() {
    saved.clear();
    if (!account) {
      const ids = signedIn ? JSON.parse(storage.getItem('ml.saved') || '[]') : guests();
      for (const id of ids) saved.add(id);
      return;
    }
    const { ids, pending } = state();
    for (const id of ids) saved.add(id);
    for (const change of pending) {
      for (const id of change.ids) {
        if (change.add) saved.add(id); else saved.delete(id);
      }
    }
  }

  function connect(active, owner = '') {
    signedIn = active;
    account = active ? owner : '';
    if (account) storage.setItem(accountKey, account);
    else storage.removeItem(accountKey);
    load();
  }

  function queue(ids, add, imported = false) {
    if (!account) {
      if (signedIn) throw new Error('Сначала дождитесь подключения к аккаунту.');
      const guest = new Set(guests());
      for (const id of ids) {
        if (add) guest.add(id); else guest.delete(id);
      }
      storage.setItem(guestKey, JSON.stringify([...guest]));
    } else {
      const data = state();
      data.pending.push({ operation: crypto.randomUUID(), ids, add, imported });
      storage.setItem(key(), JSON.stringify(data));
    }
    load();
  }

  function accept(result, change) {
    if (!result.account || (account && account !== result.account)) throw new Error('Аккаунт изменился.');
    if (!account) connect(true, result.account);
    const data = state();
    if (change) {
      if (data.pending[0]?.operation !== change.operation) return false;
      data.pending.shift();
      if (change.imported) {
        const imported = new Set(change.ids.filter(id => result.ids.includes(id)));
        storage.setItem(guestKey, JSON.stringify(guests().filter(id => !imported.has(id))));
      }
    }
    const unchanged = !change && data.ids.length === result.ids.length && data.ids.every((id, i) => result.ids[i] === id);
    storage.removeItem('ml.saved');
    if (!unchanged) {
      data.ids = result.ids;
      storage.setItem(key(), JSON.stringify(data));
    }
    load();
  }

  // Old clients used a single key. An authenticated snapshot must never become guest data.
  const active = !!storage.getItem('ml.session');
  if (!active && storage.getItem('ml.saved') !== null && !storage.getItem(guestKey)) {
    storage.setItem(guestKey, storage.getItem('ml.saved'));
    storage.removeItem('ml.saved');
  }
  connect(active, storage.getItem(accountKey) || '');
  return {
    saved, connect, load, queue, accept, guests,
    get account() { return account; },
    get next() { return account ? state().pending[0] : undefined; },
    owns: name => name === (account ? key() : guestKey),
  };
}

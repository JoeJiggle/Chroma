const DATABASE = 'chroma-palettes';
const STORE = 'palettes';
const VARIANTS = 'recolor-variants';
let databasePromise;

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: 'id' });
        if (!database.objectStoreNames.contains(VARIANTS)) database.createObjectStore(VARIANTS, { keyPath: 'id' });
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          databasePromise = undefined;
        };
        resolve(database);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Datenspeicher ist blockiert.'));
    }).catch(error => {
      databasePromise = undefined;
      throw error;
    });
  }
  return databasePromise;
}

async function transaction(mode, action, storeName = STORE) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(storeName, mode);
    const request = action(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error || request.error || new Error('Speichern fehlgeschlagen.'));
  });
}

export function listPalettes() {
  return transaction('readonly', store => store.getAll()).then(values => values.sort((a, b) => b.created - a.created));
}

export function putPalette(palette) {
  return transaction('readwrite', store => store.put(palette));
}

export function deletePalette(id) {
  return transaction('readwrite', store => store.delete(id));
}

export function listVariants() {
  return transaction('readonly', store => store.getAll(), VARIANTS).then(values => values.sort((a, b) => b.created - a.created));
}

export function putVariant(variant) {
  return transaction('readwrite', store => store.put(variant), VARIANTS);
}

export function deleteVariant(id) {
  return transaction('readwrite', store => store.delete(id), VARIANTS);
}

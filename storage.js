const DATABASE = 'chroma-palettes';
const STORE = 'palettes';
let databasePromise;

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'id' });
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

async function transaction(mode, action) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE, mode);
    const request = action(tx.objectStore(STORE));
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

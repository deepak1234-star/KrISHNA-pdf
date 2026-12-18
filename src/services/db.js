const DB_NAME = 'QuizForgePDF_DB';
const DB_VERSION = 1;

const STORES = {
  PDFS: 'pdfs',
  QUIZZES: 'quizzes',
  ATTEMPTS: 'attempts',
};

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser environment.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORES.PDFS)) {
        const pdfStore = db.createObjectStore(STORES.PDFS, { keyPath: 'id' });
        pdfStore.createIndex('uploadedAt', 'uploadedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.QUIZZES)) {
        const quizStore = db.createObjectStore(STORES.QUIZZES, { keyPath: 'id' });
        quizStore.createIndex('pdfId', 'pdfId', { unique: false });
        quizStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.ATTEMPTS)) {
        const attemptStore = db.createObjectStore(STORES.ATTEMPTS, { keyPath: 'id' });
        attemptStore.createIndex('quizId', 'quizId', { unique: false });
        attemptStore.createIndex('completedAt', 'completedAt', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));
  });
}

async function withStore(storeName, mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);

    let result;
    try {
      const req = operation(store);
      if (req && typeof req === 'object' && 'onsuccess' in req) {
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => reject(req.error);
      } else {
        result = req;
      }
    } catch (err) {
      reject(err);
      return;
    }

    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error(`IndexedDB transaction failed on ${storeName}.`));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error || new Error(`IndexedDB transaction aborted on ${storeName}.`));
    };
  });
}

export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

// PDFs
export async function savePdf(pdfRecord) {
  const record = {
    ...pdfRecord,
    id: pdfRecord.id || generateId('pdf'),
    uploadedAt: pdfRecord.uploadedAt || new Date().toISOString(),
  };
  await withStore(STORES.PDFS, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getAllPdfs() {
  const list = await withStore(STORES.PDFS, 'readonly', (store) => store.getAll());
  return (list || []).sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
}

export async function getPdf(id) {
  return withStore(STORES.PDFS, 'readonly', (store) => store.get(id));
}

export async function deletePdf(id) {
  await withStore(STORES.PDFS, 'readwrite', (store) => store.delete(id));
}

// Quizzes
export async function saveQuiz(quizRecord) {
  const now = new Date().toISOString();
  const record = {
    ...quizRecord,
    id: quizRecord.id || generateId('quiz'),
    createdAt: quizRecord.createdAt || now,
    updatedAt: now,
  };
  await withStore(STORES.QUIZZES, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getAllQuizzes() {
  const list = await withStore(STORES.QUIZZES, 'readonly', (store) => store.getAll());
  return (list || []).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export async function getQuiz(id) {
  return withStore(STORES.QUIZZES, 'readonly', (store) => store.get(id));
}

export async function deleteQuiz(id) {
  await withStore(STORES.QUIZZES, 'readwrite', (store) => store.delete(id));
}

// Attempts
export async function saveAttempt(attemptRecord) {
  const record = {
    ...attemptRecord,
    id: attemptRecord.id || generateId('att'),
    completedAt: attemptRecord.completedAt || new Date().toISOString(),
  };
  await withStore(STORES.ATTEMPTS, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getAllAttempts() {
  const list = await withStore(STORES.ATTEMPTS, 'readonly', (store) => store.getAll());
  return (list || []).sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
}

export async function deleteAttempt(id) {
  await withStore(STORES.ATTEMPTS, 'readwrite', (store) => store.delete(id));
}

// Export / Import JSON Backup
export async function exportBackupData() {
  const [pdfs, quizzes, attempts] = await Promise.all([
    getAllPdfs(),
    getAllQuizzes(),
    getAllAttempts(),
  ]);

  return {
    app: 'QuizForgePDF',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    data: {
      pdfs,
      quizzes,
      attempts,
    },
  };
}

export function validateBackupPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid backup file: expected a JSON object.');
  }
  if (payload.app !== 'QuizForgePDF' || !payload.data || typeof payload.data !== 'object') {
    throw new Error('Unrecognized backup format. Please select a valid QuizForge PDF backup JSON file.');
  }
  const { pdfs = [], quizzes = [], attempts = [] } = payload.data;
  if (!Array.isArray(pdfs) || !Array.isArray(quizzes) || !Array.isArray(attempts)) {
    throw new Error('Corrupted backup data: pdfs, quizzes, and attempts must be arrays.');
  }

  for (const p of pdfs) {
    if (!p?.id || !p?.name || !Array.isArray(p?.pages)) {
      throw new Error('Invalid PDF entry found in backup file.');
    }
  }
  for (const q of quizzes) {
    if (!q?.id || !q?.title || !Array.isArray(q?.questions)) {
      throw new Error('Invalid quiz entry found in backup file.');
    }
  }
  for (const a of attempts) {
    if (!a?.id || !a?.quizId || typeof a?.total !== 'number') {
      throw new Error('Invalid attempt entry found in backup file.');
    }
  }

  return { pdfs, quizzes, attempts };
}

export async function importBackupData(payload, mode = 'merge') {
  const { pdfs, quizzes, attempts } = validateBackupPayload(payload);

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORES.PDFS, STORES.QUIZZES, STORES.ATTEMPTS], 'readwrite');
    const pdfStore = tx.objectStore(STORES.PDFS);
    const quizStore = tx.objectStore(STORES.QUIZZES);
    const attemptStore = tx.objectStore(STORES.ATTEMPTS);

    if (mode === 'replace') {
      pdfStore.clear();
      quizStore.clear();
      attemptStore.clear();
    }

    for (const p of pdfs) pdfStore.put(p);
    for (const q of quizzes) quizStore.put(q);
    for (const a of attempts) attemptStore.put(a);

    tx.oncomplete = () => {
      db.close();
      resolve({
        pdfsImported: pdfs.length,
        quizzesImported: quizzes.length,
        attemptsImported: attempts.length,
      });
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to import backup data into IndexedDB.'));
    };
  });
}

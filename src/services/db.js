const DB_NAME = 'QuizForgePDF_DB';
const DB_VERSION = 3;
export const CURRENT_BACKUP_SCHEMA_VERSION = 2;
export const SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2];

const STORES = {
  PDFS: 'pdfs',
  QUIZZES: 'quizzes',
  ATTEMPTS: 'attempts',
  METADATA: 'metadata',
  GENERATION_SESSIONS: 'generation_sessions',
  KNOWLEDGE_INDEX: 'knowledge_index',
};

function normalizeDbError(err, fallbackMessage) {
  const name = err?.name || '';
  const msg = err?.message || '';
  if (name === 'QuotaExceededError' || /quota/i.test(msg)) {
    return new Error(
      'Browser local storage quota exceeded. Export a JSON backup and delete older PDFs or attempts to free space.'
    );
  }
  if (name === 'SecurityError' || /indexeddb|access is denied|private/i.test(msg)) {
    return new Error(
      'IndexedDB local storage is unavailable in this browser context (for example, strict private browsing).'
    );
  }
  if (name === 'VersionError') {
    return new Error(
      'Local database version mismatch. Please close other open tabs of QuizForge PDF and reload.'
    );
  }
  return new Error(msg || fallbackMessage);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB local storage is not supported in this browser environment.'));
      return;
    }

    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(normalizeDbError(err, 'Failed to access IndexedDB.'));
      return;
    }

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      const tx = event.target.transaction;

      if (!db.objectStoreNames.contains(STORES.PDFS)) {
        const pdfStore = db.createObjectStore(STORES.PDFS, { keyPath: 'id' });
        pdfStore.createIndex('uploadedAt', 'uploadedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.QUIZZES)) {
        const quizStore = db.createObjectStore(STORES.QUIZZES, { keyPath: 'id' });
        quizStore.createIndex('pdfId', 'pdfId', { unique: false });
        quizStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      let attemptStore;
      if (!db.objectStoreNames.contains(STORES.ATTEMPTS)) {
        attemptStore = db.createObjectStore(STORES.ATTEMPTS, { keyPath: 'id' });
        attemptStore.createIndex('quizId', 'quizId', { unique: false });
        attemptStore.createIndex('completedAt', 'completedAt', { unique: false });
      } else {
        attemptStore = tx.objectStore(STORES.ATTEMPTS);
      }

      // v2 indexes added non-destructively without touching existing records
      if (attemptStore) {
        if (!attemptStore.indexNames.contains('pdfId')) {
          attemptStore.createIndex('pdfId', 'pdfId', { unique: false });
        }
        if (!attemptStore.indexNames.contains('accuracy')) {
          attemptStore.createIndex('accuracy', 'accuracy', { unique: false });
        }
        if (!attemptStore.indexNames.contains('mode')) {
          attemptStore.createIndex('mode', 'mode', { unique: false });
        }
      }

      if (!db.objectStoreNames.contains(STORES.METADATA)) {
        db.createObjectStore(STORES.METADATA, { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains(STORES.GENERATION_SESSIONS)) {
        const sessionStore = db.createObjectStore(STORES.GENERATION_SESSIONS, { keyPath: 'id' });
        sessionStore.createIndex('pdfId', 'pdfId', { unique: false });
        sessionStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.KNOWLEDGE_INDEX)) {
        db.createObjectStore(STORES.KNOWLEDGE_INDEX, { keyPath: 'pdfId' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(normalizeDbError(request.error, 'Failed to open local IndexedDB database.'));
    request.onblocked = () =>
      reject(new Error('Database upgrade blocked by another open tab. Please close other tabs and reload.'));
  });
}

async function withStore(storeName, mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(storeName, mode);
    } catch (err) {
      db.close();
      reject(normalizeDbError(err, `Failed to start transaction on ${storeName}.`));
      return;
    }

    const store = tx.objectStore(storeName);
    let result;
    try {
      const req = operation(store);
      if (req && typeof req === 'object' && 'onsuccess' in req) {
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => reject(normalizeDbError(req.error, `Operation failed on ${storeName}.`));
      } else {
        result = req;
      }
    } catch (err) {
      db.close();
      reject(normalizeDbError(err, `Operation failed on ${storeName}.`));
      return;
    }

    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      db.close();
      reject(normalizeDbError(tx.error, `IndexedDB transaction failed on ${storeName}.`));
    };
    tx.onabort = () => {
      db.close();
      reject(normalizeDbError(tx.error, `IndexedDB transaction aborted on ${storeName}.`));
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

// Attempts (self-contained immutable snapshot so history never shifts if quiz/PDF changes)
export async function saveAttempt(attemptRecord) {
  const record = {
    ...attemptRecord,
    id: attemptRecord.id || generateId('att'),
    completedAt: attemptRecord.completedAt || new Date().toISOString(),
    questionsSnapshot: Array.isArray(attemptRecord.questionsSnapshot)
      ? JSON.parse(JSON.stringify(attemptRecord.questionsSnapshot))
      : [],
    questionResults: Array.isArray(attemptRecord.questionResults)
      ? JSON.parse(JSON.stringify(attemptRecord.questionResults))
      : [],
  };
  await withStore(STORES.ATTEMPTS, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getAllAttempts() {
  const list = await withStore(STORES.ATTEMPTS, 'readonly', (store) => store.getAll());
  return (list || []).sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
}

export async function getAttempt(id) {
  return withStore(STORES.ATTEMPTS, 'readonly', (store) => store.get(id));
}

export async function deleteAttempt(id) {
  await withStore(STORES.ATTEMPTS, 'readwrite', (store) => store.delete(id));
}

export async function clearAllAttempts() {
  await withStore(STORES.ATTEMPTS, 'readwrite', (store) => store.clear());
}

// Persistent Document Knowledge Index Cache (Stage C)
export async function saveKnowledgeCache(pdfId, cachePayload) {
  if (!pdfId) return null;
  const record = {
    pdfId,
    ...cachePayload,
    updatedAt: new Date().toISOString(),
  };
  await withStore(STORES.KNOWLEDGE_INDEX, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getKnowledgeCache(pdfId) {
  if (!pdfId) return null;
  return withStore(STORES.KNOWLEDGE_INDEX, 'readonly', (store) => store.get(pdfId));
}

// Persistent Generation Sessions (Stage B/D + Batch Resumption)
export async function saveGenerationSession(sessionRecord) {
  const record = {
    ...sessionRecord,
    id: sessionRecord.id || generateId('gsess'),
    updatedAt: new Date().toISOString(),
    createdAt: sessionRecord.createdAt || new Date().toISOString(),
  };
  await withStore(STORES.GENERATION_SESSIONS, 'readwrite', (store) => store.put(record));
  return record;
}

export async function getGenerationSession(id) {
  if (!id) return null;
  return withStore(STORES.GENERATION_SESSIONS, 'readonly', (store) => store.get(id));
}

export async function getAllGenerationSessions() {
  const list = await withStore(STORES.GENERATION_SESSIONS, 'readonly', (store) => store.getAll());
  return (list || []).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

export async function deleteGenerationSession(id) {
  if (!id) return;
  await withStore(STORES.GENERATION_SESSIONS, 'readwrite', (store) => store.delete(id));
}

// Export / Import JSON Backup
export async function exportBackupData() {
  const [pdfs, quizzes, attempts] = await Promise.all([
    getAllPdfs(),
    getAllQuizzes(),
    getAllAttempts(),
  ]);

  const exportedAt = new Date().toISOString();
  try {
    await withStore(STORES.METADATA, 'readwrite', (store) =>
      store.put({ key: 'lastBackupAt', value: exportedAt })
    );
  } catch {
    // Non-fatal metadata update
  }

  return {
    app: 'QuizForgePDF',
    schemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
    exportedAt,
    summary: {
      pdfsCount: pdfs.length,
      quizzesCount: quizzes.length,
      attemptsCount: attempts.length,
    },
    data: {
      pdfs,
      quizzes,
      attempts,
    },
  };
}

export function validateBackupPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid backup file: expected a JSON object.');
  }
  if (payload.app !== 'QuizForgePDF') {
    throw new Error('Unrecognized backup format. Please select a valid QuizForge PDF backup JSON file.');
  }

  const version = Number(payload.schemaVersion);
  if (!Number.isInteger(version) || !SUPPORTED_BACKUP_SCHEMA_VERSIONS.includes(version)) {
    throw new Error(
      `Incompatible backup schema version (${payload.schemaVersion ?? 'unknown'}). Supported versions: ${SUPPORTED_BACKUP_SCHEMA_VERSIONS.join(', ')}.`
    );
  }

  if (!payload.data || typeof payload.data !== 'object') {
    throw new Error('Corrupted backup file: missing "data" section.');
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

  return {
    schemaVersion: version,
    exportedAt: payload.exportedAt || null,
    pdfs,
    quizzes,
    attempts,
  };
}

export async function inspectBackupPayload(payload) {
  const validated = validateBackupPayload(payload);
  const [existingPdfs, existingQuizzes, existingAttempts] = await Promise.all([
    getAllPdfs(),
    getAllQuizzes(),
    getAllAttempts(),
  ]);

  const existingPdfIds = new Set(existingPdfs.map((p) => p.id));
  const existingQuizIds = new Set(existingQuizzes.map((q) => q.id));
  const existingAttemptIds = new Set(existingAttempts.map((a) => a.id));

  const duplicatePdfIds = validated.pdfs.filter((p) => existingPdfIds.has(p.id)).length;
  const duplicateQuizIds = validated.quizzes.filter((q) => existingQuizIds.has(q.id)).length;
  const duplicateAttemptIds = validated.attempts.filter((a) => existingAttemptIds.has(a.id)).length;

  return {
    ...validated,
    duplicatePdfIds,
    duplicateQuizIds,
    duplicateAttemptIds,
    totalDuplicates: duplicatePdfIds + duplicateQuizIds + duplicateAttemptIds,
  };
}

/**
 * Import validated backup data into IndexedDB.
 * Modes:
 * - 'skip_duplicates' (default safe merge: preserves existing records and skips duplicate IDs)
 * - 'merge' / 'overwrite_duplicates' (upserts records by ID without clearing unrelated items)
 * - 'replace' (clears existing stores first and restores only the backup)
 */
export async function importBackupData(payload, mode = 'skip_duplicates') {
  const { pdfs, quizzes, attempts } = validateBackupPayload(payload);

  let existingPdfIds = new Set();
  let existingQuizIds = new Set();
  let existingAttemptIds = new Set();

  if (mode === 'skip_duplicates') {
    const [curPdfs, curQuizzes, curAttempts] = await Promise.all([
      getAllPdfs(),
      getAllQuizzes(),
      getAllAttempts(),
    ]);
    existingPdfIds = new Set(curPdfs.map((p) => p.id));
    existingQuizIds = new Set(curQuizzes.map((q) => q.id));
    existingAttemptIds = new Set(curAttempts.map((a) => a.id));
  }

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

    let pdfsImported = 0;
    let quizzesImported = 0;
    let attemptsImported = 0;
    let skippedDuplicates = 0;

    for (const p of pdfs) {
      if (mode === 'skip_duplicates' && existingPdfIds.has(p.id)) {
        skippedDuplicates++;
        continue;
      }
      pdfStore.put(p);
      pdfsImported++;
    }

    for (const q of quizzes) {
      if (mode === 'skip_duplicates' && existingQuizIds.has(q.id)) {
        skippedDuplicates++;
        continue;
      }
      quizStore.put(q);
      quizzesImported++;
    }

    for (const a of attempts) {
      if (mode === 'skip_duplicates' && existingAttemptIds.has(a.id)) {
        skippedDuplicates++;
        continue;
      }
      attemptStore.put(a);
      attemptsImported++;
    }

    tx.oncomplete = () => {
      db.close();
      resolve({
        pdfsImported,
        quizzesImported,
        attemptsImported,
        skippedDuplicates,
        mode,
      });
    };
    tx.onerror = () => {
      db.close();
      reject(normalizeDbError(tx.error, 'Failed to import backup data into IndexedDB.'));
    };
    tx.onabort = () => {
      db.close();
      reject(normalizeDbError(tx.error, 'Backup import transaction was aborted.'));
    };
  });
}

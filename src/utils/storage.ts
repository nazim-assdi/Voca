import type { SavedSession } from "../types";

const DATABASE_NAME = "voca-private-workspace";
const DATABASE_VERSION = 1;
const STORE_NAME = "transcripts";
const MAX_SAVED_SESSIONS = 40;

let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Local transcript storage is unavailable in this browser."));
  }
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { keyPath: "id" });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        databasePromise = null;
        reject(request.error ?? new Error("Could not open local transcript storage."));
      };
      request.onblocked = () => reject(new Error("Close other Voca tabs to update local storage."));
    });
  }
  return databasePromise;
}

async function readAllSessions(): Promise<SavedSession[]> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result as SavedSession[]);
    request.onerror = () => reject(request.error ?? new Error("Could not load saved transcripts."));
  });
}

export async function listSavedSessions(): Promise<SavedSession[]> {
  const sessions = await readAllSessions();
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_SAVED_SESSIONS);
}

export async function saveSession(session: SavedSession): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(session);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save transcript."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Transcript save was cancelled."));
  });

  const sessions = (await readAllSessions()).sort((a, b) => b.updatedAt - a.updatedAt);
  const obsolete = sessions.slice(MAX_SAVED_SESSIONS);
  if (obsolete.length) {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      for (const item of obsolete) store.delete(item.id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not trim transcript history."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Transcript history update was cancelled."));
    });
  }
}

export async function deleteSavedSession(id: string): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not remove saved transcript."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Transcript removal was cancelled."));
  });
}

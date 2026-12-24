// Where this browser's token is kept: a database of the extension itself. Its content scripts, which
// live inside web pages, cannot open it; `chrome.storage` is open to them in Firefox and in Chrome
// before version 140.
const NAME = "cipher";
const STORE = "link";
const TOKEN = "token";

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("token store"));
  });

async function withStore<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const opening = indexedDB.open(NAME, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
  const db = await done(opening);
  try {
    return await done(request(db.transaction(STORE, mode).objectStore(STORE)));
  } finally {
    db.close();
  }
}

export async function getToken(): Promise<string | null> {
  const token: unknown = await withStore("readonly", (store) => store.get(TOKEN));
  return typeof token === "string" ? token : null;
}

export async function setToken(token: string | null): Promise<void> {
  await withStore<IDBValidKey | undefined>(
    "readwrite",
    (store) =>
      (token === null ? store.delete(TOKEN) : store.put(token, TOKEN)) as IDBRequest<
        IDBValidKey | undefined
      >,
  );
}

import {
  openJexraDb,
  runIdbRequest,
  STORE_KEYSTORE,
  STORE_SECRETS,
} from './db';

const MASTER_KEY_ID = 'aes_key';
const GEMINI_SECRET_ID = 'gemini_api_key';

interface KeystoreRecord {
  id: string;
  key: CryptoKey;
}

interface EncryptedSecretRecord {
  id: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  updatedAt: number;
}

let masterKeyPromise: Promise<CryptoKey> | null = null;

export function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.crypto?.subtle) &&
    'indexedDB' in window
  );
}

async function getOrCreateMasterKey(): Promise<CryptoKey> {
  if (!isWebCryptoAvailable()) {
    throw new Error('WebCrypto unavailable');
  }

  if (masterKeyPromise) {
    return masterKeyPromise;
  }

  masterKeyPromise = (async () => {
    const db = await openJexraDb();
    const readTx = db.transaction(STORE_KEYSTORE, 'readonly');
    const existing = await runIdbRequest<KeystoreRecord | undefined>(
      readTx.objectStore(STORE_KEYSTORE).get(MASTER_KEY_ID)
    );

    if (existing?.key) {
      return existing.key;
    }

    // Generate a non-extractable AES-GCM 256-bit key so raw key material cannot be exported.
    const generatedKey = await window.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    const writeTx = db.transaction(STORE_KEYSTORE, 'readwrite');
    await runIdbRequest(
      writeTx.objectStore(STORE_KEYSTORE).put({
        id: MASTER_KEY_ID,
        key: generatedKey,
      } satisfies KeystoreRecord)
    );

    return generatedKey;
  })().catch((err) => {
    masterKeyPromise = null;
    throw err;
  });

  return masterKeyPromise;
}

export async function saveEncryptedApiKey(apiKey: string): Promise<void> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    throw new Error('Empty API key');
  }

  const key = await getOrCreateMasterKey();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(trimmed);

  const ciphertext = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  const db = await openJexraDb();
  const tx = db.transaction(STORE_SECRETS, 'readwrite');
  await runIdbRequest(
    tx.objectStore(STORE_SECRETS).put({
      id: GEMINI_SECRET_ID,
      iv,
      ciphertext,
      updatedAt: Date.now(),
    } satisfies EncryptedSecretRecord)
  );
}

export async function loadDecryptedApiKey(): Promise<string | null> {
  if (!isWebCryptoAvailable()) {
    return null;
  }

  const db = await openJexraDb();
  const tx = db.transaction(STORE_SECRETS, 'readonly');
  const record = await runIdbRequest<EncryptedSecretRecord | undefined>(
    tx.objectStore(STORE_SECRETS).get(GEMINI_SECRET_ID)
  );

  if (!record) {
    return null;
  }

  const key = await getOrCreateMasterKey();
  const ivBuffer =
    record.iv instanceof Uint8Array ? record.iv : new Uint8Array(record.iv);

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(ivBuffer) },
    key,
    record.ciphertext
  );

  return new TextDecoder().decode(decryptedBuffer);
}

export async function hasStoredApiKey(): Promise<boolean> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return false;
  }
  const db = await openJexraDb();
  const tx = db.transaction(STORE_SECRETS, 'readonly');
  const record = await runIdbRequest<EncryptedSecretRecord | undefined>(
    tx.objectStore(STORE_SECRETS).get(GEMINI_SECRET_ID)
  );
  return Boolean(record);
}

export async function deleteStoredApiKey(): Promise<void> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return;
  }
  const db = await openJexraDb();
  const tx = db.transaction(STORE_SECRETS, 'readwrite');
  await runIdbRequest(tx.objectStore(STORE_SECRETS).delete(GEMINI_SECRET_ID));
}

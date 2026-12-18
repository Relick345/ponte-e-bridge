import { AdeCredentialsPlain } from '../types/invoice';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAccountKey(uid: string, saltBytes: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(`ponte-ebridge-vault-v1:${uid}`),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: 120000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptAdeCredentials(
  uid: string,
  creds: AdeCredentialsPlain
): Promise<{
  encryptedPayload: string;
  iv: string;
  salt: string;
  codiceFiscaleHint: string;
}> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const ivBytes = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAccountKey(uid, saltBytes);
  const plaintext = new TextEncoder().encode(JSON.stringify(creds));

  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes.buffer as ArrayBuffer },
    key,
    plaintext
  );

  const rawCf = (creds.codiceFiscaleDelegante || creds.codiceUtente || '').trim().toUpperCase();
  const hint =
    rawCf.length > 6
      ? `${rawCf.slice(0, 3)}•••••${rawCf.slice(-3)}`
      : rawCf
      ? `${rawCf.slice(0, 2)}••••`
      : 'Configurato';

  return {
    encryptedPayload: bytesToBase64(new Uint8Array(ciphertext)),
    iv: bytesToBase64(ivBytes),
    salt: bytesToBase64(saltBytes),
    codiceFiscaleHint: hint.slice(0, 32),
  };
}

export async function decryptAdeCredentials(
  uid: string,
  encryptedPayload: string,
  iv: string,
  salt: string
): Promise<AdeCredentialsPlain | null> {
  try {
    const saltBytes = base64ToBytes(salt);
    const ivBytes = base64ToBytes(iv);
    const cipherBytes = base64ToBytes(encryptedPayload);
    const key = await deriveAccountKey(uid, saltBytes);

    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes.buffer as ArrayBuffer },
      key,
      cipherBytes.buffer as ArrayBuffer
    );

    const json = new TextDecoder().decode(decrypted);
    const parsed = JSON.parse(json) as AdeCredentialsPlain;
    return {
      authMethod: parsed.authMethod === 'entratel' ? 'entratel' : 'fisconline',
      codiceUtente: parsed.codiceUtente || '',
      password: parsed.password || '',
      pin: parsed.pin || '',
      codiceFiscaleDelegante: parsed.codiceFiscaleDelegante || '',
    };
  } catch (err) {
    console.error('Decryption error for AdE vault:', err);
    return null;
  }
}

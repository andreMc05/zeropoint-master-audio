/** SHA-256 helpers (Web Crypto; available in browsers, workers and Node 20+). */
export async function sha256Hex(data: ArrayBuffer | ArrayBufferView): Promise<string> {
  const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const digest = await crypto.subtle.digest('SHA-256', view as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Fingerprint of decoded PCM channels — proves the in-memory source was never modified. */
export async function pcmFingerprint(channels: readonly Float32Array[]): Promise<string> {
  const parts = await Promise.all(channels.map((c) => sha256Hex(c)));
  return sha256Hex(new TextEncoder().encode(parts.join(':')));
}

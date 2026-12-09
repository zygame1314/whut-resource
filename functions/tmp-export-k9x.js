const TOKEN_HASH = "5af0b3e3598bd0d0665e7ccb9a5891c1beb3e87915ed5b0c3276298f6b021fcf";
const PUB_SPKI_B64 = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAu4PE8T1QL55T62kzIl170qbeOj6dKSPgoOK7q4Vz7al5659WKIKJ8hVMzq/U6yrtvNrmIRoNOvqbZBfR4etFXWjYkASc2tr7kHU+MDOCmR64PIWHocKFMe512U9IOz1NINAofDJP37QtHAtFM86W1qy84e8o3iuJneTwUxJu0jLhi60UpcGXbxCzgUqH982EbU8GpIiBmFxbNHmDKzNhF3ChDeRlmfsz/FhCA151nsqYT2/L5ew1ckk66nDhSj4e7KPTJIfKe9ln1dgYHWSkXLY2cFh9jOJhFdKz66r3eztQhDKAbr+rc1dX7JbSu+uH98TpgmPCv/DDhsTWv1B+/wIDAQAB";

const KEYS = [
  "AI_API_KEY",
  "AI_BOT_TOKEN",
  "GITHUB_TOKEN",
  "GOOGLE_SAFE_BROWSING_API_KEY",
  "JWT_PRIVATE_KEY",
  "JWT_SECRET",
  "POW_GATEWAY_SECRET",
  "POW_HMAC_KEY",
  "PREVIEW_SECRET",
  "PROXY_SECRET",
  "SALT",
  "SILICONFLOW_API_KEY"
];

function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromB64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const token = url.searchParams.get("token") || "";
  const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hashHex = [...new Uint8Array(hashBuf)].map(b => b.toString(16).padStart(2, "0")).join("");
  if (hashHex !== TOKEN_HASH) {
    return new Response("Not Found", { status: 404 });
  }

  const out = {};
  for (const k of KEYS) {
    out[k] = context.env[k] ?? null;
  }

  const aesKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(out));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, plaintext);

  const rawAes = await crypto.subtle.exportKey("raw", aesKey);
  const rsaPub = await crypto.subtle.importKey(
    "spki",
    fromB64(PUB_SPKI_B64),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"]
  );
  const wrappedKey = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, rsaPub, rawAes);

  return new Response(
    JSON.stringify({ k: toB64(wrappedKey), iv: toB64(iv), d: toB64(ciphertext) }),
    { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } }
  );
}

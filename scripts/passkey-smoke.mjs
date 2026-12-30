import assert from 'node:assert/strict';
import { onRequestPost, parseAuthData } from '../functions/api/passkey.js';
import { signToken } from '../functions/utils.js';

const RP_ID = 'resource.haolishare.com';
const JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters-123456';

let passed = 0;
const failures = [];

async function test(name, fn) {
    try {
        await fn();
        passed += 1;
    } catch (error) {
        failures.push({ name, message: error.stack || error.message });
    }
}

function bufferToBase64url(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function encodeDerInt(bytes) {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    let trimmed = bytes.slice(i);
    if (trimmed[0] & 0x80) {
        const padded = new Uint8Array(trimmed.length + 1);
        padded[0] = 0x00;
        padded.set(trimmed, 1);
        trimmed = padded;
    }
    const out = new Uint8Array(2 + trimmed.length);
    out[0] = 0x02;
    out[1] = trimmed.length;
    out.set(trimmed, 2);
    return out;
}

function rawToDer(rawSig) {
    const bytes = new Uint8Array(rawSig);
    const r = encodeDerInt(bytes.slice(0, 32));
    const s = encodeDerInt(bytes.slice(32, 64));
    const der = new Uint8Array(2 + r.length + s.length);
    der[0] = 0x30;
    der[1] = r.length + s.length;
    der.set(r, 2);
    der.set(s, 2 + r.length);
    return der.buffer;
}

function concatBytes(...arrays) {
    const total = arrays.reduce((sum, a) => sum + a.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
        out.set(a, offset);
        offset += a.length;
    }
    return out;
}

function cborEncodeUint(majorType, value) {
    const prefix = majorType << 5;
    if (value < 24) return new Uint8Array([prefix | value]);
    if (value < 256) return new Uint8Array([prefix | 24, value]);
    if (value < 65536) return new Uint8Array([prefix | 25, (value >> 8) & 0xff, value & 0xff]);
    throw new Error('Unsupported CBOR uint size in test helper');
}

function cborEncodeNegInt(value) {
    return cborEncodeUint(1, -1 - value);
}

function cborEncodeBytes(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return concatBytes(cborEncodeUint(2, b.length), b);
}

function cborEncodeText(str) {
    const b = new TextEncoder().encode(str);
    return concatBytes(cborEncodeUint(3, b.length), b);
}

function buildCoseP256Key(xBytes, yBytes) {
    // CBOR map with 5 entries: { 1: 2, 3: -7, -1: 1, -2: x, -3: y }
    return concatBytes(
        cborEncodeUint(5, 5),
        cborEncodeUint(0, 1), cborEncodeUint(0, 2),
        cborEncodeUint(0, 3), cborEncodeNegInt(-7),
        cborEncodeNegInt(-1), cborEncodeUint(0, 1),
        cborEncodeNegInt(-2), cborEncodeBytes(xBytes),
        cborEncodeNegInt(-3), cborEncodeBytes(yBytes)
    );
}

function buildAttestationObject(authDataBytes) {
    // CBOR map { "fmt": "none", "authData": authDataBytes }
    return concatBytes(
        cborEncodeUint(5, 2),
        cborEncodeText('fmt'), cborEncodeText('none'),
        cborEncodeText('authData'), cborEncodeBytes(authDataBytes)
    );
}

function buildAuthData({ rpIdHash, flags, signCount, credentialId = null, coseKeyBytes = null }) {
    const base = new Uint8Array(37);
    base.set(rpIdHash, 0);
    base[32] = flags;
    base[33] = (signCount >>> 24) & 0xff;
    base[34] = (signCount >>> 16) & 0xff;
    base[35] = (signCount >>> 8) & 0xff;
    base[36] = signCount & 0xff;
    if (!credentialId || !coseKeyBytes) return base;
    const aaguid = new Uint8Array(16);
    const lenBytes = new Uint8Array([(credentialId.length >> 8) & 0xff, credentialId.length & 0xff]);
    return concatBytes(base, aaguid, lenBytes, credentialId, coseKeyBytes);
}

function createMockDb() {
    const users = new Map();
    const passkeys = new Map();
    const challenges = new Map();
    let passkeySeq = 1;

    users.set(1, {
        id: 1,
        email: 'alice@whut.edu.cn',
        nickname: 'Alice',
        role: 'user',
        school_id: '20260001',
        created_at: '2025-01-01 00:00:00',
        quota_limit: 20,
        quota_used: 0,
        last_download_date: null,
        is_banned: 0
    });

    const db = {
        _users: users,
        _passkeys: passkeys,
        _challenges: challenges,
        prepare(sql) {
            return {
                bind(...params) {
                    return {
                        async first() {
                            if (sql.includes('FROM users WHERE id = ?')) {
                                return users.get(params[0]) || null;
                            }
                            if (sql.includes('FROM user_passkeys p JOIN users u ON p.user_id = u.id WHERE p.credential_id = ?')) {
                                const pk = passkeys.get(params[0]);
                                if (!pk) return null;
                                const u = users.get(pk.user_id);
                                if (!u) return null;
                                return {
                                    ...pk,
                                    uid: u.id,
                                    email: u.email,
                                    nickname: u.nickname,
                                    role: u.role,
                                    school_id: u.school_id,
                                    created_at: u.created_at,
                                    quota_limit: u.quota_limit,
                                    quota_used: u.quota_used,
                                    last_download_date: u.last_download_date,
                                    is_banned: u.is_banned
                                };
                            }
                            throw new Error(`Unhandled first() SQL: ${sql}`);
                        },
                        async run() {
                            if (sql.startsWith('DELETE FROM passkey_challenges WHERE expires_at <= ?')) {
                                const now = params[0];
                                let changes = 0;
                                for (const [hash, row] of challenges.entries()) {
                                    if (row.expires_at <= now) {
                                        challenges.delete(hash);
                                        changes++;
                                    }
                                }
                                return { success: true, meta: { changes } };
                            }
                            if (sql.startsWith('INSERT INTO passkey_challenges')) {
                                const [challenge_hash, type, user_id, expires_at] = params;
                                challenges.set(challenge_hash, { challenge_hash, type, user_id, expires_at });
                                return { success: true, meta: { changes: 1 } };
                            }
                            if (sql.startsWith('DELETE FROM passkey_challenges WHERE challenge_hash = ? AND type = ? AND user_id IS NULL AND expires_at > ?')) {
                                const [challenge_hash, type, now] = params;
                                const row = challenges.get(challenge_hash);
                                if (row && row.type === type && row.user_id === null && row.expires_at > now) {
                                    challenges.delete(challenge_hash);
                                    return { success: true, meta: { changes: 1 } };
                                }
                                return { success: true, meta: { changes: 0 } };
                            }
                            if (sql.startsWith('DELETE FROM passkey_challenges WHERE challenge_hash = ? AND type = ? AND user_id = ? AND expires_at > ?')) {
                                const [challenge_hash, type, user_id, now] = params;
                                const row = challenges.get(challenge_hash);
                                if (row && row.type === type && row.user_id === user_id && row.expires_at > now) {
                                    challenges.delete(challenge_hash);
                                    return { success: true, meta: { changes: 1 } };
                                }
                                return { success: true, meta: { changes: 0 } };
                            }
                            if (sql.startsWith('INSERT INTO user_passkeys')) {
                                const [user_id, credential_id, public_key, sign_count, device_name] = params;
                                if (passkeys.has(credential_id)) {
                                    throw new Error('UNIQUE constraint failed: user_passkeys.credential_id');
                                }
                                passkeys.set(credential_id, {
                                    id: passkeySeq++,
                                    user_id,
                                    credential_id,
                                    public_key,
                                    sign_count,
                                    device_name
                                });
                                return { success: true, meta: { changes: 1 } };
                            }
                            if (sql.startsWith('UPDATE user_passkeys SET sign_count = ?')) {
                                const [sign_count, credential_id] = params;
                                const pk = passkeys.get(credential_id);
                                if (!pk) return { success: true, meta: { changes: 0 } };
                                pk.sign_count = sign_count;
                                return { success: true, meta: { changes: 1 } };
                            }
                            throw new Error(`Unhandled run() SQL: ${sql}`);
                        }
                    };
                }
            };
        }
    };
    return db;
}

async function generateTestKeyPair() {
    const keyPair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify']
    );
    const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
    const xBytes = rawPub.slice(1, 33);
    const yBytes = rawPub.slice(33, 65);
    const pubKeyB64 = bufferToBase64url(xBytes) + '.' + bufferToBase64url(yBytes);
    return { keyPair, xBytes, yBytes, pubKeyB64 };
}

async function postPasskey(env, body, authToken = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const request = new Request(`https://${RP_ID}/api/passkey`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
    });
    const res = await onRequestPost({ request, env });
    const data = await res.json();
    return { status: res.status, data };
}

async function buildSignedAssertion({ keyPair, credentialId, challenge, authDataBytes }) {
    const clientDataJSON = new TextEncoder().encode(JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin: `https://${RP_ID}`
    }));
    const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
    const signedData = concatBytes(authDataBytes, clientDataHash);
    const rawSig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keyPair.privateKey, signedData);
    const derSig = rawToDer(rawSig);
    return {
        id: credentialId,
        type: 'public-key',
        response: {
            authenticatorData: bufferToBase64url(authDataBytes),
            clientDataJSON: bufferToBase64url(clientDataJSON),
            signature: bufferToBase64url(derSig)
        }
    };
}

const validRpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(RP_ID)));
const zeroRpIdHash = new Uint8Array(32);

await test('parseAuthData rejects strings, invalid types, and short buffers', async () => {
    assert.throws(() => parseAuthData('AAAA'));
    assert.throws(() => parseAuthData(null));
    assert.throws(() => parseAuthData(new Uint8Array(36)));
    assert.throws(() => parseAuthData(new ArrayBuffer(36)));
    const parsed = parseAuthData(buildAuthData({ rpIdHash: validRpIdHash, flags: 0x05, signCount: 42 }));
    assert.equal(parsed.rpIdHash.length, 32);
    assert.equal(parsed.userPresent, true);
    assert.equal(parsed.userVerified, true);
    assert.equal(parsed.signCount, 42);
});

await test('login-verify rejects 32-zero-byte rpIdHash + flags=0x00 + rolled-back signCount on both submissions', async () => {
    const db = createMockDb();
    const env = { DB: db, JWT_SECRET, WEBAUTHN_RP_ID: RP_ID };
    const { keyPair, pubKeyB64 } = await generateTestKeyPair();
    const credentialId = 'cred-zero-rpid';
    db._passkeys.set(credentialId, { id: 1, user_id: 1, credential_id: credentialId, public_key: pubKeyB64, sign_count: 10, device_name: 'Test' });

    const opt = await postPasskey(env, { action: 'login-options' });
    assert.equal(opt.status, 200);

    const authDataBytes = new Uint8Array(37);
    authDataBytes[36] = 1; // 32 zero bytes for rpIdHash, flags = 0x00, signCount = 1
    const credential = await buildSignedAssertion({
        keyPair,
        credentialId,
        challenge: opt.data.options.challenge,
        authDataBytes
    });

    const first = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential });
    assert.equal(first.status, 400);
    assert.equal(first.data.success, false);
    assert.equal(first.data.token, undefined);

    const second = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential });
    assert.equal(second.status, 400);
    assert.equal(second.data.success, false);
    assert.equal(second.data.token, undefined);
});

await test('login-verify rejects flags=0x00 (UP=0) even with valid rpIdHash and signature', async () => {
    const db = createMockDb();
    const env = { DB: db, JWT_SECRET, WEBAUTHN_RP_ID: RP_ID };
    const { keyPair, pubKeyB64 } = await generateTestKeyPair();
    const credentialId = 'cred-up-zero';
    db._passkeys.set(credentialId, { id: 1, user_id: 1, credential_id: credentialId, public_key: pubKeyB64, sign_count: 10, device_name: 'Test' });

    const opt = await postPasskey(env, { action: 'login-options' });
    const authDataBytes = buildAuthData({ rpIdHash: validRpIdHash, flags: 0x00, signCount: 11 });
    const credential = await buildSignedAssertion({ keyPair, credentialId, challenge: opt.data.options.challenge, authDataBytes });

    const res = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential });
    assert.equal(res.status, 400);
    assert.equal(res.data.success, false);
    assert.equal(res.data.token, undefined);
});

await test('login-verify enforces UV=1 when WEBAUTHN_USER_VERIFICATION=required', async () => {
    const db = createMockDb();
    const env = { DB: db, JWT_SECRET, WEBAUTHN_RP_ID: RP_ID, WEBAUTHN_USER_VERIFICATION: 'required' };
    const { keyPair, pubKeyB64 } = await generateTestKeyPair();
    const credentialId = 'cred-uv-required';
    db._passkeys.set(credentialId, { id: 1, user_id: 1, credential_id: credentialId, public_key: pubKeyB64, sign_count: 10, device_name: 'Test' });

    const opt = await postPasskey(env, { action: 'login-options' });
    assert.equal(opt.data.options.userVerification, 'required');

    const credNoUv = await buildSignedAssertion({
        keyPair,
        credentialId,
        challenge: opt.data.options.challenge,
        authDataBytes: buildAuthData({ rpIdHash: validRpIdHash, flags: 0x01, signCount: 11 })
    });
    const resNoUv = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential: credNoUv });
    assert.equal(resNoUv.status, 400);
    assert.equal(resNoUv.data.success, false);
    assert.equal(resNoUv.data.token, undefined);

    const credWithUv = await buildSignedAssertion({
        keyPair,
        credentialId,
        challenge: opt.data.options.challenge,
        authDataBytes: buildAuthData({ rpIdHash: validRpIdHash, flags: 0x05, signCount: 11 })
    });
    const resWithUv = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential: credWithUv });
    assert.equal(resWithUv.status, 200);
    assert.equal(resWithUv.data.success, true);
    assert.ok(resWithUv.data.token);
});

await test('login-verify rejects rolled-back and equal non-zero signCount, accepts strictly increasing, and prevents challenge replay', async () => {
    const db = createMockDb();
    const env = { DB: db, JWT_SECRET, WEBAUTHN_RP_ID: RP_ID };
    const { keyPair, pubKeyB64 } = await generateTestKeyPair();
    const credentialId = 'cred-signcount';
    db._passkeys.set(credentialId, { id: 1, user_id: 1, credential_id: credentialId, public_key: pubKeyB64, sign_count: 10, device_name: 'Test' });

    const opt = await postPasskey(env, { action: 'login-options' });

    for (const badCount of [0, 1, 10]) {
        const badCred = await buildSignedAssertion({
            keyPair,
            credentialId,
            challenge: opt.data.options.challenge,
            authDataBytes: buildAuthData({ rpIdHash: validRpIdHash, flags: 0x01, signCount: badCount })
        });
        const badRes = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential: badCred });
        assert.equal(badRes.status, 400, `signCount=${badCount} should be rejected`);
        assert.equal(badRes.data.success, false);
        assert.equal(badRes.data.token, undefined);
    }

    const goodCred = await buildSignedAssertion({
        keyPair,
        credentialId,
        challenge: opt.data.options.challenge,
        authDataBytes: buildAuthData({ rpIdHash: validRpIdHash, flags: 0x01, signCount: 11 })
    });
    const okRes = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential: goodCred });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.success, true);
    assert.ok(okRes.data.token);
    assert.equal(db._passkeys.get(credentialId).sign_count, 11);

    // Replay same challengeToken even with a higher signCount
    const replayCred = await buildSignedAssertion({
        keyPair,
        credentialId,
        challenge: opt.data.options.challenge,
        authDataBytes: buildAuthData({ rpIdHash: validRpIdHash, flags: 0x01, signCount: 12 })
    });
    const replayRes = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential: replayCred });
    assert.equal(replayRes.status, 400);
    assert.equal(replayRes.data.success, false);
    assert.equal(replayRes.data.token, undefined);
    assert.equal(db._passkeys.get(credentialId).sign_count, 11);
});

await test('login-verify allows signCount 0 -> 0 for authenticators without counters', async () => {
    const db = createMockDb();
    const env = { DB: db, JWT_SECRET, WEBAUTHN_RP_ID: RP_ID };
    const { keyPair, pubKeyB64 } = await generateTestKeyPair();
    const credentialId = 'cred-counterless';
    db._passkeys.set(credentialId, { id: 1, user_id: 1, credential_id: credentialId, public_key: pubKeyB64, sign_count: 0, device_name: 'Test' });

    const opt = await postPasskey(env, { action: 'login-options' });
    const cred = await buildSignedAssertion({
        keyPair,
        credentialId,
        challenge: opt.data.options.challenge,
        authDataBytes: buildAuthData({ rpIdHash: validRpIdHash, flags: 0x01, signCount: 0 })
    });
    const res = await postPasskey(env, { action: 'login-verify', challengeToken: opt.data.challengeToken, credential: cred });
    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.ok(res.data.token);
});

await test('register-verify enforces rpIdHash, UP flag, and single-use challenge', async () => {
    const db = createMockDb();
    const env = { DB: db, JWT_SECRET, WEBAUTHN_RP_ID: RP_ID };
    const authToken = await signToken({ id: 1, email: 'alice@whut.edu.cn', role: 'user', exp: Date.now() + 60000 }, JWT_SECRET);
    const { xBytes, yBytes } = await generateTestKeyPair();
    const coseKeyBytes = buildCoseP256Key(xBytes, yBytes);
    const credIdBytes = new TextEncoder().encode('new-cred-id-1234');

    const opt = await postPasskey(env, { action: 'register-options' }, authToken);
    assert.equal(opt.status, 200);

    const clientDataJSON = bufferToBase64url(new TextEncoder().encode(JSON.stringify({
        type: 'webauthn.create',
        challenge: opt.data.options.challenge,
        origin: `https://${RP_ID}`
    })));

    // 1. Mismatched rpIdHash
    const badRpAtt = buildAttestationObject(buildAuthData({
        rpIdHash: zeroRpIdHash,
        flags: 0x41,
        signCount: 0,
        credentialId: credIdBytes,
        coseKeyBytes
    }));
    const badRpRes = await postPasskey(env, {
        action: 'register-verify',
        challengeToken: opt.data.challengeToken,
        credential: { response: { clientDataJSON, attestationObject: bufferToBase64url(badRpAtt) } }
    }, authToken);
    assert.equal(badRpRes.status, 400);
    assert.equal(badRpRes.data.success, false);

    // 2. UP=0 (flags = 0x40)
    const noUpAtt = buildAttestationObject(buildAuthData({
        rpIdHash: validRpIdHash,
        flags: 0x40,
        signCount: 0,
        credentialId: credIdBytes,
        coseKeyBytes
    }));
    const noUpRes = await postPasskey(env, {
        action: 'register-verify',
        challengeToken: opt.data.challengeToken,
        credential: { response: { clientDataJSON, attestationObject: bufferToBase64url(noUpAtt) } }
    }, authToken);
    assert.equal(noUpRes.status, 400);
    assert.equal(noUpRes.data.success, false);

    // 3. Valid attestation succeeds once
    const goodAtt = buildAttestationObject(buildAuthData({
        rpIdHash: validRpIdHash,
        flags: 0x41,
        signCount: 0,
        credentialId: credIdBytes,
        coseKeyBytes
    }));
    const goodRes = await postPasskey(env, {
        action: 'register-verify',
        challengeToken: opt.data.challengeToken,
        credential: { response: { clientDataJSON, attestationObject: bufferToBase64url(goodAtt) } },
        deviceName: 'MacBook'
    }, authToken);
    assert.equal(goodRes.status, 200);
    assert.equal(goodRes.data.success, true);

    // 4. Replaying same register challengeToken fails
    const replayAtt = buildAttestationObject(buildAuthData({
        rpIdHash: validRpIdHash,
        flags: 0x41,
        signCount: 0,
        credentialId: new TextEncoder().encode('new-cred-id-5678'),
        coseKeyBytes
    }));
    const replayRes = await postPasskey(env, {
        action: 'register-verify',
        challengeToken: opt.data.challengeToken,
        credential: { response: { clientDataJSON, attestationObject: bufferToBase64url(replayAtt) } }
    }, authToken);
    assert.equal(replayRes.status, 400);
    assert.equal(replayRes.data.success, false);
});

await test('expired challenges are pruned when issuing new options', async () => {
    const db = createMockDb();
    const env = { DB: db, JWT_SECRET, WEBAUTHN_RP_ID: RP_ID };
    db._challenges.set('expired-hash', {
        challenge_hash: 'expired-hash',
        type: 'login',
        user_id: null,
        expires_at: Date.now() - 1000
    });
    const opt = await postPasskey(env, { action: 'login-options' });
    assert.equal(opt.status, 200);
    assert.equal(db._challenges.has('expired-hash'), false);
    assert.equal(db._challenges.size, 1);
});

if (failures.length > 0) {
    console.error(`✗ Passkey 验证测试失败（通过 ${passed} 项，失败 ${failures.length} 项）：`);
    for (const f of failures) {
        console.error(`  - ${f.name}: ${f.message}`);
    }
    process.exit(1);
}

console.log(`✓ Passkey 验证测试全部通过（${passed} 项）`);

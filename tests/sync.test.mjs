import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

// LAN-client simulation only works when the server was started with
// LOCALCLOUD_TEST_REMOTE_HEADER=1 (see CI). Without it every request looks like
// it comes from the PC host, so remote-specific assertions are skipped.
const REMOTE_MODE = process.env.LOCALCLOUD_TEST_REMOTE_HEADER === '1';

function remote(pathname, init = {}) {
  const headers = { ...(init.headers || {}), 'X-Test-Remote-Addr': '192.168.1.99' };
  return fetch(`${BASE_URL}${pathname}`, { ...init, headers });
}

test('LocalCloud Multi-User Sync, Folder Switching & Network Discovery', async (t) => {
  let uploadedFileId = null;
  let user2Id = null;
  let originalUser2Folder = null;
  let customUser2Folder = null;
  let authProbeFileId = null;
  let collisionFileId = null;

  await t.test('1. Handshake identifies localcloud Wi-Fi sync v2 & mDNS service', async () => {
    const res = await fetch(`${BASE_URL}/api/sync/handshake`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.service, 'localcloud');
    assert.equal(data.protocol, 'wifi-sync-v2');
    assert.equal(data.mdnsService, '_localcloud._tcp.local.');
  });

  await t.test('2. Switching users isolates galleries and per-user sync folders', async () => {
    const res1 = await fetch(`${BASE_URL}/api/vault?userId=usr-1`);
    assert.equal(res1.status, 200);
    const vault1 = await res1.json();
    assert.equal(vault1.users.length, 1, 'fresh vault starts with one real account');
    assert.equal(vault1.files.length, 0, 'fresh vault contains no demo media');
    assert.equal(vault1.activeUserId, 'usr-1');
    const createRes = await fetch(`${BASE_URL}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Account' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    user2Id = created.user.id;
    originalUser2Folder = created.user.syncFolderPath;
    assert.notEqual(vault1.currentUser.syncFolderPath, originalUser2Folder);

    const customFolder = path.join(os.tmpdir(), `localcloud-user-${Date.now()}`);
    customUser2Folder = customFolder;
    const patchRes = await fetch(`${BASE_URL}/api/users/${user2Id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Renamed Test Account', syncFolderPath: customFolder }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.user.name, 'Renamed Test Account');
    assert.equal(patched.user.syncFolderPath, customFolder);

    const switchRes = await fetch(`${BASE_URL}/api/users/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: user2Id }),
    });
    assert.equal(switchRes.status, 200);
    const switched = await switchRes.json();
    assert.equal(switched.activeUserId, user2Id);
  });

  await t.test('3. Mobile uploads photo to User 2 vault with SHA-256 deduplication & isolation', async () => {
    const sampleBytes = Buffer.from(`localcloud-sync-test-${Date.now()}-${Math.random()}`, 'utf8');
    const expectedSha = crypto.createHash('sha256').update(sampleBytes).digest('hex');

    const res = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': user2Id,
        'X-File-Name': encodeURIComponent('sync-e2e-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
        'X-Device-Folder': 'DCIM/Camera',
        'X-Sync-Origin': 'mobile',
        // Дата съёмки с телефона: ПК должен хранить её, а не время загрузки.
        'X-File-Taken-At': '2021-05-01T10:00:00Z',
      },
      body: sampleBytes,
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.ok(body.file?.id);
    assert.equal(body.file.ownerId, user2Id);
    assert.equal(body.file.sha256, expectedSha);
    assert.equal(body.file.syncState, 'synced');
    assert.equal(body.file.takenAt, '2021-05-01T10:00:00.000Z');
    uploadedFileId = body.file.id;

    // Identical bytes trigger SHA-256 deduplication within User 2
    const dupRes = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': user2Id,
        'X-File-Name': encodeURIComponent('sync-e2e-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
        'X-Device-Folder': 'DCIM/Camera',
        'X-Sync-Origin': 'mobile',
        'X-File-Taken-At': '2022-06-02T12:00:00Z',
      },
      body: sampleBytes,
    });
    assert.equal(dupRes.status, 200);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.deduplicated, true);
    assert.equal(dupBody.file.id, uploadedFileId);
    // Дубликат обновляет дату съёмки, чтобы порядок на ПК совпал с телефоном.
    assert.equal(dupBody.file.takenAt, '2022-06-02T12:00:00.000Z');

    // Пакетное исправление дат съёмки для уже загруженных фото.
    const timesRes = await fetch(`${BASE_URL}/api/sync/photo-times`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': user2Id },
      body: JSON.stringify({
        items: [{ sha256: expectedSha, takenAt: '2023-07-03T08:00:00Z' }],
      }),
    });
    assert.equal(timesRes.status, 200);
    assert.equal((await timesRes.json()).updated >= 1, true);
    const timedManifest = await (await fetch(`${BASE_URL}/api/sync/manifest?userId=${user2Id}`)).json();
    assert.equal(
      timedManifest.files.find((f) => f.id === uploadedFileId).takenAt,
      '2023-07-03T08:00:00.000Z',
    );

    // Same filename in another phone folder must not overwrite the first physical copy.
    const secondBytes = Buffer.from(`second-folder-probe-${Date.now()}-${Math.random()}`, 'utf8');
    const secondUpload = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': user2Id,
        'X-File-Name': encodeURIComponent('sync-e2e-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
        'X-Device-Folder': 'Pictures/Screenshots',
        'X-Sync-Origin': 'mobile',
      },
      body: secondBytes,
    });
    assert.equal(secondUpload.status, 201);
    collisionFileId = (await secondUpload.json()).file.id;

    // Both indexed files must exist under their phone-folder paths.
    const [m2Res, m1Res] = await Promise.all([
      fetch(`${BASE_URL}/api/sync/manifest?userId=${user2Id}`),
      fetch(`${BASE_URL}/api/sync/manifest?userId=usr-1`),
    ]);
    const m2 = await m2Res.json();
    const m1 = await m1Res.json();
    assert.ok(m2.files.some((f) => f.id === uploadedFileId));
    assert.ok(m2.files.some((f) => f.id === collisionFileId));
    assert.equal(m2.physicalFileCount, 2);
    assert.equal(m2.missingFileCount, 0);
    assert.equal(
      (await fs.readFile(path.join(customUser2Folder, 'DCIM', 'Camera', 'sync-e2e-probe.jpg'))).toString(),
      sampleBytes.toString(),
    );
    assert.equal(
      (await fs.readFile(path.join(customUser2Folder, 'Pictures', 'Screenshots', 'sync-e2e-probe.jpg'))).toString(),
      secondBytes.toString(),
    );
    assert.equal(m1.files.some((f) => f.id === uploadedFileId), false);

    // Deleting a PC copy marks that item missing; a duplicate upload repairs it.
    await fs.rm(path.join(customUser2Folder, 'Pictures', 'Screenshots', 'sync-e2e-probe.jpg'));
    const missingManifest = await (await fetch(`${BASE_URL}/api/sync/manifest?userId=${user2Id}`)).json();
    assert.equal(missingManifest.files.find((f) => f.id === collisionFileId).physicallyPresent, false);
    assert.equal(missingManifest.missingFileCount, 1);
    const repair = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': user2Id,
        'X-File-Name': encodeURIComponent('sync-e2e-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
        'X-Device-Folder': 'Pictures/Screenshots',
      },
      body: secondBytes,
    });
    assert.equal(repair.status, 200);
    const repairedManifest = await (await fetch(`${BASE_URL}/api/sync/manifest?userId=${user2Id}`)).json();
    assert.equal(repairedManifest.missingFileCount, 0);

    const contentRes = await fetch(`${BASE_URL}/api/files/${uploadedFileId}/content`);
    assert.equal(contentRes.status, 200);
    const downloadedBuf = Buffer.from(await contentRes.arrayBuffer());
    const downloadedSha = crypto.createHash('sha256').update(downloadedBuf).digest('hex');
    assert.equal(downloadedSha, expectedSha);
  });

  await t.test('4. Active network device discovery & QR pairing with confirmation code', async () => {
    const pingRes = await fetch(`${BASE_URL}/api/pair/ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: user2Id, deviceName: 'Pixel-Test-Phone' }),
    });
    assert.equal(pingRes.status, 200);
    const pingData = await pingRes.json();
    assert.equal(pingData.ok, true);
    assert.ok(pingData.devices.some((d) => d.name === 'Pixel-Test-Phone' && d.online));

    const discoverRes = await fetch(`${BASE_URL}/api/network/discover`);
    assert.equal(discoverRes.status, 200);
    const discoverData = await discoverRes.json();
    assert.ok(Array.isArray(discoverData.devices));
    assert.ok(discoverData.devices.some((d) => d.online));

    if (!REMOTE_MODE) {
      t.skip('pairing-code flow requires LOCALCLOUD_TEST_REMOTE_HEADER=1');
      return;
    }

    // The host reads the 6-digit pairing code shown on its screen.
    const settingsRes = await fetch(`${BASE_URL}/api/sync/settings`);
    assert.equal(settingsRes.status, 200);
    const pairingCode = (await settingsRes.json()).syncSettings.pairingCode;
    assert.match(pairingCode, /^\d{6}$/);

    // A phone without the confirmation code is rejected...
    const wrongCode = ['000000', '999999'].includes(pairingCode) ? '111111' : '000000';
    const badPair = await remote('/api/pair/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: wrongCode, userId: user2Id, deviceName: 'Pixel-Test-Phone' }),
    });
    assert.equal(badPair.status, 403);
    assert.equal((await badPair.json()).code, 'bad_pair_code');

    // ...and so is any sync request that only spoofs X-User-Id.
    const spoofed = await remote(`/api/sync/manifest?userId=${user2Id}`);
    assert.equal(spoofed.status, 401, 'X-User-Id alone must not authorize remote devices');

    // With the code the phone receives a signed device token.
    const pairRes = await remote('/api/pair/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairingCode, userId: user2Id, deviceName: 'Pixel-Test-Phone' }),
    });
    assert.equal(pairRes.status, 200);
    const pairData = await pairRes.json();
    assert.equal(pairData.ok, true);
    assert.ok(pairData.deviceToken?.startsWith('dt.'), 'pairing must issue a device token');
    const deviceToken = pairData.deviceToken;

    // The token — not a spoofable header — authorizes uploads and manifest reads.
    const bytes = Buffer.from(`paired-phone-probe-${Date.now()}-${Math.random()}`, 'utf8');
    const upRes = await remote('/api/files/upload', {
      method: 'POST',
      headers: {
        'X-Device-Token': deviceToken,
        'X-File-Name': encodeURIComponent('paired-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
        'X-Device-Folder': 'DCIM/Camera',
      },
      body: bytes,
    });
    assert.equal(upRes.status, 201);
    const pairedFile = (await upRes.json()).file;
    assert.equal(pairedFile.ownerId, user2Id, 'the device token decides the owner');

    const pairedManifest = await remote(`/api/sync/manifest?userId=${user2Id}`, {
      headers: { 'X-Device-Token': deviceToken },
    });
    assert.equal(pairedManifest.status, 200);
    assert.ok((await pairedManifest.json()).files.some((f) => f.id === pairedFile.id));

    // Host cleans up the probe file.
    const delRes = await fetch(`${BASE_URL}/api/files/${pairedFile.id}?permanent=true`, {
      method: 'DELETE',
      headers: { 'X-User-Id': user2Id },
    });
    assert.equal(delRes.status, 200);
  });

  await t.test('5. Android APK & Windows EXE build archives export cleanly', async () => {
    const [androidZip, desktopZip] = await Promise.all([
      fetch(`${BASE_URL}/api/android-project.zip`),
      fetch(`${BASE_URL}/api/desktop-project.zip`),
    ]);
    assert.equal(androidZip.status, 200);
    assert.equal(desktopZip.status, 200);
    const aBuf = Buffer.from(await androidZip.arrayBuffer());
    const dBuf = Buffer.from(await desktopZip.arrayBuffer());
    assert.equal(aBuf.slice(0, 2).toString('utf8'), 'PK');
    assert.equal(dBuf.slice(0, 2).toString('utf8'), 'PK');
  });

  await t.test('7. Security: cross-user access and sync folder sandbox are enforced', async () => {
    const bytes = Buffer.from(`security-probe-${Date.now()}-${Math.random()}`, 'utf8');
    const upRes = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': 'usr-1',
        'X-File-Name': encodeURIComponent('security-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
      },
      body: bytes,
    });
    assert.equal(upRes.status, 201);
    const fileId = (await upRes.json()).file.id;

    const [crossContent, crossPatch, crossDelete] = await Promise.all([
      fetch(`${BASE_URL}/api/files/${fileId}/content?userId=${user2Id}`),
      fetch(`${BASE_URL}/api/files/${fileId}?userId=${user2Id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'stolen.jpg' }),
      }),
      fetch(`${BASE_URL}/api/files/${fileId}?userId=${user2Id}`, { method: 'DELETE' }),
    ]);
    assert.equal(crossContent.status, 404, 'content must not leak across users');
    assert.equal(crossPatch.status, 404, 'metadata must not be editable across users');
    assert.equal(crossDelete.status, 404, 'files must not be deletable across users');

    const unknownVault = await fetch(`${BASE_URL}/api/vault?userId=usr-unknown`);
    assert.equal(unknownVault.status, 404);

    const escapeRes = await fetch(`${BASE_URL}/api/users/usr-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncFolderPath: '../../../../hijacked-folder' }),
    });
    assert.equal(escapeRes.status, 400, 'sync folder must stay inside the vault root');

    const delRes = await fetch(`${BASE_URL}/api/files/${fileId}?permanent=true`, {
      method: 'DELETE',
      headers: { 'X-User-Id': 'usr-1' },
    });
    assert.equal(delRes.status, 200);
  });

  await t.test('8. Security: locked content and share links require a valid unlock cookie', async () => {
    const vault = await (await fetch(`${BASE_URL}/api/vault?userId=usr-1`)).json();
    if (vault.hasLockedPin) {
      const clear = await fetch(`${BASE_URL}/api/locked/pin`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPin: '1234' }),
      });
      if (clear.status !== 200) {
        t.skip('locked folder PIN is already set by the user; skipping destructive PIN test');
        return;
      }
    }

    const upRes = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': 'usr-1',
        'X-File-Name': encodeURIComponent('locked-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
      },
      body: Buffer.from(`locked-probe-${Date.now()}`, 'utf8'),
    });
    assert.equal(upRes.status, 201);
    const file = (await upRes.json()).file;

    const lockRes = await fetch(`${BASE_URL}/api/files/${file.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'usr-1' },
      body: JSON.stringify({ locked: true }),
    });
    assert.equal(lockRes.status, 200);

    const setPin = await fetch(`${BASE_URL}/api/locked/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    assert.equal(setPin.status, 200);

    assert.equal((await fetch(`${BASE_URL}/api/files/${file.id}/content?userId=usr-1`)).status, 403);

    const wrongPin = await fetch(`${BASE_URL}/api/locked/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '0000' }),
    });
    assert.equal(wrongPin.status, 403);

    const rightPin = await fetch(`${BASE_URL}/api/locked/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    assert.equal(rightPin.status, 200);
    const lockCookie = (rightPin.headers.getSetCookie?.() || []).find((c) => c.startsWith('lc_locked='));
    assert.ok(lockCookie, 'unlock cookie must be issued');
    assert.equal(
      (await fetch(`${BASE_URL}/api/files/${file.id}/content`, {
        headers: { 'X-User-Id': 'usr-1', Cookie: lockCookie.split(';')[0] },
      })).status,
      200,
    );

    const shareRes = await fetch(`${BASE_URL}/api/files/${file.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'usr-1' },
      body: JSON.stringify({ createShare: true, sharePin: '4321' }),
    });
    assert.equal(shareRes.status, 200);
    const token = (await shareRes.json()).file.shareToken;

    assert.equal((await fetch(`${BASE_URL}/api/share/${token}/content`)).status, 403);
    const shareWrong = await fetch(`${BASE_URL}/api/share/${token}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '0000' }),
    });
    assert.equal(shareWrong.status, 403);
    const shareRight = await fetch(`${BASE_URL}/api/share/${token}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '4321' }),
    });
    assert.equal(shareRight.status, 200);
    const shareCookie = (shareRight.headers.getSetCookie?.() || []).find((c) => c.startsWith('lc_share_'));
    assert.ok(shareCookie, 'share unlock cookie must be issued');
    assert.equal(
      (await fetch(`${BASE_URL}/api/share/${token}/content`, {
        headers: { Cookie: shareCookie.split(';')[0] },
      })).status,
      200,
    );

    const clearPin = await fetch(`${BASE_URL}/api/locked/pin`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPin: '1234' }),
    });
    assert.equal(clearPin.status, 200);

    const delRes = await fetch(`${BASE_URL}/api/files/${file.id}?permanent=true`, {
      method: 'DELETE',
      headers: { 'X-User-Id': 'usr-1' },
    });
    assert.equal(delRes.status, 200);
  });

  await t.test('9. Security: LAN visitors need the web password to read the gallery', async () => {
    if (!REMOTE_MODE) {
      t.skip('requires LOCALCLOUD_TEST_REMOTE_HEADER=1 to simulate LAN clients');
      return;
    }

    const authUpload = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': 'usr-1',
        'X-File-Name': encodeURIComponent('auth-probe.txt'),
        'X-Mime-Type': 'text/plain',
      },
      body: Buffer.from('web auth test'),
    });
    assert.equal(authUpload.status, 201);
    authProbeFileId = (await authUpload.json()).file.id;
    const privateFileId = authProbeFileId;

    // Without a password configured, LAN browsing is closed (not silently public).
    const anonVault = await remote('/api/vault?userId=usr-1');
    assert.equal(anonVault.status, 200);
    const anonBody = await anonVault.json();
    assert.equal(anonBody.authRequired, true);
    assert.equal(anonBody.authHasPassword, false);
    assert.deepEqual(anonBody.files, []);
    assert.equal(anonBody.currentUser.syncFolderPath, '');

    assert.equal((await remote(`/api/files/${privateFileId}/content`)).status, 401);
    assert.equal((await remote('/api/android-project.zip')).status, 401);

    // Enable the web password from the host.
    const setPass = await fetch(`${BASE_URL}/api/session/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-web-pass' }),
    });
    assert.equal(setPass.status, 200);

    const sessionInfo = await (await remote('/api/session')).json();
    assert.equal(sessionInfo.authenticated, false);
    assert.equal(sessionInfo.hasPassword, true);
    assert.equal(sessionInfo.host, false);

    const wrongLogin = await remote('/api/session/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-pass' }),
    });
    assert.equal(wrongLogin.status, 401);

    const login = await remote('/api/session/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-web-pass' }),
    });
    assert.equal(login.status, 200);
    const sessionCookie = (login.headers.getSetCookie?.() || []).find((c) =>
      c.startsWith('lc_session='),
    );
    assert.ok(sessionCookie, 'login must issue a session cookie');
    const cookie = sessionCookie.split(';')[0];

    const authedVault = await remote('/api/vault?userId=usr-1', { headers: { Cookie: cookie } });
    assert.equal(authedVault.status, 200);
    const authedBody = await authedVault.json();
    assert.equal(authedBody.authRequired, undefined);
    assert.ok(authedBody.files.some((f) => f.id === privateFileId));

    // Even authenticated LAN clients stay out of admin/destructive routes.
    const remoteSwitch = await remote('/api/users/switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ userId: user2Id }),
    });
    assert.equal(remoteSwitch.status, 403);

    // Host can still disable the password.
    const clearPass = await fetch(`${BASE_URL}/api/session/password`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'test-web-pass' }),
    });
    assert.equal(clearPass.status, 200);
  });

  await t.test('11. Stories endpoint groups photos with one shared algorithm', async () => {
    // Host requests are trusted; the same payload is what web UI and Android send.
    const now = Date.now();
    const iso = (offsetDays) => new Date(now - offsetDays * 86400000).toISOString();
    const items = [
      { id: 's1', name: 'starred-a.jpg', folder: 'DCIM/Camera', takenAt: iso(1), starred: true },
      { id: 's2', name: 'starred-b.jpg', folder: 'DCIM/Camera', takenAt: iso(2), starred: true },
      { id: 'b1', name: 'beach-sunset.jpg', folder: 'DCIM/Camera', takenAt: iso(3) },
      { id: 'b2', name: 'beach-waves.jpg', folder: 'DCIM/Camera', takenAt: iso(4) },
      { id: 'b3', name: 'море-ночь.jpg', folder: 'DCIM/Camera', takenAt: iso(5) },
      { id: 'r1', name: 'random-1.jpg', folder: 'DCIM/Camera', takenAt: iso(6) },
      { id: 'r2', name: 'random-2.jpg', folder: 'DCIM/Camera', takenAt: iso(7) },
      { id: 'r3', name: 'random-3.jpg', folder: 'DCIM/Camera', takenAt: iso(8) },
    ];
    const res = await fetch(`${BASE_URL}/api/stories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ albums: [{ id: 'alb-x', name: 'Отпуск' }], items }),
    });
    assert.equal(res.status, 200);
    const { stories } = await res.json();
    assert.ok(Array.isArray(stories));
    assert.ok(stories.length > 0, 'stories must be returned');

    const starredStory = stories.find((s) => s.title === 'Избранное');
    assert.ok(starredStory, 'starred items form a story');
    assert.deepEqual(starredStory.itemIds.sort(), ['s1', 's2']);

    const beachStory = stories.find((s) => s.title === 'Море и пляж');
    assert.ok(beachStory, 'theme keywords form a story');
    assert.deepEqual(beachStory.itemIds.sort(), ['b1', 'b2', 'b3']);

    // Each file belongs to at most one story.
    const seen = new Set();
    for (const story of stories) {
      for (const id of story.itemIds) {
        assert.equal(seen.has(id), false, `file ${id} appears in multiple stories`);
        seen.add(id);
      }
      assert.ok(typeof story.subtitle === 'string' && story.subtitle.length > 0);
    }

    if (REMOTE_MODE) {
      const anon = await remote('/api/stories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      assert.equal(anon.status, 401, 'LAN clients need a device token or session');
    }
  });

  await t.test('12. Phone-initiated delete moves synced PC copies to trash', async () => {
    if (!REMOTE_MODE) {
      t.skip('requires LOCALCLOUD_TEST_REMOTE_HEADER=1 to simulate a paired phone');
      return;
    }

    // Host uploads a probe file for user 2; we need its SHA-256.
    const bytes = Buffer.from(`sync-delete-probe-${Date.now()}-${Math.random()}`, 'utf8');
    const expectedSha = crypto.createHash('sha256').update(bytes).digest('hex');
    const upRes = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': user2Id,
        'X-File-Name': encodeURIComponent('sync-delete-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
        'X-Device-Folder': 'DCIM/Camera',
      },
      body: bytes,
    });
    assert.equal(upRes.status, 201);
    const probeFile = (await upRes.json()).file;

    // Pair a fresh device token for user 2.
    const settingsRes = await fetch(`${BASE_URL}/api/sync/settings`);
    const pairingCode = (await settingsRes.json()).syncSettings.pairingCode;
    const pairRes = await remote('/api/pair/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairingCode, userId: user2Id, deviceName: 'Delete-Test-Phone' }),
    });
    assert.equal(pairRes.status, 200);
    const deviceToken = (await pairRes.json()).deviceToken;

    // A spoofed X-User-Id without a token cannot trash anything.
    const spoofed = await remote('/api/sync/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': user2Id },
      body: JSON.stringify({ hashes: [expectedSha] }),
    });
    assert.equal(spoofed.status, 401);

    // With the device token the synced copy moves to the PC trash (recoverable).
    const delRes = await remote('/api/sync/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Token': deviceToken },
      body: JSON.stringify({ hashes: [expectedSha, 'f'.repeat(64)] }),
    });
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).trashed, 1, 'only the matching synced file is trashed');

    const vault = await (await fetch(`${BASE_URL}/api/vault?userId=${user2Id}`)).json();
    const trashedFile = vault.files.find((f) => f.id === probeFile.id);
    assert.ok(trashedFile, 'probe file still listed for the host');
    assert.equal(trashedFile.trashed, true, 'file must be in the trash, not gone');

    // Repeating the request is a no-op (already trashed).
    const again = await remote('/api/sync/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Token': deviceToken },
      body: JSON.stringify({ hashes: [expectedSha] }),
    });
    assert.equal((await again.json()).trashed, 0);

    // Host cleans up permanently.
    const cleanup = await fetch(`${BASE_URL}/api/files/${probeFile.id}?permanent=true`, {
      method: 'DELETE',
      headers: { 'X-User-Id': user2Id },
    });
    assert.equal(cleanup.status, 200);
  });

  await t.test('10. Cleanup test probe file & restore default user state', async () => {
    if (uploadedFileId) {
      const delRes = await fetch(`${BASE_URL}/api/files/${uploadedFileId}?permanent=true`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 200);
    }
    if (collisionFileId) {
      const delRes = await fetch(`${BASE_URL}/api/files/${collisionFileId}?permanent=true`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 200);
    }
    if (authProbeFileId) {
      const delRes = await fetch(`${BASE_URL}/api/files/${authProbeFileId}?permanent=true`, {
        method: 'DELETE',
        headers: { 'X-User-Id': 'usr-1' },
      });
      assert.equal(delRes.status, 200);
    }
    if (originalUser2Folder) {
      await fetch(`${BASE_URL}/api/users/${user2Id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncFolderPath: originalUser2Folder }),
      });
    }
    if (customUser2Folder) {
      await fs.rm(customUser2Folder, { recursive: true, force: true });
    }
    await fetch(`${BASE_URL}/api/users/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'usr-1' }),
    });
  });
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

test('LocalCloud Multi-User Sync, Folder Switching & Network Discovery', async (t) => {
  let uploadedFileId = null;
  let originalMariaFolder = null;

  await t.test('1. Handshake identifies localcloud Wi-Fi sync v2 & mDNS service', async () => {
    const res = await fetch(`${BASE_URL}/api/sync/handshake`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.service, 'localcloud');
    assert.equal(data.protocol, 'wifi-sync-v2');
    assert.equal(data.mdnsService, '_localcloud._tcp.local.');
  });

  await t.test('2. Switching users isolates galleries and per-user sync folders', async () => {
    const [res1, res2] = await Promise.all([
      fetch(`${BASE_URL}/api/vault?userId=usr-1`),
      fetch(`${BASE_URL}/api/vault?userId=usr-2`),
    ]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);

    const vault1 = await res1.json();
    const vault2 = await res2.json();

    assert.equal(vault1.activeUserId, 'usr-1');
    assert.equal(vault2.activeUserId, 'usr-2');
    assert.notEqual(vault1.currentUser.syncFolderPath, vault2.currentUser.syncFolderPath);

    const ids1 = new Set(vault1.files.map((f) => f.id));
    const ids2 = new Set(vault2.files.map((f) => f.id));
    assert.ok(ids1.size > 0, 'User 1 should have gallery items');
    assert.ok(ids2.size > 0, 'User 2 should have gallery items');
    for (const id of ids2) {
      assert.equal(ids1.has(id), false, 'Gallery files must be isolated per user');
    }

    originalMariaFolder = vault2.currentUser.syncFolderPath;
    const customFolder = `${originalMariaFolder}-custom`;
    const patchRes = await fetch(`${BASE_URL}/api/users/usr-2`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncFolderPath: customFolder }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.user.syncFolderPath, customFolder);

    const switchRes = await fetch(`${BASE_URL}/api/users/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'usr-2' }),
    });
    assert.equal(switchRes.status, 200);
    const switched = await switchRes.json();
    assert.equal(switched.activeUserId, 'usr-2');
  });

  await t.test('3. Mobile uploads photo to User 2 vault with SHA-256 deduplication & isolation', async () => {
    const sampleBytes = Buffer.from(`localcloud-sync-test-${Date.now()}-${Math.random()}`, 'utf8');
    const expectedSha = crypto.createHash('sha256').update(sampleBytes).digest('hex');

    const res = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': 'usr-2',
        'X-File-Name': encodeURIComponent('sync-e2e-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
        'X-Device-Folder': 'DCIM/Camera',
        'X-Sync-Origin': 'mobile',
      },
      body: sampleBytes,
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.ok(body.file?.id);
    assert.equal(body.file.ownerId, 'usr-2');
    assert.equal(body.file.sha256, expectedSha);
    assert.equal(body.file.syncState, 'synced');
    uploadedFileId = body.file.id;

    // Identical bytes trigger SHA-256 deduplication within User 2
    const dupRes = await fetch(`${BASE_URL}/api/files/upload`, {
      method: 'POST',
      headers: {
        'X-User-Id': 'usr-2',
        'X-File-Name': encodeURIComponent('sync-e2e-probe.jpg'),
        'X-Mime-Type': 'image/jpeg',
        'X-Device-Folder': 'DCIM/Camera',
        'X-Sync-Origin': 'mobile',
      },
      body: sampleBytes,
    });
    assert.equal(dupRes.status, 200);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.deduplicated, true);
    assert.equal(dupBody.file.id, uploadedFileId);

    // Must appear in User 2 manifest, NOT User 1 manifest
    const [m2Res, m1Res] = await Promise.all([
      fetch(`${BASE_URL}/api/sync/manifest?userId=usr-2`),
      fetch(`${BASE_URL}/api/sync/manifest?userId=usr-1`),
    ]);
    const m2 = await m2Res.json();
    const m1 = await m1Res.json();
    assert.ok(m2.files.some((f) => f.id === uploadedFileId));
    assert.equal(m1.files.some((f) => f.id === uploadedFileId), false);

    const contentRes = await fetch(`${BASE_URL}/api/files/${uploadedFileId}/content`);
    assert.equal(contentRes.status, 200);
    const downloadedBuf = Buffer.from(await contentRes.arrayBuffer());
    const downloadedSha = crypto.createHash('sha256').update(downloadedBuf).digest('hex');
    assert.equal(downloadedSha, expectedSha);
  });

  await t.test('4. Active network device discovery & QR pairing check-in', async () => {
    const pingRes = await fetch(`${BASE_URL}/api/pair/ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'usr-2', deviceName: 'Pixel-Test-Phone' }),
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
      fetch(`${BASE_URL}/api/files/${fileId}/content?userId=usr-2`),
      fetch(`${BASE_URL}/api/files/${fileId}?userId=usr-2`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'stolen.jpg' }),
      }),
      fetch(`${BASE_URL}/api/files/${fileId}?userId=usr-2`, { method: 'DELETE' }),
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
    const remote = (path, init = {}) => {
      const headers = { ...(init.headers || {}), 'X-Test-Remote-Addr': '192.168.1.99' };
      return fetch(`${BASE_URL}${path}`, { ...init, headers });
    };

    const hostVault = await (await fetch(`${BASE_URL}/api/vault?userId=usr-1`)).json();
    const privateFileId = hostVault.files[0]?.id;
    assert.ok(privateFileId, 'host gallery must have at least one file');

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
      body: JSON.stringify({ userId: 'usr-2' }),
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

  await t.test('10. Cleanup test probe file & restore default user state', async () => {
    if (uploadedFileId) {
      const delRes = await fetch(`${BASE_URL}/api/files/${uploadedFileId}?permanent=true`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 200);
    }
    if (originalMariaFolder) {
      await fetch(`${BASE_URL}/api/users/usr-2`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncFolderPath: originalMariaFolder }),
      });
    }
    await fetch(`${BASE_URL}/api/users/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'usr-1' }),
    });
  });
});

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

  await t.test('6. Cleanup test probe file & restore default user state', async () => {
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

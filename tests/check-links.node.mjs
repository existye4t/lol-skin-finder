import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { skinSourceBaseUrl, skinSourceRepo } from '../src/skin-source.js';

test('standalone link checks verify the manifest revision even when the source branch has advanced', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'check-skin-links-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  process.env.SKIN_SYNC_DATA_DIR = directory;

  const revision = 'a'.repeat(40);
  const path = 'skins/Ahri/Test.fantome';
  const blobSha = 'b'.repeat(40);
  const manifest = {
    sourceRevision: revision,
    sourceRepo: skinSourceRepo,
    baseUrl: skinSourceBaseUrl(revision),
    entries: {
      'skins:1': { c: 'skins', id: 1, path, blobSha, bytes: 100, enabled: true, status: 'enabled' },
      'skins:2': { c: 'skins', id: 2, path: 'skins/Ahri/New.fantome', blobSha, bytes: 100, enabled: true, status: 'enabled' }
    }
  };
  await writeFile(join(directory, 'fantome-manifest.json'), JSON.stringify(manifest));

  const roots = ['skins', 'PBE', 'rainbow', 'classic'].map((path, index) => ({
    path, type: 'tree', sha: String(index + 1).repeat(40)
  }));
  const sampled = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const pathname = new URL(url).pathname;
    if (options.method === 'HEAD') {
      sampled.push(pathname);
      return new Response(null, { status: 200 });
    }
    if (pathname.endsWith('/git/trees/' + revision)) return Response.json({ truncated: false, tree: roots });
    const entry = roots.find(item => pathname.endsWith('/git/trees/' + item.sha));
    if (!entry) return new Response(null, { status: 400 });
    return Response.json({ truncated: false, tree: [
      { path: 'Ahri/Test.fantome', type: 'blob', sha: blobSha, size: 100 },
      { path: 'Ahri/New.fantome', type: 'blob', sha: blobSha, size: 100 }
    ] });
  });

  const { checkLinks } = await import('../scripts/check-links.mjs');
  assert.deepEqual(await checkLinks({ sampleSize: 0 }), { active: 2, sampled: 0 });
  await assert.rejects(checkLinks({ snapshot: { revision: 'c'.repeat(40) }, sampleSize: 0 }),
    /does not match the manifest revision/);
  const { verifyCollections } = await import('../scripts/verify-collections.mjs');
  await assert.rejects(verifyCollections({ snapshot: { revision: 'c'.repeat(40) }, sampleSize: 0 }),
    /does not match the manifest revision/);
  await writeFile(join(directory, 'sync-report.json'), JSON.stringify({ addedSample: ['skins:2'] }));
  t.mock.method(Math, 'random', () => 0.99);
  await checkLinks({ newOnly: true, sampleSize: 1 });
  assert.deepEqual(sampled, [new URL('skins/Ahri/New.fantome', manifest.baseUrl).pathname]);
});

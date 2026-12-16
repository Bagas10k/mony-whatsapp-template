const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { control } = require('./control');

function fixture(t, limit = 6) {
  const root = fs.mkdtempSync(join(tmpdir(), 'mony-control-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(join(root, 'memories'));
  fs.writeFileSync(join(root, 'memories', 'USER.md'), 'alpha\n§\nbeta');
  fs.writeFileSync(join(root, 'SOUL.md'), 'old');
  return control({root, home: root, limit});
}

test('asset quota, deduplication, persistent bytes and explicit deletion', async t => {
  const c = fixture(t);
  const media = {mimetype:'text/plain',data:Buffer.from('test').toString('base64'),filename:'note.txt'};
  const id = c.archive(media, 'one');
  assert.equal(c.archive(media, 'one'), id);
  assert.throws(() => c.archive(media, 'two'), /penuh/);
  assert.equal(c.snapshot().used, 4);
  assert.equal(fs.readFileSync(c.asset(id).file, 'utf8'), 'test');
  assert.equal(c.asset('../settings.json'), null);
  await c.mutate({action:'deleteAsset',id});
  assert.equal(c.asset(id), null);
  assert.equal(c.snapshot().used, 0);
});

test('save mindset with revision and accurately delete one memory', async t => {
  const c = fixture(t);
  const first = c.snapshot();
  await c.mutate({action:'saveSoul',value:'new',version:first.soulVersion});
  assert.equal(c.snapshot().soul, 'new');
  await assert.rejects(c.mutate({action:'saveSoul',value:'stale',version:first.soulVersion}), {status:409});
  const group = first.notes.find(g => g.name === 'USER');
  await c.mutate({action:'deleteMemory',name:'USER',index:0,version:group.version});
  assert.deepEqual(c.snapshot().notes.find(g => g.name === 'USER').entries, ['beta']);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { createDeviceLabelsHandler } = require('../server/business-device-labels');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const migration = readFileSync('supabase/migrations/202612010002_business_device_labels.sql', 'utf8');
let pg;
test.before(async () => {
  pg = await PGlite.create();
  await pg.exec(`create role anon; create role authenticated; create role service_role;
    create table businesses(id uuid primary key);
    create table devices(device_id text primary key, business_id uuid);
    create table photo_downloads(gallery_business_id uuid, gallery_device_id text, cleanup_after timestamptz);
    insert into businesses values ('${A}'),('${B}');
    insert into devices values ('booth-a','${A}'),('booth-b','${B}');
    insert into photo_downloads values ('${A}','historical',now()+interval '1 day'),
      ('${A}','expired',now()-interval '1 day');`);
  await pg.exec(migration);
  await pg.exec(migration);
});
test.after(async () => pg?.close());
async function rpc(name, args) {
  const result = await pg.query(`select ${name}(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(',')}) result`, Object.values(args));
  return { data: result.rows[0].result };
}
async function call({ business = { id: A, status: 'active' }, method = 'GET', body, contentType = 'application/json' } = {}) {
  let result;
  const handler = createDeviceLabelsHandler({ createClient: () => ({ rpc }), authenticate: async () => business ? { business } : null });
  const response = { statusCode: 200, setHeader() {}, end(text) { result = { code: this.statusCode, body: JSON.parse(text) }; } };
  await handler({ method, body, headers: { 'content-type': contentType } }, response);
  return result;
}
test('labels persist per business, edit and clear without changing device identities', async () => {
  const saved = await call({ method: 'POST', body: { deviceId: 'booth-a', label: ' Main Booth ' , businessId: B } });
  assert.equal(saved.code, 200);
  assert.deepEqual(saved.body.labels, { 'booth-a': 'Main Booth' });
  assert.deepEqual((await call()).body.labels, saved.body.labels);
  assert.deepEqual((await call({ business: { id: B, status: 'active' } })).body.labels, {});
  assert.equal((await call({ method: 'POST', body: { deviceId: 'booth-b', label: 'Other' } })).code, 403);
  await pg.exec(`update devices set business_id='${B}' where device_id='booth-a'`);
  assert.deepEqual((await call({ business: { id: B, status: 'active' } })).body.labels, {});
  assert.equal((await call({ method: 'POST', body: { deviceId: 'booth-a', label: 'No longer mine' } })).code, 403);
  await pg.exec(`update devices set business_id='${A}' where device_id='booth-a'`);
  assert.equal((await call({ method: 'POST', body: { deviceId: 'booth-a', label: 'Event Booth' } })).body.labels['booth-a'], 'Event Booth');
  assert.deepEqual((await call({ method: 'POST', body: { deviceId: 'booth-a', label: '' } })).body.labels, {});
  assert.deepEqual((await pg.query('select * from devices order by device_id')).rows, [{ device_id: 'booth-a', business_id: A }, { device_id: 'booth-b', business_id: B }]);
});
test('historical gallery devices can be named, expired and unknown devices cannot', async () => {
  assert.equal((await call({ method: 'POST', body: { deviceId: 'historical', label: 'Old Booth' } })).code, 200);
  for (const deviceId of ['expired', 'unknown']) assert.equal((await call({ method: 'POST', body: { deviceId, label: 'Test' } })).code, 403);
});
test('authentication, active account, method and label validation are required', async () => {
  assert.equal((await call({ business: null })).code, 401);
  assert.equal((await call({ business: { id: A, status: 'suspended' } })).code, 403);
  assert.equal((await call({ method: 'DELETE' })).code, 405);
  assert.equal((await call({ method: 'POST', contentType: 'text/plain' })).code, 415);
  for (const label of ['x'.repeat(81), 'line\nbreak', null]) {
    assert.equal((await call({ method: 'POST', body: { deviceId: 'booth-a', label } })).code, 400);
  }
});
test('migration is mirrored and public roles cannot read or mutate labels', async () => {
  assert.ok(readFileSync('supabase/one_time_supabase_setup.sql', 'utf8').replace(/\r/g, '').includes(migration.replace(/\r/g, '')));
  for (const role of ['anon', 'authenticated']) {
    const result = await pg.query(`select has_function_privilege('${role}','business_gallery_device_labels(uuid,text,text)','execute') rpc,
      has_table_privilege('${role}','business_device_labels','select') readable,
      has_table_privilege('${role}','business_device_labels','insert') writable`);
    assert.deepEqual(result.rows[0], { rpc: false, readable: false, writable: false });
  }
});

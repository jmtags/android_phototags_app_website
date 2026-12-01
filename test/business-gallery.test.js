const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { createGalleryHandler, galleryParams } = require('../server/business-gallery');
const { createUploadHandler } = require('../api/upload');
const { tokenHash } = require('../server/_device-payments');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const FILE = '33333333-3333-4333-8333-333333333333';
let pg;
const migration = readFileSync('supabase/migrations/202611300001_business_photo_gallery.sql', 'utf8');
const watchMigration = readFileSync('supabase/migrations/202612010001_business_gallery_watch.sql', 'utf8');
test.before(async () => {
  pg = await PGlite.create();
  await pg.exec(`create role anon; create role authenticated; create role service_role;
    create schema storage; create table storage.objects(bucket_id text, name text, created_at timestamptz default now());
    create table businesses(id uuid primary key);
    create table devices(device_id text primary key, business_id uuid);
    create table photo_downloads(id uuid primary key default gen_random_uuid(), code text,
      file_path text, created_at timestamptz default now(), cleanup_after timestamptz);
    insert into businesses values ('${A}'), ('${B}');
    insert into devices values ('booth-a','${A}'), ('booth-b','${B}');`);
  await pg.exec(migration);
  await pg.exec(migration);
  await pg.exec(watchMigration);
  await pg.exec(watchMigration);
  await pg.exec(`insert into photo_downloads (id, code, file_path, created_at, cleanup_after, gallery_business_id, gallery_device_id)
    values ('${FILE}', 'layout', 'captures/layout.jpg', now(), now()+interval '7 days', '${A}', 'booth-a'),
      (gen_random_uuid(), 'expired', 'captures/expired.jpg', now()-interval '8 days', now()-interval '1 day', '${A}', 'booth-a'),
      (gen_random_uuid(), 'pending', 'captures/pending.jpg', now(), now()+interval '7 days', '${A}', 'booth-a'),
      (gen_random_uuid(), 'other', 'captures/other.jpg', now(), now()+interval '7 days', '${B}', 'booth-b'),
      (gen_random_uuid(), 'anonymous', 'captures/anonymous.jpg', now(), now()+interval '1 day', null, null);
    insert into storage.objects values ('photobooth-downloads','captures/layout.jpg'), ('photobooth-downloads','captures/expired.jpg'),
      ('photobooth-downloads','captures/other.jpg'), ('photobooth-downloads','captures/anonymous.jpg');`);
});
test.after(async () => pg?.close());

async function report(params) {
  const defaults = { p_business_id: A, p_device_id: 'booth-a', p_day: null, p_page: 1, p_ascending: false, p_file_id: null };
  const args = { ...defaults, ...params };
  const result = await pg.query(`select business_photo_gallery(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(',')}) result`, Object.values(args));
  return result.rows[0].result;
}
async function call(handler, { url = '/', method = 'GET', body, headers = {} } = {}) {
  let result;
  const response = { statusCode: 200, setHeader() {}, end(text) { result = { code: this.statusCode, body: JSON.parse(text) }; } };
  await handler({ url, method, body, headers }, response);
  return result;
}

test('SQL scopes ownership and excludes expired, anonymous and unfinished uploads', async () => {
  const result = await report({});
  assert.deepEqual(result.devices, ['booth-a']);
  assert.equal(result.days.length, 1);
  assert.equal(result.days[0].count, 1);
  const files = await report({ p_day: result.days[0].date });
  assert.equal(files.total, 1);
  assert.equal(files.files[0].id, FILE);
  assert.equal((await report({ p_business_id: B, p_file_id: FILE })).selected, null);
  assert.equal((await report({ p_device_id: 'booth-b' })).days.length, 0);
  // Re-pairing cannot transfer existing business photos to the new owner.
  await pg.exec(`update devices set business_id = '${B}' where device_id = 'booth-a'`);
  assert.equal((await report({ p_business_id: B, p_device_id: 'booth-a' })).days.length, 0);
  assert.equal((await report({ p_file_id: FILE })).selected.id, FILE);
});

test('SQL uses Manila date folders, stable time ordering and bounded pagination', async () => {
  await pg.exec(`insert into photo_downloads(code,file_path,created_at,cleanup_after,gallery_business_id,gallery_device_id)
    select 'page-'||n, 'captures/page-'||n||'.jpg', date_trunc('day', now())-interval '1 day'+interval '4 hours'+n*interval '1 second',
      now()+interval '6 days','${A}','many' from generate_series(1,26) n;
    insert into storage.objects select 'photobooth-downloads','captures/page-'||n||'.jpg' from generate_series(1,26) n;`);
  const folders = await report({ p_device_id: 'many' });
  const day = folders.days[0].date;
  const first = await report({ p_device_id: 'many', p_day: day });
  const second = await report({ p_device_id: 'many', p_day: day, p_page: 2 });
  assert.equal(first.total, 26); assert.equal(first.files.length, 24); assert.equal(second.files.length, 2);
  assert.equal(first.files[0].name, 'page-26.jpg');
  assert.equal((await report({ p_device_id: 'many', p_day: day, p_ascending: true })).files[0].name, 'page-1.jpg');
  const expected = (await pg.query(`select (now() at time zone 'Asia/Manila')::date::text as folder_date`)).rows[0].folder_date;
  assert.equal((await report({})).days[0].date, expected);
  assert.ok(readFileSync('supabase/one_time_supabase_setup.sql', 'utf8').replace(/\r/g, '').includes(migration.replace(/\r/g, '')));
  const permissions = await pg.query(`select has_function_privilege('anon', 'business_photo_gallery(uuid,text,date,integer,boolean,uuid)', 'execute') allowed`);
  assert.equal(permissions.rows[0].allowed, false);
});

test('Manila midnight assigns layouts to the correct adjacent folders', async () => {
  await pg.exec(`insert into photo_downloads(code,file_path,created_at,cleanup_after,gallery_business_id,gallery_device_id)
    values ('before','captures/before.jpg','2026-11-29T15:59:59Z',now()+interval '1 day','${A}','boundary'),
      ('after','captures/after.jpg','2026-11-29T16:00:00Z',now()+interval '1 day','${A}','boundary');
    insert into storage.objects values ('photobooth-downloads','captures/before.jpg'), ('photobooth-downloads','captures/after.jpg');`);
  const result = await report({ p_device_id: 'boundary' });
  assert.deepEqual(result.days, [{ date: '2026-11-30', count: 1 }, { date: '2026-11-29', count: 1 }]);
});

test('preview signing never outlives the retention deadline', async () => {
  let signedSeconds;
  const db = { rpc: async () => ({ data: { selected: { id: FILE, filePath: 'owned.jpg', expiresAt: '2026-12-01T00:00:30Z' } } }),
    storage: { from: () => ({ createSignedUrl: async (_, seconds) => { signedSeconds = seconds; return { data: { signedUrl: 'https://storage.test/owned' } }; } }) } };
  const handler = createGalleryHandler({ createClient: () => db, authenticate: async () => ({ business: { id: A, status: 'active' } }),
    now: () => Date.parse('2026-12-01T00:00:00Z') });
  assert.equal((await call(handler, { url: `/?fileId=${FILE}` })).code, 200);
  assert.equal(signedSeconds, 30);
});

test('thumbnail signing is bounded to page IDs and authenticated ownership, with retention-capped URLs', async () => {
  const queries = [];
  let signingFails = false;
  const db = {
    rpc: async () => ({ data: { files: [{ id: FILE, name: 'layout.jpg' }], selected: null } }),
    from(table) {
      assert.equal(table, 'photo_downloads');
      return { select() { return this; }, eq(key, value) { queries.push([key, value]); return this; },
        in(key, value) { queries.push([key, value]); return this; },
        async gt(key, value) {
          queries.push([key, value]);
          return { data: [{ id: FILE, file_path: 'owned.jpg', cleanup_after: '2026-12-01T00:00:30Z' }] };
        } };
    },
    storage: { from: () => ({ createSignedUrls: async (paths, seconds) => {
      assert.deepEqual(paths, ['owned.jpg']); assert.equal(seconds, 30);
      return signingFails ? { error: new Error('Storage unavailable') }
        : { data: [{ path: 'owned.jpg', signedUrl: 'https://storage.test/thumbnail' }] };
    } }) }
  };
  const handler = createGalleryHandler({ createClient: () => db, authenticate: async () => ({ business: { id: A, status: 'active' } }),
    now: () => Date.parse('2026-12-01T00:00:00Z') });
  const result = await call(handler, { url: `/?businessId=${B}&filePath=foreign.jpg` });
  assert.equal(result.code, 200);
  assert.deepEqual(queries, [['gallery_business_id', A], ['id', [FILE]], ['cleanup_after', '2026-12-01T00:00:00.000Z']]);
  assert.equal(result.body.files[0].thumbnailUrl, 'https://storage.test/thumbnail');
  assert.equal(JSON.stringify(result.body).includes('owned.jpg'), false);
  signingFails = true;
  const fallback = await call(handler);
  assert.equal(fallback.code, 200); assert.equal(fallback.body.files[0].thumbnailUrl, undefined);
});

test('handler requires an active business session and signs only owned paths', async () => {
  let auth = null;
  const paths = [];
  const db = { rpc: async (_, params) => ({ data: await report(params) }), storage: { from: () => ({ createSignedUrl: async (path, ttl) => {
    paths.push({ path, ttl }); return { data: { signedUrl: 'https://storage.test/private' } };
  } }) } };
  const handler = createGalleryHandler({ createClient: () => db, authenticate: async () => auth });
  assert.equal((await call(handler)).code, 401);
  auth = { business: { id: A, status: 'disabled' } };
  assert.equal((await call(handler)).code, 403);
  auth.business.status = 'active';
  const own = await call(handler, { url: `/?businessId=${B}&fileId=${FILE}&filePath=evil` });
  assert.equal(own.code, 200); assert.equal(own.body.selected, undefined);
  assert.deepEqual(paths, [{ path: 'captures/layout.jpg', ttl: 300 }]);
  auth.business.id = B;
  assert.equal((await call(handler, { url: `/?fileId=${FILE}` })).code, 404);
  assert.equal(paths.length, 1);
  assert.equal((await call(handler, { method: 'POST' })).code, 405);
});

test('filters reject malformed dates, UUIDs, sort orders and unbounded pages', () => {
  for (const query of ['day=2026-02-30','day=bad','fileId=../../private','sort=oops','page=-1','page=1000001']) {
    assert.throws(() => galleryParams(new URLSearchParams(query), A));
  }
});

test('live latest resolves the newest folder and page on each refresh instead of retaining stale date/sort filters', async () => {
  await pg.exec(`insert into photo_downloads(code,file_path,created_at,cleanup_after,gallery_business_id,gallery_device_id)
    select 'latest-'||n,'captures/latest-'||n||'.jpg','2026-12-01T01:00:00Z'::timestamptz+n*interval '1 second',
      now()+interval '1 day','${A}','latest' from generate_series(1,26) n;
    insert into storage.objects(bucket_id,name) select 'photobooth-downloads','captures/latest-'||n||'.jpg' from generate_series(1,26) n;`);
  const handler = createGalleryHandler({ createClient: () => ({
    rpc: async (_, params) => ({ data: await report(params) }),
    from: () => ({ select() { return this; }, eq() { return this; }, in() { return this; }, async gt() { return { data: [] }; } })
  }), authenticate: async () => ({ business: { id: A, status: 'active' } }) });
  const url = '/?latest=1&deviceId=latest&day=2026-11-30&page=2&sort=oldest';
  const first = await call(handler, { url });
  assert.equal(first.code, 200); assert.equal(first.body.latest, true);
  assert.equal(first.body.day, '2026-12-01'); assert.equal(first.body.page, 1);
  assert.equal(first.body.files[0].name, 'latest-26.jpg');
  await pg.exec(`insert into photo_downloads(code,file_path,created_at,cleanup_after,gallery_business_id,gallery_device_id)
    values ('latest-27','captures/latest-27.jpg','2026-12-01T01:01:00Z',now()+interval '1 day','${A}','latest');
    insert into storage.objects(bucket_id,name) values ('photobooth-downloads','captures/latest-27.jpg');`);
  assert.equal((await call(handler, { url })).body.files[0].name, 'latest-27.jpg');
  await pg.exec(`insert into photo_downloads(code,file_path,created_at,cleanup_after,gallery_business_id,gallery_device_id)
    values ('latest-midnight','captures/latest-midnight.jpg','2026-12-01T16:00:00Z',now()+interval '1 day','${A}','latest');
    insert into storage.objects(bucket_id,name) values ('photobooth-downloads','captures/latest-midnight.jpg');`);
  const midnight = await call(handler, { url });
  assert.equal(midnight.body.day, '2026-12-02'); assert.equal(midnight.body.files[0].name, 'latest-midnight.jpg');
  const historical = await call(handler, { url: '/?deviceId=latest&day=2026-12-01&page=2&sort=oldest' });
  assert.equal(historical.body.latest, false); assert.equal(historical.body.day, '2026-12-01'); assert.equal(historical.body.page, 2);
});

async function watchReport(params = {}) {
  const args = { p_business_id: A, p_device_id: 'watch', p_after: null,
    p_after_id: '00000000-0000-0000-0000-000000000000', ...params };
  const result = await pg.query(`select business_photo_gallery_watch(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(',')}) result`, Object.values(args));
  return result.rows[0].result;
}

test('watch skips historical files on enable, scopes ownership, and drains tied timestamps without duplicates', async () => {
  await pg.exec(`insert into photo_downloads(code,file_path,created_at,cleanup_after,gallery_business_id,gallery_device_id)
    select 'watch-'||n,'captures/watch-'||n||'.jpg','2026-11-01Z',now()+interval '1 day','${A}','watch' from generate_series(1,27) n;
    insert into storage.objects select 'photobooth-downloads','captures/watch-'||n||'.jpg',
      case when n=27 then '2026-11-30T16:00:00.123457Z'::timestamptz else '2026-11-30T16:00:00.123456Z'::timestamptz end from generate_series(1,27) n;`);
  const initial = await watchReport();
  assert.deepEqual(initial.files, []); assert.ok(initial.cursor.after);
  await pg.exec(`insert into photo_downloads(code,file_path,created_at,cleanup_after,gallery_business_id,gallery_device_id)
    values ('watch-pending','captures/watch-pending.jpg','2026-11-01Z',now()+interval '1 day','${A}','watch'),
      ('watch-expired','captures/watch-expired.jpg','2026-11-01Z',now()-interval '1 second','${A}','watch');
    insert into storage.objects values ('photobooth-downloads','captures/watch-expired.jpg','2026-11-30T16:00:00.123458Z');`);
  const first = await watchReport({ p_after: '2026-11-30T16:00:00Z' });
  assert.equal(first.files.length, 24);
  const second = await watchReport({ p_after: first.cursor.after, p_after_id: first.cursor.afterId });
  assert.equal(second.files.length, 3);
  assert.equal(new Set([...first.files, ...second.files].map(file => file.id)).size, 27);
  assert.equal(second.files[2].name, 'watch-27.jpg');
  const empty = await watchReport({ p_after: second.cursor.after, p_after_id: second.cursor.afterId });
  assert.deepEqual(empty.files, []); assert.deepEqual(empty.cursor, second.cursor);
  // The metadata row can predate the cursor; completion time determines arrival.
  await pg.exec(`insert into storage.objects values ('photobooth-downloads','captures/watch-pending.jpg','2026-11-30T16:00:00.123459Z')`);
  const completed = await watchReport({ p_after: second.cursor.after, p_after_id: second.cursor.afterId });
  assert.deepEqual(completed.files.map(file => file.name), ['watch-pending.jpg']);
  assert.deepEqual((await watchReport({ p_business_id: B, p_after: '2026-11-30T16:00:00Z' })).files, []);
  assert.deepEqual((await watchReport({ p_device_id: 'another-device', p_after: '2026-11-30T16:00:00Z' })).files, []);
  const permissions = await pg.query(`select has_function_privilege('anon', 'business_photo_gallery_watch(uuid,text,timestamptz,uuid)', 'execute') allowed`);
  assert.equal(permissions.rows[0].allowed, false);
  assert.ok(readFileSync('supabase/one_time_supabase_setup.sql', 'utf8').replace(/\r/g, '').includes(watchMigration.replace(/\r/g, '')));
});

test('watch endpoint uses the session business, validates cursors and keeps microsecond precision', async () => {
  let received;
  const handler = createGalleryHandler({ createClient: () => ({ rpc: async (name, params) => {
    assert.equal(name, 'business_photo_gallery_watch'); received = params;
    return { data: await watchReport(params) };
  } }), authenticate: async () => ({ business: { id: A, status: 'active' } }) });
  const result = await call(handler, { url: `/?watch=1&deviceId=watch&businessId=${B}&after=2026-11-30T16:00:00.123456Z` });
  assert.equal(result.code, 200); assert.equal(received.p_business_id, A);
  assert.equal(received.p_after, '2026-11-30T16:00:00.123456Z');
  for (const url of ['/?watch=1', '/?watch=1&deviceId=watch&after=bad', '/?watch=1&deviceId=watch&afterId=bad']) {
    assert.equal((await call(handler, { url })).code, 400);
  }
});

test('authenticated upload snapshots server-owned business and retains seven days, with QR expiry unchanged', async () => {
  const rows = [];
  const db = { from: table => table === 'devices' ? { select() { return this; }, eq() { return this; }, async maybeSingle() {
    return { data: { device_id: 'booth-a', business_id: A, payment_token_hash: tokenHash('valid-token'), businesses: { status: 'active' } } };
  } } : { async insert(row) { rows.push(row); return {}; } }, storage: { from: () => ({ async createSignedUploadUrl() { return { data: { signedUrl: 'https://storage.test/put', token: 'signed-token' } }; } }) } };
  const handler = createUploadHandler({ createSupabaseClient: () => db, getNow: () => new Date('2026-11-30T00:00:00Z'), rateLimit: () => ({ allowed: true }) });
  const request = { method: 'POST', body: { contentType: 'image/jpeg', deviceId: 'booth-a', businessId: B }, headers: { authorization: 'Bearer valid-token' } };
  const response = await call(handler, request);
  assert.equal(response.code, 201);
  assert.equal(rows[0].gallery_business_id, A); assert.equal(rows[0].gallery_device_id, 'booth-a');
  assert.equal(response.body.cleanupAfter, '2026-12-07T00:00:00.000Z');
  assert.equal(response.body.expiresAt, '2026-11-30T00:30:00.000Z');
  assert.equal((await call(handler, { ...request, headers: { authorization: 'Bearer invalid' } })).code, 401);
  assert.equal(rows.length, 1);
  const anonymous = await call(handler, { method: 'POST', body: { contentType: 'image/jpeg' } });
  assert.equal(anonymous.body.cleanupAfter, '2026-12-01T00:00:00.000Z');
  assert.equal(rows[1].gallery_business_id, undefined);
});

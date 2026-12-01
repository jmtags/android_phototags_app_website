const test = require('node:test');
const assert = require('node:assert/strict');

test('auto print skips initial history, deduplicates arrivals and waits for each dialog before the next', async () => {
  const { runGalleryAutoPrint } = await import('../src/gallery-auto-print.mjs');
  const controller = new AbortController();
  const printed = []; const fetched = []; const arrivals = [];
  let polls = 0; let dialogOpen = false;
  await runGalleryAutoPrint({ deviceId: 'booth', popup: { closed: false }, signal: controller.signal,
    pollMs: 0, onStatus() {}, onArrivals: n => arrivals.push(n),
    request: async url => {
      assert.equal(dialogOpen, false);
      const params = new URL(url, 'https://test.local').searchParams;
      assert.equal(params.get('deviceId'), 'booth');
      polls++;
      if (polls === 1) assert.equal(params.has('after'), false);
      else assert.equal(params.get('after'), 'cursor-' + (polls - 1));
      const files = polls === 1 ? [{ id: 'old', name: 'old.jpg' }] : polls === 2
        ? [{ id: 'one', name: 'one.jpg' }, { id: 'one', name: 'one.jpg' }, { id: 'two', name: 'two.jpg' }]
        : [{ id: 'one', name: 'one.jpg' }, { id: 'three', name: 'three.jpg' }];
      return { ok: true, json: async () => ({ ok: true, files, cursor: { after: 'cursor-' + polls, afterId: String(polls) } }) };
    }, fetchImage: async id => { assert.equal(dialogOpen, false); fetched.push(id); return id; },
    printImage: async (_, blob, name, options) => {
      assert.equal(options.keepOpen, true); assert.equal(options.signal, controller.signal);
      assert.equal(dialogOpen, false); dialogOpen = true;
      await new Promise(resolve => setTimeout(resolve, 5));
      printed.push(name); dialogOpen = false;
      if (blob === 'three') controller.abort();
    } });
  assert.deepEqual(printed, ['one.jpg', 'two.jpg', 'three.jpg']);
  assert.deepEqual(fetched, ['one', 'two', 'three']); assert.deepEqual(arrivals, [2, 1]);
});

test('turning off during image preparation never opens a print dialog', async () => {
  const { runGalleryAutoPrint } = await import('../src/gallery-auto-print.mjs');
  const controller = new AbortController(); let polls = 0; let printed = false;
  await runGalleryAutoPrint({ deviceId: 'booth', popup: { closed: false }, signal: controller.signal,
    pollMs: 0, onStatus() {}, onArrivals() {},
    request: async () => ({ ok: true, json: async () => ({ ok: true, cursor: { after: String(++polls) }, files: polls === 1 ? [] : [{ id: 'new', name: 'new.jpg' }] }) }),
    fetchImage: async () => { controller.abort(); return 'image'; }, printImage: async () => { printed = true; } });
  assert.equal(printed, false);
});

test('ambiguous print failures stop the queue without retrying or printing later jobs', async () => {
  const { runGalleryAutoPrint } = await import('../src/gallery-auto-print.mjs');
  let polls = 0; const attempted = [];
  await assert.rejects(runGalleryAutoPrint({ deviceId: 'booth', popup: { closed: false }, signal: new AbortController().signal,
    pollMs: 0, onStatus() {}, onArrivals() {},
    request: async () => ({ ok: true, json: async () => ({ ok: true, cursor: { after: String(++polls) }, files: polls === 1 ? [] : [{ id: 'a', name: 'a.jpg' }, { id: 'b', name: 'b.jpg' }] }) }),
    fetchImage: async id => id, printImage: async (_, id) => { attempted.push(id); throw new Error('Print outcome unknown'); } }), /Print outcome unknown/);
  assert.deepEqual(attempted, ['a']); assert.equal(polls, 2);
});

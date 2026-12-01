const { createClientFromEnv, getBusinessAuth, sendJson } = require('./_business-utils');

function galleryParams(search, businessId) {
  const device = search.get('deviceId') || null;
  const day = search.get('day') || null;
  const file = search.get('fileId') || null;
  const page = search.get('page') || '1';
  const sort = search.get('sort') || 'newest';
  if ((device && device.length > 200) || !/^\d+$/.test(page) || +page < 1 || +page > 1000000
    || !['newest', 'oldest'].includes(sort)
    || (file && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(file))
    || (day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))
      || new Date(day).toISOString().slice(0, 10) !== day))) throw new Error('invalid_gallery_filters');
  return { p_business_id: businessId, p_device_id: device, p_day: day,
    p_page: +page, p_ascending: sort === 'oldest', p_file_id: file };
}

function createGalleryHandler({ createClient = createClientFromEnv, authenticate = getBusinessAuth, now = Date.now } = {}) {
  return async (request, response) => {
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      return sendJson(response, 405, { ok: false, status: 'method_not_allowed' });
    }
    const db = createClient();
    if (!db) return sendJson(response, 503, { ok: false, status: 'gallery_unavailable' });
    const auth = await authenticate(request, db);
    if (!auth) return sendJson(response, 401, { ok: false, status: 'unauthenticated' });
    if (auth.business.status !== 'active') return sendJson(response, 403, { ok: false, status: 'business_inactive' });
    const search = new URL(request.url, 'https://phototags.local').searchParams;
    if (search.get('watch') === '1') {
      const device = search.get('deviceId');
      const after = search.get('after');
      const afterId = search.get('afterId') || '00000000-0000-0000-0000-000000000000';
      if (!device || device.length > 200 || (after && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(after) || !Number.isFinite(Date.parse(after))))
        || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(afterId)) {
        return sendJson(response, 400, { ok: false, status: 'invalid_gallery_filters' });
      }
      try {
        const { data, error } = await db.rpc('business_photo_gallery_watch', {
          p_business_id: auth.business.id, p_device_id: device, p_after: after || null, p_after_id: afterId
        });
        if (error || !data) return sendJson(response, 503, { ok: false, status: 'gallery_watch_unavailable' });
        return sendJson(response, 200, { ok: true, ...data });
      } catch { return sendJson(response, 503, { ok: false, status: 'gallery_watch_unavailable' }); }
    }
    let params;
    try { params = galleryParams(new URL(request.url, 'https://phototags.local').searchParams, auth.business.id); }
    catch { return sendJson(response, 400, { ok: false, status: 'invalid_gallery_filters' }); }
    try {
      const latest = search.get('latest') === '1' && !params.p_file_id;
      if (latest) { params.p_day = null; params.p_page = 1; params.p_ascending = false; }
      let { data, error } = await db.rpc('business_photo_gallery', params);
      if (error || !data) return sendJson(response, 503, { ok: false, status: 'gallery_unavailable' });
      if (latest && data.days?.length) {
        params.p_day = data.days[0].date;
        ({ data, error } = await db.rpc('business_photo_gallery', params));
        if (error || !data) return sendJson(response, 503, { ok: false, status: 'gallery_unavailable' });
      }
      const selected = data.selected;
      delete data.selected;
      // Sign only the current page's owned files; never accept client paths.
      if (!params.p_file_id && data.files?.length) {
        const { data: rows, error: lookupError } = await db.from('photo_downloads')
          .select('id, file_path, cleanup_after').eq('gallery_business_id', auth.business.id)
          .in('id', data.files.map(file => file.id)).gt('cleanup_after', new Date(now()).toISOString());
        if (!lookupError && rows?.length) {
          const seconds = Math.min(300, ...rows.map(row => Math.floor((Date.parse(row.cleanup_after) - now()) / 1000)));
          if (seconds > 0) {
            const { data: signed, error: signingError } = await db.storage.from('photobooth-downloads')
              .createSignedUrls(rows.map(row => row.file_path), seconds);
            if (!signingError && signed) {
              const urls = new Map(signed.filter(item => !item.error && item.signedUrl).map(item => [item.path, item.signedUrl]));
              const paths = new Map(rows.map(row => [row.id, row.file_path]));
              data.files = data.files.map(file => ({ ...file, thumbnailUrl: urls.get(paths.get(file.id)) || null }));
            }
          }
        }
      }
      if (params.p_file_id) {
        if (!selected) return sendJson(response, 404, { ok: false, status: 'photo_unavailable' });
        const seconds = Math.min(300, Math.floor((Date.parse(selected.expiresAt) - now()) / 1000));
        if (seconds < 1) return sendJson(response, 404, { ok: false, status: 'photo_unavailable' });
        const { data: signed, error: signingError } = await db.storage.from('photobooth-downloads').createSignedUrl(selected.filePath, seconds);
        if (signingError || !signed?.signedUrl) return sendJson(response, 503, { ok: false, status: 'preview_unavailable' });
        data.preview = { id: selected.id, url: signed.signedUrl, expiresAt: selected.expiresAt };
      }
      return sendJson(response, 200, { ok: true, ...data, day: params.p_day, latest, page: params.p_page, pageSize: 24 });
    } catch { return sendJson(response, 503, { ok: false, status: 'gallery_unavailable' }); }
  };
}
module.exports = createGalleryHandler();
module.exports.createGalleryHandler = createGalleryHandler;
module.exports.galleryParams = galleryParams;

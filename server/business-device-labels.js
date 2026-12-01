const { createClientFromEnv, getBusinessAuth, readJson, sendJson } = require('./_business-utils');

function createDeviceLabelsHandler({ createClient = createClientFromEnv, authenticate = getBusinessAuth } = {}) {
  return async (request, response) => {
    if (!['GET', 'POST'].includes(request.method)) {
      return sendJson(response, 405, { ok: false }, { Allow: 'GET, POST' });
    }
    // Require JSON for mutations, preventing cross-site form submissions.
    if (request.method === 'POST' && !/^application\/json(?:;|$)/i.test(request.headers?.['content-type'] || '')) {
      return sendJson(response, 415, { ok: false });
    }
    try {
      const db = createClient();
      if (!db) return sendJson(response, 503, { ok: false });
      const auth = await authenticate(request, db);
      if (!auth) return sendJson(response, 401, { ok: false });
      if (auth.business.status !== 'active') return sendJson(response, 403, { ok: false });
      const params = { p_business_id: auth.business.id };
      if (request.method === 'POST') {
        let body;
        try { body = await readJson(request); } catch { return sendJson(response, 400, { ok: false }); }
        if (!body || typeof body.deviceId !== 'string' || !body.deviceId.length || body.deviceId.length > 200
          || typeof body.label !== 'string' || body.label.trim().length > 80 || /[\x00-\x1f\x7f]/.test(body.label)) {
          return sendJson(response, 400, { ok: false, status: 'invalid_label' });
        }
        params.p_device_id = body.deviceId;
        params.p_label = body.label.trim();
      }
      const { data, error } = await db.rpc('business_gallery_device_labels', params);
      if (error || !data) return sendJson(response, 503, { ok: false });
      if (data.forbidden) return sendJson(response, 403, { ok: false });
      return sendJson(response, 200, { ok: true, labels: data.labels });
    } catch { return sendJson(response, 503, { ok: false }); }
  };
}
module.exports = createDeviceLabelsHandler();
module.exports.createDeviceLabelsHandler = createDeviceLabelsHandler;

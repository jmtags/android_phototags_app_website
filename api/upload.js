const crypto = require('crypto');
const { authenticateDevice } = require('../server/_device-payments');
const { createClient } = require('@supabase/supabase-js');

const BUCKET_NAME = 'photobooth-downloads';
const DOWNLOAD_TTL_MINUTES = 30;
const PHOTO_RETENTION_HOURS = 24;
const CODE_LENGTH = 10;
const MAX_CODE_ATTEMPTS = 5;
const UPLOAD_LIMIT = 10;
const UPLOAD_WINDOW_MS = 60 * 1000;
const SOFT_BAN_MS = 15 * 60 * 1000;
const uploadBuckets = new Map();

const ALLOWED_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

function sendJson(response, statusCode, body) {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  if (request.body && typeof request.body === 'object') {
    return request.body;
  }

  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }

  if (!chunks.length) {
    return {};
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function createCode() {
  return crypto
    .randomBytes(16)
    .toString('base64url')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, CODE_LENGTH);
}

function getFirstHeader(value) {
  return Array.isArray(value) ? value[0] : value;
}

function getClientFingerprint(request) {
  const forwarded = getFirstHeader(request.headers['x-forwarded-for']);
  const realIp = getFirstHeader(request.headers['x-real-ip']);
  const clientIp = String(forwarded || realIp || request.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim()
    .slice(0, 120);
  const userAgent = String(getFirstHeader(request.headers['user-agent']) || 'unknown')
    .trim()
    .slice(0, 240);

  return crypto
    .createHash('sha256')
    .update(`${clientIp}|${userAgent}`)
    .digest('base64url');
}

function pruneUploadBuckets(now) {
  for (const [fingerprint, bucket] of uploadBuckets.entries()) {
    const banExpired = bucket.bannedUntil && bucket.bannedUntil <= now;
    const windowExpired = bucket.resetAt <= now;

    if (banExpired && windowExpired) {
      uploadBuckets.delete(fingerprint);
    }
  }
}

function checkUploadRateLimit(request) {
  const now = Date.now();
  const fingerprint = getClientFingerprint(request);
  const bucket = uploadBuckets.get(fingerprint) || {
    count: 0,
    resetAt: now + UPLOAD_WINDOW_MS,
    bannedUntil: 0
  };

  pruneUploadBuckets(now);

  if (bucket.bannedUntil > now) {
    return {
      allowed: false,
      bannedUntil: bucket.bannedUntil,
      retryAfterSeconds: Math.ceil((bucket.bannedUntil - now) / 1000)
    };
  }

  if (bucket.resetAt <= now) {
    bucket.count = 0;
    bucket.resetAt = now + UPLOAD_WINDOW_MS;
    bucket.bannedUntil = 0;
  }

  bucket.count += 1;

  if (bucket.count > UPLOAD_LIMIT) {
    bucket.bannedUntil = now + SOFT_BAN_MS;
    uploadBuckets.set(fingerprint, bucket);
    return {
      allowed: false,
      bannedUntil: bucket.bannedUntil,
      retryAfterSeconds: Math.ceil(SOFT_BAN_MS / 1000)
    };
  }

  uploadBuckets.set(fingerprint, bucket);
  return {
    allowed: true,
    remaining: Math.max(UPLOAD_LIMIT - bucket.count, 0),
    resetAt: bucket.resetAt
  };
}

function createClientFromEnv() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return null;
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
}

async function handleUpload(request, response, {
  createSupabaseClient = createClientFromEnv,
  createUploadCode = createCode,
  getNow = () => new Date(),
  rateLimit = checkUploadRateLimit
} = {}) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    sendJson(response, 405, { ok: false, status: 'method_not_allowed' });
    return;
  }

  const uploadRate = rateLimit(request);
  if (!uploadRate.allowed) {
    response.setHeader('Retry-After', String(uploadRate.retryAfterSeconds));
    sendJson(response, 429, {
      ok: false,
      status: 'upload_soft_banned',
      limit: UPLOAD_LIMIT,
      windowSeconds: Math.ceil(UPLOAD_WINDOW_MS / 1000),
      retryAfterSeconds: uploadRate.retryAfterSeconds,
      bannedUntil: new Date(uploadRate.bannedUntil).toISOString()
    });
    return;
  }

  const supabase = createSupabaseClient();
  if (!supabase) {
    sendJson(response, 500, { ok: false, status: 'server_not_configured' });
    return;
  }

  let body;
  try {
    body = await readJson(request);
  } catch {
    sendJson(response, 400, { ok: false, status: 'invalid_json' });
    return;
  }

  const contentType = typeof body.contentType === 'string'
    ? body.contentType.toLowerCase().split(';')[0].trim()
    : '';
  const extension = ALLOWED_TYPES[contentType];
  const includeGif = body.includeGif === true;

  if (!extension) {
    sendJson(response, 400, {
      ok: false,
      status: 'unsupported_content_type',
      allowedContentTypes: Object.keys(ALLOWED_TYPES)
    });
    return;
  }

  let galleryDevice = null;
  if (body.deviceId || request.headers.authorization) {
    if (typeof body.deviceId !== 'string' || !body.deviceId || body.deviceId.length > 200) {
      return sendJson(response, 400, { ok: false, status: 'invalid_device_id' });
    }
    galleryDevice = await authenticateDevice(supabase, request, response, body.deviceId);
    if (!galleryDevice) return;
  }

  const now = getNow();
  const expiresAt = new Date(now.getTime() + DOWNLOAD_TTL_MINUTES * 60 * 1000);
  const cleanupAfter = new Date(now.getTime() + (galleryDevice ? 7 * 24 : PHOTO_RETENTION_HOURS) * 60 * 60 * 1000);
  const datePrefix = now.toISOString().slice(0, 10).replace(/-/g, '/');

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = createUploadCode();
    const filePath = `captures/${datePrefix}/${code}.${extension}`;
    const gifFilePath = includeGif ? `captures/${datePrefix}/${code}.gif` : null;

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from(BUCKET_NAME)
      .createSignedUploadUrl(filePath, { upsert: false });

    if (uploadError || !uploadData?.signedUrl || !uploadData?.token) {
      sendJson(response, 500, { ok: false, status: 'signed_upload_failed' });
      return;
    }

    let gifUploadData = null;
    if (gifFilePath) {
      const { data, error } = await supabase.storage
        .from(BUCKET_NAME)
        .createSignedUploadUrl(gifFilePath, { upsert: false });

      if (error || !data?.signedUrl) {
        sendJson(response, 500, { ok: false, status: 'signed_gif_upload_failed' });
        return;
      }

      gifUploadData = data;
    }

    const { error: insertError } = await supabase
      .from('photo_downloads')
      .insert({
        ...(galleryDevice ? { gallery_business_id: galleryDevice.business_id, gallery_device_id: galleryDevice.device_id } : {}),
        code,
        file_path: filePath,
        gif_file_path: gifFilePath,
        expires_at: expiresAt.toISOString(),
        cleanup_after: cleanupAfter.toISOString()
      });

    if (!insertError) {
      const origin = process.env.SITE_URL || 'https://phototags.vercel.app';

      const payload = {
        ok: true,
        status: 'ready',
        code,
        filePath,
        bucket: BUCKET_NAME,
        contentType,
        expiresAt: expiresAt.toISOString(),
        cleanupAfter: cleanupAfter.toISOString(),
        qrUrl: `${origin.replace(/\/$/, '')}/download/${code}`,
        signedUploadUrl: uploadData.signedUrl,
        uploadToken: uploadData.token
      };

      if (gifFilePath && gifUploadData?.signedUrl) {
        payload.gifFilePath = gifFilePath;
        payload.gifContentType = 'image/gif';
        payload.signedGifUploadUrl = gifUploadData.signedUrl;
      }

      sendJson(response, 201, payload);
      return;
    }

    if (insertError.code !== '23505') {
      sendJson(response, 500, { ok: false, status: 'record_create_failed' });
      return;
    }
  }

  sendJson(response, 500, { ok: false, status: 'code_generation_failed' });
}

function createUploadHandler(dependencies = {}) {
  return (request, response) => handleUpload(request, response, dependencies);
}

module.exports = createUploadHandler();
module.exports.createUploadHandler = createUploadHandler;

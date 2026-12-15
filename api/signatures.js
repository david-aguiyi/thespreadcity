// Vercel serverless function: store the pastors' certificate signatures online
// (Vercel Blob) so they are available on any device.
//
//   GET    /api/signatures              -> { online, signatures: { "0": dataUrl|null, "1": dataUrl|null } }
//   POST   /api/signatures  { signer, image }   (image = PNG data URL)
//   DELETE /api/signatures?signer=0|1
//
// Every request must send the admin passcode in the "x-cert-passcode" header.
// Settings (Vercel → Project → Settings → Environment Variables):
//   CERT_PASSCODE          the admin passcode (falls back to the original default if unset)
//   BLOB_STORE_ID          added automatically when a Blob store is connected (newer stores;
//                          auth uses Vercel's built-in OIDC token), or
//   BLOB_READ_WRITE_TOKEN  added automatically by older Blob stores
const crypto = require('crypto');

const DEFAULT_PASSCODE_SHA256 = '7698fa87c657f2ae3cdf20703915d3ee2c35c88da7a73a2c90567bb70c5295a9';
const SIGNERS = ['0', '1'];
const PREFIX = 'certificate-signatures/signer-';
const MAX_BYTES = 1.5 * 1024 * 1024;

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();

function passcodeOk(given) {
  if (!given) return false;
  const expected = process.env.CERT_PASSCODE
    ? sha256(process.env.CERT_PASSCODE)
    : Buffer.from(DEFAULT_PASSCODE_SHA256, 'hex');
  return crypto.timingSafeEqual(sha256(given), expected);
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BYTES * 1.4) throw new Error('too large');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function blobsFor(blob, signer) {
  const { blobs } = await blob.list({ prefix: PREFIX + signer + '-' });
  return blobs.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
}

module.exports = async function handler(req, res) {
  if (!passcodeOk(req.headers['x-cert-passcode'])) {
    return send(res, 401, { error: 'Incorrect passcode' });
  }

  // Passcode is right but no Blob store is connected yet: tell the page to save on the device instead.
  if (!process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN) {
    return send(res, 200, { online: false, signatures: {}, storageError: 'No Blob store is connected to this project.' });
  }

  const blob = require('@vercel/blob');

  if (req.method === 'GET') {
    // Never lock the admin out because of a storage problem: report it and let the page save locally.
    try {
      const signatures = {};
      for (const s of SIGNERS) {
        const [latest] = await blobsFor(blob, s);
        if (!latest) { signatures[s] = null; continue; }
        const r = await fetch(latest.url, { cache: 'no-store' });
        signatures[s] = r.ok
          ? 'data:image/png;base64,' + Buffer.from(await r.arrayBuffer()).toString('base64')
          : null;
      }
      return send(res, 200, { online: true, signatures });
    } catch (err) {
      console.error('signatures api: could not read Blob store', err);
      return send(res, 200, { online: false, signatures: {}, storageError: String((err && err.message) || err) });
    }
  }

  try {

    if (req.method === 'POST') {
      const { signer, image } = await readJson(req);
      if (!SIGNERS.includes(String(signer))) return send(res, 400, { error: 'Unknown signer' });
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(image || '');
      if (!m) return send(res, 400, { error: 'Signature must be a PNG image' });
      const bytes = Buffer.from(m[1], 'base64');
      if (!bytes.length || bytes.length > MAX_BYTES) return send(res, 413, { error: 'Signature image is too large' });

      const old = await blobsFor(blob, signer);
      await blob.put(PREFIX + signer + '.png', bytes, {
        access: 'public',
        addRandomSuffix: true, // unguessable URL; it is never shown to visitors
        contentType: 'image/png'
      });
      if (old.length) await blob.del(old.map((b) => b.url));
      return send(res, 200, { ok: true });
    }

    if (req.method === 'DELETE') {
      const signer = String((req.query && req.query.signer) || new URL(req.url, 'http://x').searchParams.get('signer'));
      if (!SIGNERS.includes(signer)) return send(res, 400, { error: 'Unknown signer' });
      const old = await blobsFor(blob, signer);
      if (old.length) await blob.del(old.map((b) => b.url));
      return send(res, 200, { ok: true });
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    return send(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error('signatures api error', err);
    return send(res, 500, { error: 'Could not reach signature storage (' + String((err && err.message) || err).slice(0, 200) + ')' });
  }
};

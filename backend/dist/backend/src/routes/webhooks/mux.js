"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const crypto_1 = __importDefault(require("crypto"));
const supabase_1 = require("../../lib/supabase");
const env_1 = require("../../config/env");
const router = (0, express_1.Router)();
const MAX_SIGNATURE_AGE_SECONDS = 5 * 60;
/**
 * Verify a Mux webhook signature.
 *
 * Mux sends `Mux-Signature: t=<unix-seconds>,v1=<hex-hmac-sha256>` where the
 * signed payload is `<t>.<raw-body>` keyed with the webhook signing secret.
 */
function verifyMuxSignature(rawBody, header, secret) {
    if (!header || typeof header !== 'string')
        return false;
    const parts = {};
    for (const segment of header.split(',')) {
        const eq = segment.indexOf('=');
        if (eq === -1)
            continue;
        const key = segment.slice(0, eq).trim();
        const value = segment.slice(eq + 1).trim();
        if (key)
            parts[key] = value;
    }
    const timestamp = parts.t;
    const signature = parts.v1;
    if (!timestamp || !signature)
        return false;
    const ts = Number(timestamp);
    if (!Number.isFinite(ts))
        return false;
    if (Math.abs(Date.now() / 1000 - ts) > MAX_SIGNATURE_AGE_SECONDS)
        return false;
    const expected = crypto_1.default
        .createHmac('sha256', secret)
        .update(`${timestamp}.${rawBody.toString('utf8')}`)
        .digest('hex');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    const providedBuffer = Buffer.from(signature, 'utf8');
    if (expectedBuffer.length !== providedBuffer.length)
        return false;
    return crypto_1.default.timingSafeEqual(expectedBuffer, providedBuffer);
}
router.post('/', async (req, res) => {
    const secret = env_1.env.MUX_WEBHOOK_SECRET;
    if (!secret) {
        console.error('MUX_WEBHOOK_SECRET is not configured');
        return res.status(503).send('Webhook not configured');
    }
    // express.raw() passes req.body as a Buffer.
    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
        return res.status(400).send('Missing payload');
    }
    const signatureHeader = req.headers['mux-signature'];
    if (typeof signatureHeader !== 'string' || !verifyMuxSignature(rawBody, signatureHeader, secret)) {
        return res.status(401).send('Invalid signature');
    }
    let event;
    try {
        event = JSON.parse(rawBody.toString('utf8'));
    }
    catch {
        return res.status(400).send('Bad Request');
    }
    try {
        if (event.type === 'video.asset.ready') {
            const assetId = event.data?.id;
            const playbackId = event.data?.playback_ids?.[0]?.id;
            if (assetId && playbackId) {
                await supabase_1.supabaseAdmin
                    .from('lectures')
                    .update({
                    mux_playback_id: playbackId,
                    status: 'ready',
                })
                    .eq('mux_asset_id', assetId);
            }
        }
        return res.sendStatus(200);
    }
    catch (err) {
        console.error('Failed to process Mux webhook:', err);
        return res.status(500).send('Webhook processing failed');
    }
});
exports.default = router;

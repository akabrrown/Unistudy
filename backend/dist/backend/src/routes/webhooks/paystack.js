"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const crypto_1 = __importDefault(require("crypto"));
const supabase_1 = require("../../lib/supabase");
const env_1 = require("../../config/env");
const quota_1 = require("../../../../shared/constants/quota");
const router = (0, express_1.Router)();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
router.post('/', async (req, res) => {
    // express.raw() passes req.body as a Buffer
    const payloadBuffer = req.body;
    const webhookSecret = env_1.env.PAYSTACK_WEBHOOK_SECRET || env_1.env.PAYSTACK_SECRET_KEY;
    if (!webhookSecret) {
        console.error('Paystack webhook secret is not configured');
        return res.status(500).send('Webhook not configured');
    }
    if (!Buffer.isBuffer(payloadBuffer) || payloadBuffer.length === 0) {
        return res.status(400).send('Missing payload');
    }
    const hash = crypto_1.default.createHmac('sha512', webhookSecret)
        .update(payloadBuffer)
        .digest('hex');
    const signature = req.headers['x-paystack-signature'];
    if (!signature ||
        typeof signature !== 'string' ||
        hash.length !== signature.length ||
        !crypto_1.default.timingSafeEqual(Buffer.from(hash, 'utf-8'), Buffer.from(signature, 'utf-8'))) {
        return res.status(401).send('Invalid signature');
    }
    try {
        const event = JSON.parse(payloadBuffer.toString('utf8'));
        if (event.event === 'charge.success') {
            const { reference, metadata, amount } = event.data || {};
            const userId = metadata?.user_id || metadata?.userId;
            const paidAmountPesewas = Number(amount || 0);
            if (!reference || typeof reference !== 'string') {
                return res.status(400).send('Missing reference');
            }
            // Credits are the only paid product. Plan writes never happen from webhook
            // metadata, because there is no canonical plan price table to verify an
            // amount against; granting `metadata.plan` directly was a free-upgrade hole.
            if (metadata?.type !== 'credit_topup') {
                return res.sendStatus(200);
            }
            if (!userId || !UUID_RE.test(String(userId))) {
                return res.status(400).send('Invalid userId');
            }
            const bundleId = metadata?.bundle_id || metadata?.bundleId;
            const hasBundleId = typeof bundleId === 'string' &&
                Object.prototype.hasOwnProperty.call(quota_1.CREDIT_BUNDLES, bundleId);
            const bundle = hasBundleId
                ? quota_1.CREDIT_BUNDLES[bundleId]
                : Object.values(quota_1.CREDIT_BUNDLES).find((b) => b.price * 100 === paidAmountPesewas) || null;
            if (!bundle || paidAmountPesewas !== bundle.price * 100) {
                console.error(`Rejected Paystack topup: bundle/amount mismatch (paid ${paidAmountPesewas} pesewas)`);
                return res.status(400).send('Invalid amount');
            }
            // Idempotency ledger: unique on (provider, reference, event_type).
            const { error: ledgerError } = await supabase_1.supabaseAdmin.from('payment_events').insert({
                provider: 'paystack',
                reference,
                event_type: String(event.event),
                amount_pesewas: paidAmountPesewas,
                user_id: userId,
                payload: event.data,
            });
            if (ledgerError) {
                if (ledgerError.code === '23505') {
                    return res.sendStatus(200);
                }
                console.error('Failed to record payment event:', ledgerError);
                return res.status(500).send('Payment ledger unavailable');
            }
            const { error: rpcError } = await supabase_1.supabaseAdmin.rpc('increment_credit_wallet', {
                p_user_id: userId,
                p_amount: bundle.credits,
            });
            if (rpcError) {
                await supabase_1.supabaseAdmin
                    .from('payment_events')
                    .delete()
                    .eq('provider', 'paystack')
                    .eq('reference', reference)
                    .eq('event_type', String(event.event));
                console.error('Failed to increment credit wallet:', rpcError);
                return res.status(500).send('Wallet update failed');
            }
            await supabase_1.supabaseAdmin.from('ai_request_log').insert({
                user_id: userId,
                provider: 'system',
                feature: 'credit_purchase',
                pool_type: 'credit_funded',
                requests_cost: -bundle.credits,
                was_cached: false,
                drew_from_pool: false,
                user_plan: 'credit_system',
            });
        }
        res.sendStatus(200);
    }
    catch (err) {
        console.error('Failed to parse Paystack webhook payload:', err);
        res.status(400).send('Bad Request');
    }
});
exports.default = router;

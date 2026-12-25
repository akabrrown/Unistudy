"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const supabase_1 = require("../lib/supabase");
const auth_1 = require("../middleware/auth");
const env_1 = require("../config/env");
const crypto_1 = __importDefault(require("crypto"));
const router = (0, express_1.Router)();
const quota_1 = require("../../../shared/constants/quota");
const CheckoutSchema = zod_1.z.object({
    bundle_id: zod_1.z.string().min(1).max(64),
    type: zod_1.z.literal('credit_topup').optional().default('credit_topup')
});
router.post('/checkout', auth_1.authenticateUser, async (req, res) => {
    try {
        const userId = req.user.id;
        const email = req.user.email;
        if (!env_1.env.PAYSTACK_SECRET_KEY) {
            console.error('PAYSTACK_SECRET_KEY is not configured');
            return res.status(503).json({ error: 'Payments are not configured' });
        }
        const parseResult = CheckoutSchema.safeParse(req.body);
        if (!parseResult.success) {
            return res.status(400).json({ error: 'Invalid payload', details: parseResult.error.format() });
        }
        const { bundle_id, type } = parseResult.data;
        // Own-property check keeps prototype keys ("constructor", "__proto__") from
        // resolving to a non-bundle object.
        if (!Object.prototype.hasOwnProperty.call(quota_1.CREDIT_BUNDLES, bundle_id)) {
            return res.status(400).json({ error: 'Invalid bundle ID' });
        }
        const bundle = quota_1.CREDIT_BUNDLES[bundle_id];
        if (!bundle) {
            return res.status(400).json({ error: 'Invalid bundle ID' });
        }
        const { price: amount, credits } = bundle;
        const amountInPesewas = amount * 100; // Convert GHS to pesewas
        // Ensure we have a valid site URL for callback
        const baseUrl = env_1.env.FRONTEND_URL || 'http://localhost:3000';
        const params = {
            email,
            amount: amountInPesewas,
            currency: 'GHS',
            callback_url: `${baseUrl}/dashboard?payment=success`,
            metadata: {
                userId,
                type,
                bundle_id,
                credits: credits.toString()
            }
        };
        const response = await fetch('https://api.paystack.co/transaction/initialize', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${env_1.env.PAYSTACK_SECRET_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(params)
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message || 'Failed to initialize Paystack transaction');
        }
        res.json({ url: data.data.authorization_url });
    }
    catch (error) {
        console.error('Checkout Error:', error);
        res.status(500).json({ error: 'Internal Server Error', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
    }
});
router.post('/cancel', auth_1.authenticateUser, async (req, res) => {
    try {
        const userId = req.user.id;
        // `plan` is a protected profile column: only the service role may change it.
        // The user's identity has already been verified by requireAuth above.
        const { error: dbError } = await supabase_1.supabaseAdmin
            .from('profiles')
            .update({ plan: 'free' })
            .eq('id', userId);
        if (dbError)
            throw dbError;
        res.json({ success: true, message: 'Subscription cancelled successfully' });
    }
    catch (error) {
        console.error('Cancel Subscription Error:', error);
        res.status(500).json({ error: 'Internal Server Error', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
    }
});
router.post('/portal', auth_1.authenticateUser, async (req, res) => {
    try {
        // Paystack doesn't have a direct "billing portal" like Stripe.
        // Return to dashboard for now, or redirect to a native manage-subscription page.
        const baseUrl = env_1.env.FRONTEND_URL || 'http://localhost:3000';
        res.json({ url: `${baseUrl}/dashboard/settings/billing` });
    }
    catch (error) {
        console.error('Portal Error:', error);
        res.status(500).json({ error: 'Internal Server Error', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
    }
});
// REMOVED: POST /upgrade
// Previously wrote `profiles.plan` straight from the request body, letting any
// signed-in user grant themselves pro/ultra without paying. Plan changes now
// only happen server-side after a verified payment.
// REMOVED: POST /gift
// Previously granted a paid plan to any email for `amount: 0`.
// Placeholder for referral rewards endpoint
router.post('/referral', auth_1.authenticateUser, async (req, res) => {
    try {
        // Generate a 8-character alphanumeric referral code
        const code = crypto_1.default.randomBytes(4).toString('hex');
        const { error: dbError } = await supabase_1.supabaseAdmin
            .from('referrals')
            .insert({ user_id: req.user.id, code, created_at: new Date().toISOString() });
        if (dbError)
            throw dbError;
        res.json({ success: true, referralCode: code });
    }
    catch (error) {
        console.error('Referral Error:', error);
        res.status(500).json({ error: 'Internal Server Error', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
    }
});
exports.default = router;

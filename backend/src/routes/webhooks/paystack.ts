import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { supabaseAdmin } from '../../lib/supabase';
import { env } from '../../config/env';
import { CREDIT_BUNDLES } from '../../../../shared/constants/quota';

const router = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.post('/', async (req: Request, res: Response) => {
  // express.raw() passes req.body as a Buffer
  const payloadBuffer = req.body as Buffer;

  const webhookSecret = env.PAYSTACK_WEBHOOK_SECRET || env.PAYSTACK_SECRET_KEY;
  if (!webhookSecret) {
    console.error('Paystack webhook secret is not configured');
    return res.status(500).send('Webhook not configured');
  }

  if (!Buffer.isBuffer(payloadBuffer) || payloadBuffer.length === 0) {
    return res.status(400).send('Missing payload');
  }

  const hash = crypto.createHmac('sha512', webhookSecret)
    .update(payloadBuffer)
    .digest('hex');

  const signature = req.headers['x-paystack-signature'] as string;

  if (
    !signature ||
    typeof signature !== 'string' ||
    hash.length !== signature.length ||
    !crypto.timingSafeEqual(Buffer.from(hash, 'utf-8'), Buffer.from(signature, 'utf-8'))
  ) {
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
      const hasBundleId =
        typeof bundleId === 'string' &&
        Object.prototype.hasOwnProperty.call(CREDIT_BUNDLES, bundleId);
      const bundle = hasBundleId
        ? CREDIT_BUNDLES[bundleId as string]
        : Object.values(CREDIT_BUNDLES).find((b) => b.price * 100 === paidAmountPesewas) || null;

      if (!bundle || paidAmountPesewas !== bundle.price * 100) {
        console.error(
          `Rejected Paystack topup: bundle/amount mismatch (paid ${paidAmountPesewas} pesewas)`
        );
        return res.status(400).send('Invalid amount');
      }

      // Idempotency ledger: unique on (provider, reference, event_type).
      const { error: ledgerError } = await supabaseAdmin.from('payment_events').insert({
        provider: 'paystack',
        reference,
        event_type: String(event.event),
        amount_pesewas: paidAmountPesewas,
        user_id: userId,
        payload: event.data,
      });

      if (ledgerError) {
        if ((ledgerError as any).code === '23505') {
          return res.sendStatus(200);
        }
        console.error('Failed to record payment event:', ledgerError);
        return res.status(500).send('Payment ledger unavailable');
      }

      const { error: rpcError } = await supabaseAdmin.rpc('increment_credit_wallet', {
        p_user_id: userId,
        p_amount: bundle.credits,
      });

      if (rpcError) {
        await supabaseAdmin
          .from('payment_events')
          .delete()
          .eq('provider', 'paystack')
          .eq('reference', reference)
          .eq('event_type', String(event.event));
        console.error('Failed to increment credit wallet:', rpcError);
        return res.status(500).send('Wallet update failed');
      }

      await supabaseAdmin.from('ai_request_log').insert({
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
  } catch (err) {
    console.error('Failed to parse Paystack webhook payload:', err);
    res.status(400).send('Bad Request');
  }
});

export default router;

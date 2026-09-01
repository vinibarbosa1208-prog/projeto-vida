// /api/webhook-mercadopago.js
// Recebe as notificações de assinatura (preapproval) do Mercado Pago e
// libera/revoga o plano Pro no Supabase via service_role key (a única
// credencial com permissão de escrita na tabela `subscriptions`).
const crypto = require('crypto');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  try {
    // 1) Validar a assinatura HMAC do webhook (x-signature), quando configurada.
    //    Painel MP: Suas integrações > sua app > Webhooks > Configurar notificação.
    const secret = process.env.MP_WEBHOOK_SECRET;
    if (secret) {
      const xSignature = req.headers['x-signature'];
      const xRequestId = req.headers['x-request-id'];
      const dataId = String(req.query['data.id'] || req.query.id || '').toLowerCase();

      if (!xSignature || !xRequestId) {
        res.status(401).json({ error: 'Assinatura ausente' });
        return;
      }
      const parts = {};
      xSignature.split(',').forEach((p) => {
        const [k, v] = p.trim().split('=');
        if (k && v) parts[k.trim()] = v.trim();
      });
      const manifest = `id:${dataId};request-id:${xRequestId};ts:${parts.ts};`;
      const hash = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
      if (hash !== parts.v1) {
        res.status(401).json({ error: 'Assinatura inválida' });
        return;
      }
    }

    const type = req.body?.type || req.query.type;
    const preapprovalId = req.body?.data?.id || req.query['data.id'];

    if (type !== 'preapproval' || !preapprovalId) {
      // Notificação que não é sobre assinatura (ex: payment avulso) — só confirma o recebimento.
      res.status(200).json({ received: true });
      return;
    }

    const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
    const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${preapprovalId}`, {
      headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` },
    });
    const sub = await mpRes.json();

    if (!mpRes.ok || !sub.external_reference) {
      console.error('webhook: preapproval não encontrado ou sem external_reference', sub);
      res.status(200).json({ received: true });
      return;
    }

    const userId = sub.external_reference;
    const isAuthorized = sub.status === 'authorized';
    const freqType = sub.auto_recurring?.frequency_type;
    const freq = sub.auto_recurring?.frequency;
    const ciclo = freqType === 'months' && freq === 12 ? 'anual' : 'mensal';
    // Janela de validade com folga (renovada a cada notificação 'authorized'
    // recebida); não é a data exata da próxima cobrança, é suficiente pro
    // gate client-side não expirar o Pro entre uma cobrança e outra.
    const proValidUntil = isAuthorized
      ? new Date(Date.now() + (ciclo === 'anual' ? 370 : 35) * 86400000).toISOString()
      : null;

    const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mmfvdzecujukjlfbpjia.supabase.co';
    const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!SERVICE_KEY) {
      console.error('webhook: SUPABASE_SERVICE_ROLE_KEY ausente — não foi possível atualizar o plano');
      res.status(200).json({ received: true, warning: 'service key ausente' });
      return;
    }

    await fetch(`${SUPABASE_URL}/rest/v1/subscriptions`, {
      method: 'POST',
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        user_id: userId,
        plano: isAuthorized ? 'pro' : 'free',
        ciclo: isAuthorized ? ciclo : null,
        mp_preapproval_id: preapprovalId,
        pro_valid_until: proValidUntil,
        updated_at: new Date().toISOString(),
      }),
    });

    res.status(200).json({ received: true });
  } catch (e) {
    console.error('webhook-mercadopago error:', e);
    // Responder 200 mesmo em erro nosso pra o MP não ficar retentando
    // indefinidamente; o erro fica logado no Vercel pra investigar.
    res.status(200).json({ received: true, error: true });
  }
};

// /api/criar-assinatura.js
// Cria uma assinatura recorrente (preapproval) no Mercado Pago e devolve o
// link de checkout hospedado (init_point) pro front-end redirecionar o usuário.
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  try {
    const { user_id, email, ciclo } = req.body || {};
    if (!user_id || !email || !ciclo || !['mensal', 'anual'].includes(ciclo)) {
      res.status(400).json({ error: 'Parâmetros inválidos (user_id, email e ciclo são obrigatórios)' });
      return;
    }

    const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
    if (!MP_ACCESS_TOKEN) {
      res.status(503).json({ error: 'Checkout ainda não configurado (MP_ACCESS_TOKEN ausente)' });
      return;
    }

    const SITE_URL = process.env.SITE_URL || 'https://projeto-vida-ten.vercel.app';
    const plano = ciclo === 'anual'
      ? { reason: 'VIDA Pro — Anual', transaction_amount: 197, frequency: 12 }
      : { reason: 'VIDA Pro — Mensal', transaction_amount: 29, frequency: 1 };

    // Nome exibido na fatura do cartão do assinante (máx. 13 caracteres —
    // limite documentado pela API do Mercado Pago). Ajustável via env var
    // sem precisar mexer no código; "JOGO DA VIDA" já cabe no limite.
    // Obs: esse campo é documentado oficialmente pro Checkout Pro
    // (/checkout/preferences); pra Assinaturas (preapproval) não há
    // confirmação oficial de suporte, mas mandamos mesmo assim — se o MP
    // ignorar, não quebra nada.
    const statementDescriptor = (process.env.MP_STATEMENT_DESCRIPTOR || 'JOGO DA VIDA').slice(0, 13);

    const body = {
      reason: plano.reason,
      external_reference: user_id,
      payer_email: email,
      back_url: `${SITE_URL}/?upgrade=ok`,
      auto_recurring: {
        frequency: plano.frequency,
        frequency_type: 'months',
        transaction_amount: plano.transaction_amount,
        currency_id: 'BRL',
      },
      status: 'pending',
      statement_descriptor: statementDescriptor,
    };

    const mpRes = await fetch('https://api.mercadopago.com/preapproval', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify(body),
    });
    const data = await mpRes.json();

    if (!mpRes.ok) {
      console.error('MP criar-assinatura error:', data);
      res.status(502).json({ error: data.message || 'Falha ao criar assinatura no Mercado Pago' });
      return;
    }

    res.status(200).json({ init_point: data.init_point });
  } catch (e) {
    console.error('criar-assinatura error:', e);
    res.status(500).json({ error: 'Erro interno' });
  }
};

require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(express.json());

const { SUMOPOD_API_KEY, SUMOPOD_BASE_URL, SUMOPOD_WEBHOOK_TOKEN } = process.env;
if (!SUMOPOD_API_KEY || !SUMOPOD_BASE_URL) {
  console.warn('PERINGATAN: SUMOPOD_API_KEY / SUMOPOD_BASE_URL belum diisi di .env');
}

// "Buku catatan" sederhana: order_id -> status. Disimpan ke file agar tidak hilang saat restart ringan.
// (Di hosting gratis file ini bisa terhapus saat server di-deploy ulang. Untuk produksi, pakai database.)
const FILE = path.join(__dirname, 'payments.json');
let pay = {};
try { pay = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {}
const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(pay)); } catch (e) {} };

// 1) Website minta dibuatkan QRIS -> server menelepon Sumopod (API key aman di sini)
app.post('/api/pay/qris', async (req, res) => {
  const { order_id, amount } = req.body || {};
  if (!/^TRX-[A-Z0-9]+$/.test(order_id || '') || !Number.isInteger(amount) || amount < 1000) {
    return res.status(400).json({ error: 'Data pesanan tidak valid' });
  }
  // CATATAN: di produksi, cek juga bahwa "amount" cocok dengan harga paket/aset di database.
  try {
    const r = await fetch(SUMOPOD_BASE_URL + '/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': SUMOPOD_API_KEY },
      body: JSON.stringify({ order_id, amount, currency: 'IDR', payment_method_type_code: 'QRIS' })
    });
    const d = await r.json();
    console.log('Respons Sumopod:', JSON.stringify(d)); // lihat bentuk asli respons di sini
    if (!r.ok) return res.status(502).json({ error: 'Sumopod menolak permintaan', detail: d });
    const x = d.data || d;
    pay[order_id] = { status: 'PENDING', amount }; save();
    res.json({ payment_code: x.payment_code, payment_link_url: x.payment_link_url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 2) Website menanyakan status -> server menjawab dari catatan (yang diisi oleh webhook)
app.get('/api/pay/:id', (req, res) => {
  res.json({ status: (pay[req.params.id] || {}).status || 'PENDING' });
});

// 3) Sumopod "menelepon balik" ke sini saat status berubah
app.post('/api/webhook/sumopod', (req, res) => {
  if (!SUMOPOD_WEBHOOK_TOKEN || req.get('X-Webhook-Token') !== SUMOPOD_WEBHOOK_TOKEN) {
    return res.sendStatus(401); // bukan dari Sumopod
  }
  const e = req.body || {};
  const type = e.event_type || e.type || e.event || '';
  const id = e.order_id || (e.data && e.data.order_id);
  console.log('Webhook diterima:', type, id);
  if (id) {
    pay[id] = pay[id] || {};
    if (type === 'payment.completed') pay[id].status = 'PAID';
    else if (type === 'payment.failed' && pay[id].status !== 'PAID') pay[id].status = 'FAILED';
    else if (type === 'payment.expired' && pay[id].status !== 'PAID') pay[id].status = 'EXPIRED';
    save();
  }
  res.sendStatus(200); // wajib 2xx dalam 10 detik
});

app.use(express.static(path.join(__dirname, 'public')));
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('PixelCast berjalan di http://localhost:' + PORT));

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// ඔයාගේ Supabase Project URL සහ anon public key මෙතන දාන්න
const SUPABASE_URL = 'https://YOUR-PROJECT-ID.supabase.co';
const SUPABASE_ANON_KEY = 'YOUR-ANON-KEY';

const QUEUE_KEY = 'vihan_pos_queue_v1';
const CACHE_KEY = 'vihan_pos_cache_v1';

const hasConfig =
  !SUPABASE_URL.includes('YOUR-PROJECT-ID') && !SUPABASE_ANON_KEY.includes('YOUR-ANON-KEY');

const supabase = hasConfig ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const billForm = document.getElementById('billForm');
const billsBody = document.getElementById('billsBody');
const calcTotalEl = document.getElementById('calcTotal');
const syncStatusEl = document.getElementById('syncStatus');
const queueBadgeEl = document.getElementById('queueBadge');
const syncNowBtn = document.getElementById('syncNowBtn');
const printBtn = document.getElementById('printBtn');

const readJson = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback)); }
  catch { return fallback; }
};
const writeJson = (key, val) => localStorage.setItem(key, JSON.stringify(val));

function computeTotal() {
  const bw = (Number(billForm.bwPages.value) || 0) * (Number(billForm.bwRate.value) || 0);
  const color = (Number(billForm.colorPages.value) || 0) * (Number(billForm.colorRate.value) || 0);
  const total = bw + color;
  calcTotalEl.textContent = total.toFixed(2);
  return total;
}

function updateQueueBadge() {
  const q = readJson(QUEUE_KEY, []);
  queueBadgeEl.textContent = `Queue: ${q.length}`;
}

function renderBills(rows) {
  const queue = readJson(QUEUE_KEY, []);
  const combined = [
    ...queue.map((r) => ({ ...r, _pending: true })),
    ...rows.filter((r) => !queue.some((q) => q.bill_no === r.bill_no)),
  ];

  billsBody.innerHTML = combined.map((r) => `
    <tr>
      <td>${escapeHtml(r.bill_no)}</td>
      <td>${escapeHtml(r.customer_name || '-')}</td>
      <td>${Number(r.bw_pages || 0)}</td>
      <td>${Number(r.color_pages || 0)}</td>
      <td>${Number(r.total || 0).toFixed(2)}</td>
      <td>${r._pending ? 'Pending Sync' : 'Synced'}</td>
    </tr>
  `).join('');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({
    '&': '&', '<': '<', '>': '>', '"': '"', "'": '''
  }[m]));
}

async function flushQueue() {
  updateQueueBadge();
  if (!supabase || !navigator.onLine) return;

  const queue = readJson(QUEUE_KEY, []);
  if (!queue.length) return;

  const remaining = [];
  for (const item of queue) {
    // Duplicate guard: bill_no unique index තියෙන විට ignoreDuplicates: true
    const { error } = await supabase
      .from('bills')
      .upsert([item], { onConflict: 'bill_no', ignoreDuplicates: true });
    if (error) remaining.push(item);
  }
  writeJson(QUEUE_KEY, remaining);
  updateQueueBadge();
}

async function loadBills() {
  const cached = readJson(CACHE_KEY, []);
  renderBills(cached);

  if (!supabase) {
    syncStatusEl.textContent = 'Local Mode (Add Supabase keys in app.js)';
    return;
  }

  const { data, error } = await supabase
    .from('bills')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    syncStatusEl.textContent = 'Offline / DB Error';
    return;
  }

  writeJson(CACHE_KEY, data || []);
  renderBills(data || []);
  syncStatusEl.textContent = 'Live Synced';
}

billForm.addEventListener('input', computeTotal);

billForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const billNo = billForm.billNo.value.trim();
  if (!billNo) return;

  const payload = {
    bill_no: billNo,
    customer_name: billForm.customerName.value.trim() || 'Walk-in',
    bw_pages: Number(billForm.bwPages.value) || 0,
    color_pages: Number(billForm.colorPages.value) || 0,
    total: computeTotal(),
  };

  const queue = readJson(QUEUE_KEY, []);
  if (queue.some((q) => q.bill_no === payload.bill_no)) {
    alert('මේ Bill No එක දැනටමත් queue එකේ තියෙනවා.');
    return;
  }

  queue.unshift(payload);
  writeJson(QUEUE_KEY, queue);
  renderBills(readJson(CACHE_KEY, []));
  await flushQueue();
  await loadBills();
  billForm.reset();
  billForm.bwRate.value = 10;
  billForm.colorRate.value = 50;
  computeTotal();
});

syncNowBtn.addEventListener('click', async () => {
  await flushQueue();
  await loadBills();
});

printBtn.addEventListener('click', () => window.print());

window.addEventListener('online', async () => {
  await flushQueue();
  await loadBills();
});

if (supabase) {
  supabase
    .channel('bills-realtime')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'bills' }, () => {
      loadBills();
    })
    .subscribe((status) => {
      syncStatusEl.textContent = status === 'SUBSCRIBED' ? 'Realtime Connected' : status;
    });
}

computeTotal();
updateQueueBadge();
loadBills();

// Calendar months in India, independent of the server's local timezone.
const monthOf = date => new Date(date.getTime() + 330 * 60000).toISOString().slice(0, 7);
function nextMonth(month) {
  const [y,m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

function paymentDates(month, now = new Date()) {
  if (month && (typeof month !== 'string' || !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month))) return null;
  const dates = { lte: now };
  if (month) {
    dates.gte = new Date(month + '-01T00:00:00+05:30');
    dates.lt = new Date(nextMonth(month) + '-01T00:00:00+05:30');
  }
  return [{ paidAt: dates }, { paidAt: null, createdAt: dates }];
}

function salesReport(records, now, canSeeRevenue, plans) {
  const current = monthOf(now);
  const buyers = new Set();
  const monthly = new Map();
  function bucket(month) {
    return {
      month, purchases: 0, newBuyers: 0, repeat: 0, grants: 0, trials: 0,
      plans: Object.fromEntries(plans.map(p => [p, { purchases: 0 }])),
    };
  }
  const total = bucket('all');
  const rows = records.map(row => ({ ...row, date: row.paidAt ?? row.createdAt }))
    .filter(row => row.paymentStatus === 'completed' && row.date <= now &&
      (plans.includes(row.planSlug) || row.planSlug === 'trial'))
    .sort((a,b) => a.date - b.date || a.id - b.id);
  let otherCurrency = 0;
  for (const row of rows) {
    const month = monthOf(row.date);
    if (row.amount > 0 && row.currency !== 'INR') { otherCurrency++; continue; }
    if (!monthly.has(month)) monthly.set(month, bucket(month));
    for (const b of [total, monthly.get(month)]) {
      if (row.planSlug === 'trial') { b.trials++; continue; }
      if (row.amount === 0) { b.grants++; continue; }
      if (!(row.amount > 0)) continue;
      b.purchases++;
      b[buyers.has(row.userId) ? 'repeat' : 'newBuyers']++;
      const plan = b.plans[row.planSlug];
      plan.purchases++;
      const paise = Math.round(row.amount * 100);
      b.paise = (b.paise || 0) + paise;
      plan.paise = (plan.paise || 0) + paise;
    }
    if (row.amount > 0 && row.planSlug !== 'trial') buyers.add(row.userId);
  }
  function finish(b) {
    for (const item of [b, ...Object.values(b.plans)]) {
      if (canSeeRevenue) item.revenue = (item.paise || 0) / 100;
      delete item.paise;
    }
    return b;
  }
  const months = [];
  for (let key = monthly.keys().next().value || current; key <= current; key = nextMonth(key)) {
    months.push(finish(monthly.get(key) || bucket(key)));
  }
  return { months, total: finish(total), otherCurrency, asOf: now, currency: 'INR' };
}

async function loadSales(prisma, plans, canSeeRevenue, now = new Date()) {
  // One subscription per successful approval. Never add payment requests a second time.
  const records = await prisma.userSubscription.findMany({
    where: { paymentStatus: 'completed', planSlug: { in: [...plans, 'trial'] } },
    select: { id: true, userId: true, paymentStatus: true, planSlug: true, amount: true,
      currency: true, paidAt: true, createdAt: true },
  });
  return salesReport(records, now, canSeeRevenue, plans);
}

module.exports = { salesReport, loadSales, paymentDates };

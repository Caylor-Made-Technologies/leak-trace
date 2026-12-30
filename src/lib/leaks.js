import { cat, isMoved } from './categories.js'
import { merchantKey, prettyMerchant } from './categorize.js'
import { addMonths, daysBetween, monthKey } from './dates.js'
import { byCategory, inMonth } from './stats.js'

// Finds the places money slips away in `month`. Each leak says how much it cost
// this month, what that is per year, and how much could realistically be saved.
//   kind: subscriptions | duplicate | small | jump | fees

const isSpend = (t) => t.type === 'expense' && !isMoved(t.category)
// Matched against the merchant key. "max" only counts on its own ("max", "hbo max"), not "office max".
const STREAMING = /^(max|hbo max)$|\b(netflix|hulu|disney|hbo|paramount|peacock|prime video|youtube tv|apple tv|crunchyroll|espn|fubo|sling|dazn|philo|starz|showtime|britbox)\b/

export function findLeaks(allTxns, month) {
  const txns = inMonth(allTxns, month).filter(isSpend)
  const prev = inMonth(allTxns, addMonths(month, -1)).filter(isSpend)
  const yearly = new Map(findYearly(allTxns, month).map((y) => [y.key, y]))
  const leaks = []

  // 1. Recurring charges: same merchant, similar amount, in 2+ of the last 3 months,
  //    plus anything categorized as a subscription this month.
  // Bills you need (rent, utilities, phone, insurance, car payment) recur too,
  // but they aren't leaks, so only "wants" count here.
  const recurring = findRecurring(allTxns, month).filter((r) => cat(r.category).group === 'wants' && r.category !== 'fees')
  const subs = new Map()
  for (const r of recurring) subs.set(r.key, r)
  for (const t of txns) {
    if (t.category !== 'subscriptions') continue
    const key = merchantKey(t.description)
    if (!subs.has(key)) subs.set(key, { key, name: prettyMerchant(key), amount: t.amount, months: 1, lastDate: t.date })
  }
  // Yearly charges for wants (a domain, a warranty, a membership) that landed this month.
  for (const y of yearly.values()) {
    if (subs.has(y.key) || monthKey(y.lastDate) !== month) continue
    if (cat(y.category).group !== 'wants' || y.category === 'fees') continue
    subs.set(y.key, { key: y.key, name: y.name, amount: y.amount, months: 1, lastDate: y.lastDate })
  }
  const subList = [...subs.values()]
    .filter((s) => txns.some((t) => merchantKey(t.description) === s.key))
    // A yearly charge (Amazon Prime, a domain, a warranty) counts as 1/12 per month,
    // not its whole price every month.
    .map((s) => {
      const y = yearly.get(s.key)
      if (!y || s.months > 1) return { ...s, monthly: s.amount }
      return { ...s, yearly: true, increase: y.increase, was: y.was, monthly: Math.round(s.amount / 12) }
    })
  if (subList.length) {
    const monthly = subList.reduce((sum, s) => sum + s.monthly, 0)
    const hikes = subList.filter((s) => s.increase > 0)
    const streaming = subList.filter((s) => STREAMING.test(s.key))
    let detail = 'Streaming, apps, memberships and other bills that renew on their own. Cancel the ones you forgot about.'
    if (hikes.length) detail += ` ${hikes.length === 1 ? `${hikes[0].name} went up` : `${hikes.length} of them went up`} in price lately.`
    if (streaming.length >= 3) detail += ` You pay for ${streaming.length} streaming services. Many people keep one and pause the rest, then switch every few months.`
    leaks.push({
      id: 'subscriptions',
      kind: 'subscriptions',
      emoji: '🔁',
      title: `${subList.length} recurring charge${subList.length > 1 ? 's' : ''}`,
      detail,
      monthly,
      savable: Math.round(monthly * 0.5),
      items: subList
        .sort((a, b) => b.monthly - a.monthly)
        .map((s) => ({ label: s.name, amount: s.amount, monthly: s.monthly, note: subNote(s) })),
    })
  }

  // 2. Possible double charges: same merchant + same amount within 3 days.
  //    Three identical charges are two extra, not three pairs.
  const dupes = []
  const groups = new Map()
  for (const t of [...txns].sort((a, b) => a.date.localeCompare(b.date))) {
    if (t.amount < 500 || ['eating_out', 'coffee', 'convenience', 'gas', 'groceries'].includes(t.category)) continue
    const k = `${merchantKey(t.description)}|${t.amount}`
    const list = groups.get(k) || []
    list.push(t)
    groups.set(k, list)
  }
  for (const list of groups.values()) {
    let cluster = [list[0]]
    const flush = () => {
      if (cluster.length < 2) return
      const extra = cluster.length - 1
      const dates = cluster.map((t) => t.date)
      dupes.push({
        label: prettyMerchant(merchantKey(cluster[0].description)),
        amount: cluster[0].amount * extra,
        note: extra === 1 ? `${dates[0]} and ${dates[1]}` : `charged ${cluster.length} times: ${dates.join(', ')}`,
      })
    }
    for (const t of list.slice(1)) {
      if (daysBetween(cluster[0].date, t.date) <= 3) cluster.push(t)
      else { flush(); cluster = [t] }
    }
    flush()
  }
  if (dupes.length) {
    const monthly = dupes.reduce((s, d) => s + d.amount, 0)
    leaks.push({
      id: 'duplicates',
      kind: 'duplicate',
      emoji: '👯',
      title: `Possible double charge${dupes.length > 1 ? 's' : ''}`,
      detail: 'Same place, same amount, a few days apart. Check your bank app; if it was a mistake, the merchant or bank can refund it.',
      monthly,
      savable: monthly,
      items: dupes,
    })
  }

  // 3. Small purchases that add up (fast food, gas station snacks, coffee, and
  //    any merchant visited 4+ times with an average under $25).
  const smallByCat = new Map()
  for (const t of txns) {
    if (!cat(t.category).smallLeak || t.amount > 4000) continue
    const row = smallByCat.get(t.category) || { total: 0, count: 0, merchants: new Map() }
    row.total += t.amount
    row.count += 1
    const k = merchantKey(t.description)
    row.merchants.set(k, (row.merchants.get(k) || 0) + t.amount)
    smallByCat.set(t.category, row)
  }
  for (const [id, row] of smallByCat) {
    if (row.count < 3 || row.total < 2500) continue
    const c = cat(id)
    const avg = Math.round(row.total / row.count)
    leaks.push({
      id: `small-${id}`,
      kind: 'small',
      emoji: c.emoji,
      title: `${c.label}: ${row.count} trips`,
      detail: `About ${fmtDollars(avg)} each time. Small buys feel free, but they stack up fast.`,
      monthly: row.total,
      savable: Math.round(row.total * 0.5),
      category: id,
      items: [...row.merchants]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([k, amt]) => ({ label: prettyMerchant(k), amount: amt })),
    })
  }
  const frequent = new Map()
  for (const t of txns) {
    if (cat(t.category).smallLeak || ['groceries', 'gas', 'housing', 'utilities', 'subscriptions', 'fees', 'transfer', 'savings', 'debt'].includes(t.category)) continue
    if (yearly.has(merchantKey(t.description))) continue
    const k = merchantKey(t.description)
    const row = frequent.get(k) || { total: 0, count: 0, category: t.category }
    row.total += t.amount
    row.count += 1
    frequent.set(k, row)
  }
  for (const [k, row] of frequent) {
    if (row.count < 4 || row.total / row.count > 2500) continue
    leaks.push({
      id: `frequent-${k}`,
      kind: 'small',
      emoji: cat(row.category).emoji,
      title: `${prettyMerchant(k)}: ${row.count} visits`,
      detail: 'Lots of small trips to the same place.',
      monthly: row.total,
      savable: Math.round(row.total * 0.5),
      category: row.category,
      items: [],
    })
  }

  // 4. Categories that jumped vs last month (up 25%+ and at least $40 more).
  if (prev.length) {
    const before = new Map(byCategory(prev).map((r) => [r.id, r.total]))
    for (const r of byCategory(txns)) {
      if (['housing', 'savings', 'debt', 'fees', 'subscriptions', 'transfer'].includes(r.id)) continue
      const was = before.get(r.id) || 0
      const diff = r.total - was
      if (diff >= 4000 && (was === 0 ? r.total >= 7500 : diff / was >= 0.25)) {
        leaks.push({
          id: `jump-${r.id}`,
          kind: 'jump',
          emoji: '📈',
          title: `${r.label} jumped${was ? ` ${Math.round((diff / was) * 100)}%` : ''}`,
          detail: `${fmtDollars(was)} last month → ${fmtDollars(r.total)} this month.`,
          monthly: diff,
          savable: diff,
          category: r.id,
          items: [],
        })
      }
    }
  }

  // 5. Fees: overdraft, ATM, late fees, interest. Every dollar here is avoidable.
  const fees = txns.filter((t) => t.category === 'fees')
  if (fees.length) {
    const monthly = fees.reduce((s, t) => s + t.amount, 0)
    leaks.push({
      id: 'fees',
      kind: 'fees',
      emoji: '⚠️',
      title: `${fees.length} fee${fees.length > 1 ? 's' : ''} and interest charge${fees.length > 1 ? 's' : ''}`,
      detail: 'Overdraft, ATM, late fees and interest. Low-balance alerts, autopay and in-network ATMs stop most of these.',
      monthly,
      savable: monthly,
      items: fees.map((t) => ({ label: t.description, amount: t.amount, note: t.date })),
    })
  }

  return leaks
    .map((l) => ({ ...l, yearly: l.monthly * 12, yearlySavable: l.savable * 12 }))
    .sort((a, b) => b.savable - a.savable)
}

const NOT_RECURRING = ['groceries', 'gas', 'eating_out', 'coffee', 'convenience', 'shopping', 'transfer']

// Merchants charged a similar amount in 2+ of the 3 months ending at `month`.
// `increase` is how much the newest charge went up from the one before it
// (0 when it didn't), so price hikes can be pointed out.
export function findRecurring(allTxns, month) {
  const months = [addMonths(month, -2), addMonths(month, -1), month]
  const seen = new Map()
  for (const t of allTxns) {
    if (!isSpend(t)) continue
    const m = monthKey(t.date)
    if (!months.includes(m)) continue
    if (NOT_RECURRING.includes(t.category)) continue
    const k = merchantKey(t.description)
    const row = seen.get(k) || { key: k, charges: [] }
    row.charges.push(t)
    seen.set(k, row)
  }
  const out = []
  for (const row of seen.values()) {
    const ms = new Set(row.charges.map((c) => monthKey(c.date)))
    if (ms.size < 2) continue
    const sorted = [...row.charges].sort((a, b) => b.date.localeCompare(a.date))
    const latest = sorted[0]
    // The older charges must be steady. The newest may be close to them, or a
    // price hike (higher, up to 2.5x), which is pointed out below.
    const older = sorted.filter((c) => monthKey(c.date) !== monthKey(latest.date))
    const ref = older.length ? older : sorted
    const max = Math.max(...ref.map((c) => c.amount))
    const min = Math.min(...ref.map((c) => c.amount))
    const tol = (m) => Math.max(300, m * 0.15)
    if (max - min > tol(max)) continue
    const close = Math.abs(latest.amount - max) <= tol(max) || Math.abs(latest.amount - min) <= tol(max)
    const hike = latest.amount > max && latest.amount <= max * 2.5
    if (!close && !hike) continue
    const before = older[0]
    const increase = before && isHike(before.amount, latest.amount) ? latest.amount - before.amount : 0
    out.push({
      key: row.key,
      name: prettyMerchant(row.key),
      amount: latest.amount,
      months: ms.size,
      lastDate: latest.date,
      category: latest.category,
      increase,
      was: increase ? before.amount : null,
    })
  }
  return out
}

// Merchants charged once a year: a similar amount 11 to 13 months before the
// newest charge, and nothing from them in the months between. The newest charge
// is in the 13 months ending at `month`.
export function findYearly(allTxns, month) {
  const first = addMonths(month, -25)
  const byKey = new Map()
  for (const t of allTxns) {
    if (!isSpend(t) || NOT_RECURRING.includes(t.category)) continue
    const m = monthKey(t.date)
    if (m < first || m > month) continue
    const k = merchantKey(t.description)
    const list = byKey.get(k) || []
    list.push(t)
    byKey.set(k, list)
  }
  const out = []
  for (const [key, list] of byKey) {
    if (list.length < 2) continue
    const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date))
    const latest = sorted[0]
    if (monthKey(latest.date) < addMonths(month, -12)) continue
    const lm = monthKey(latest.date)
    const prev = sorted.find((c) => monthKey(c.date) <= addMonths(lm, -11))
    if (!prev || monthKey(prev.date) < addMonths(lm, -13)) continue
    // Nothing in the months between (a repeat charge in the renewal month itself doesn't count).
    const between = sorted.filter((c) => monthKey(c.date) !== lm && c.date > prev.date)
    if (between.length) continue
    if (Math.abs(latest.amount - prev.amount) > Math.max(500, latest.amount * 0.2)) continue
    out.push({
      key,
      name: prettyMerchant(key),
      amount: latest.amount,
      lastDate: latest.date,
      category: latest.category,
      yearly: true,
      increase: isHike(prev.amount, latest.amount) ? latest.amount - prev.amount : 0,
      was: isHike(prev.amount, latest.amount) ? prev.amount : null,
    })
  }
  return out
}

// A price hike is at least $1 and at least 5% more than before.
function isHike(before, after) {
  return after - before >= 100 && (after - before) / before >= 0.05
}

function subNote(s) {
  const parts = []
  if (s.yearly) parts.push(`yearly charge, about ${fmtCents(s.monthly)}/month`)
  else parts.push(s.months > 1 ? `charged ${s.months} months in a row` : 'this month')
  if (s.increase > 0) parts.push(`up ${fmtCents(s.increase)} (was ${fmtCents(s.was)})`)
  return parts.join(' · ')
}

function fmtCents(cents) {
  return '$' + (cents / 100).toFixed(2)
}

function fmtDollars(cents) {
  return '$' + Math.round(cents / 100).toLocaleString('en-US')
}

// Predicts recurring charges due in the next `days` days (bills and subscriptions),
// from the last time each one was charged. Yearly renewals are looked for further
// ahead (`yearlyDays`), since they're bigger and easy to forget.
export function upcomingCharges(allTxns, today, days = 14, yearlyDays = 30) {
  const month = today.slice(0, 7)
  const out = []
  for (const r of findRecurring(allTxns, month)) {
    let next = addMonthsToDate(r.lastDate, 1)
    while (next < today) next = addMonthsToDate(next, 1)
    const inDays = daysBetween(today, next)
    if (inDays <= days) out.push({ ...r, next, inDays })
  }
  const monthly = new Set(out.map((u) => u.key))
  for (const y of findYearly(allTxns, month)) {
    if (monthly.has(y.key)) continue
    const next = addMonthsToDate(y.lastDate, 12)
    const inDays = daysBetween(today, next)
    if (inDays >= 0 && inDays <= yearlyDays) out.push({ ...y, next, inDays })
  }
  return out.sort((a, b) => a.inDays - b.inDays)
}

function addMonthsToDate(iso, n) {
  const [y, m, d] = iso.split('-').map(Number)
  const last = new Date(y, m - 1 + n + 1, 0).getDate()
  const dt = new Date(y, m - 1 + n, Math.min(d, last))
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

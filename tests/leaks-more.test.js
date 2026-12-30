// Leak rules added in the Dec 2026 update. Uses no packages, so it runs anywhere.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { categorize } from '../src/lib/categorize.js'
import { isMoved, isValidCategory } from '../src/lib/categories.js'
import { findLeaks, findRecurring, findYearly, upcomingCharges } from '../src/lib/leaks.js'
import { byCategory, byGroup, totals, typicalLeftover } from '../src/lib/stats.js'

const T = (date, description, dollars, type = 'expense', category) => {
  const amount = Math.round(dollars * 100)
  return { date, description, amount, type, category: category ?? categorize({ description, amount, type }) }
}

test('card payments and transfers between your own accounts are not income or spending', () => {
  const c = (description, type) => categorize({ description, amount: 50000, type })
  assert.equal(c('PAYMENT THANK YOU-MOBILE', 'income'), 'transfer_in')
  assert.equal(c('Payment - Thank You', 'income'), 'transfer_in')
  assert.equal(c('AUTOPAY PAYMENT RECEIVED', 'income'), 'transfer_in')
  assert.equal(c('ONLINE TRANSFER FROM SAV ••••1234', 'income'), 'transfer_in')
  assert.equal(c('ONLINE TRANSFER TO CHK ••••4421', 'expense'), 'own_transfer')
  // real income and real spending stay what they were
  assert.equal(c('ACME CO PAYROLL PPD ID 123', 'income'), 'paycheck')
  assert.equal(c('XYZ CORP PPD ID 99', 'income'), 'paycheck')
  assert.equal(c('DIRECT DEP ADP', 'income'), 'paycheck')
  assert.equal(c('Zelle from John', 'income'), 'income_other')
  assert.equal(c('TRANSFER TO SAVINGS', 'expense'), 'savings')
  assert.equal(c('VENMO PAYMENT', 'expense'), 'transfer')
  assert.equal(c('CAPITAL ONE CARD PAYMENT', 'expense'), 'debt')

  assert.ok(isMoved('transfer_in') && isMoved('own_transfer') && !isMoved('transfer') && !isMoved('nope'))
  assert.ok(isValidCategory('transfer_in', 'income') && !isValidCategory('transfer_in', 'expense'))
  assert.ok(isValidCategory('own_transfer', 'expense') && !isValidCategory('own_transfer', 'income'))

  const txns = [
    T('2026-10-01', 'PAYROLL', 2000, 'income'),
    T('2026-10-03', 'PAYMENT THANK YOU', 500, 'income'),
    T('2026-10-04', 'ONLINE TRANSFER TO CHK', 300),
    T('2026-10-05', 'ONLINE TRANSFER TO CHK', 300),
    T('2026-10-06', 'WALMART SUPERCENTER', 100),
  ]
  assert.deepEqual(totals(txns), { income: 200000, spending: 10000, left: 190000 })
  assert.deepEqual(byCategory(txns).map((r) => r.id), ['groceries'])
  assert.deepEqual(byGroup(txns), { needs: 10000, wants: 0, saving: 0 })
  assert.equal(typicalLeftover(txns, '2026-10'), 190000)
  // two same-day transfers of the same amount are not a double charge
  assert.ok(!findLeaks(txns, '2026-10').some((l) => l.kind === 'duplicate'))
})

test('three identical charges are two extra, not three pairs', () => {
  const txns = [
    T('2026-10-10', 'GYM MEMBERSHIP', 20), T('2026-10-11', 'GYM MEMBERSHIP', 20), T('2026-10-12', 'GYM MEMBERSHIP', 20),
    // a fourth one two weeks later starts its own group and stands alone
    T('2026-10-26', 'GYM MEMBERSHIP', 20),
    T('2026-10-02', 'STEAM GAMES', 30), T('2026-10-04', 'STEAM GAMES', 30),
  ]
  const dup = findLeaks(txns, '2026-10').find((l) => l.kind === 'duplicate')
  assert.equal(dup.monthly, 4000 + 3000)
  assert.equal(dup.items.length, 2)
  const gym = dup.items.find((i) => i.label === 'Gym Membership')
  assert.equal(gym.amount, 4000)
  assert.match(gym.note, /charged 3 times/)
  assert.equal(dup.items.find((i) => i.label === 'Steam Games').note, '2026-10-02 and 2026-10-04')
})

test('subscription price hikes are pointed out', () => {
  const txns = [
    T('2026-08-03', 'NETFLIX.COM', 15.49), T('2026-09-03', 'NETFLIX.COM', 15.49), T('2026-10-03', 'NETFLIX.COM', 17.99),
    T('2026-09-05', 'SPOTIFY', 11.99), T('2026-10-05', 'SPOTIFY', 11.99),
  ]
  const r = findRecurring(txns, '2026-10')
  const netflix = r.find((x) => x.key === 'netflix')
  assert.equal(netflix.increase, 250)
  assert.equal(netflix.was, 1549)
  assert.equal(r.find((x) => x.key === 'spotify').increase, 0)
  const sub = findLeaks(txns, '2026-10').find((l) => l.kind === 'subscriptions')
  assert.match(sub.detail, /Netflix went up/)
  assert.match(sub.items.find((i) => i.label === 'Netflix').note, /up \$2\.50 \(was \$15\.49\)/)
  // a cents-level wobble is not a hike
  const wobble = [T('2026-09-03', 'NETFLIX.COM', 15.49), T('2026-10-03', 'NETFLIX.COM', 15.99)]
  assert.equal(findRecurring(wobble, '2026-10')[0].increase, 0)
})

test('yearly charges count as 1/12 a month and show up before they renew', () => {
  const txns = [
    T('2025-11-14', 'AMAZON PRIME', 139, 'expense', 'subscriptions'),
    T('2026-11-14', 'AMAZON PRIME', 139, 'expense', 'subscriptions'),
    T('2025-12-20', 'NORTON', 99.99), // yearly, renews Dec 20
    T('2026-11-03', 'NETFLIX.COM', 15.49), T('2026-10-03', 'NETFLIX.COM', 15.49),
  ]
  const y = findYearly(txns, '2026-11')
  assert.deepEqual(y.map((x) => x.key).sort(), ['amazon prime'])
  const sub = findLeaks(txns, '2026-11').find((l) => l.kind === 'subscriptions')
  const prime = sub.items.find((i) => i.label === 'Amazon Prime')
  assert.equal(prime.monthly, Math.round(13900 / 12))
  assert.match(prime.note, /yearly charge/)
  assert.equal(sub.monthly, Math.round(13900 / 12) + 1549)

  // Norton charged once a year ago: due again within 30 days of Dec 1
  const up = upcomingCharges(txns, '2026-12-01')
  const norton = up.find((u) => u.key === 'norton')
  assert.ok(!norton, 'one charge alone is not a pattern')
  const twice = [...txns, T('2024-12-20', 'NORTON', 99.99)]
  const up2 = upcomingCharges(twice, '2026-12-01')
  // 2024-12 and 2025-12 make a yearly pattern; next is 2026-12-20
  const n2 = up2.find((u) => u.key === 'norton')
  assert.equal(n2.next, '2026-12-20')
  assert.equal(n2.inDays, 19)
  assert.ok(n2.yearly)
  // monthly things that are charged every month are never "yearly"
  assert.ok(!findYearly(twice, '2026-11').some((x) => x.key === 'netflix'))
})

test('three or more streaming services get a tip', () => {
  const txns = []
  for (const m of ['2026-09', '2026-10']) for (const d of ['NETFLIX.COM', 'HULU', 'DISNEY PLUS', 'PEACOCK']) txns.push(T(`${m}-05`, d, 9.99))
  const sub = findLeaks(txns, '2026-10').find((l) => l.kind === 'subscriptions')
  assert.match(sub.detail, /4 streaming services/)
})

test('backup reminder and storage helpers', async () => {
  const { backupDue, isStorageError, requestPersist, snoozeUntil } = await import('../src/lib/storageHealth.js')
  const DAY = 86_400_000
  const now = Date.UTC(2026, 11, 30)
  assert.equal(backupDue({ txnCount: 5, now }), null, 'too little data to bother')
  assert.equal(backupDue({ txnCount: 40, firstSaved: now - 2 * DAY, now }), null, 'first week is quiet')
  assert.deepEqual(backupDue({ txnCount: 40, firstSaved: now - 9 * DAY, now }), { never: true, days: null })
  assert.equal(backupDue({ txnCount: 40, lastBackup: now - 10 * DAY, now }), null)
  assert.deepEqual(backupDue({ txnCount: 40, lastBackup: now - 45 * DAY, now }), { never: false, days: 45 })
  assert.equal(backupDue({ txnCount: 40, lastBackup: now - 45 * DAY, snoozedUntil: snoozeUntil(now - DAY), now }), null)
  assert.ok(backupDue({ txnCount: 40, lastBackup: now - 45 * DAY, snoozedUntil: now - 1, now }))

  assert.ok(isStorageError({ name: 'OpenFailedError' }))
  assert.ok(isStorageError({ name: 'DatabaseClosedError', inner: { name: 'QuotaExceededError' } }))
  assert.ok(!isStorageError(new TypeError('x')))
  assert.ok(!isStorageError(null))

  assert.equal(await requestPersist({}), false)
  assert.equal(await requestPersist({ storage: { persisted: async () => true, persist: async () => false } }), true)
  assert.equal(await requestPersist({ storage: { persisted: async () => false, persist: async () => true } }), true)
  assert.equal(await requestPersist({ storage: { persist: async () => { throw new Error('no') } } }), false)
})

test('size budget finds the first-load files in index.html', async () => {
  const { initialAssets } = await import('../scripts/size-budget.mjs')
  const html = '<script type="module" crossorigin src="./assets/index-abc.js"></script><link rel="modulepreload" crossorigin href="./assets/react-x.js"><link rel="stylesheet" href="./assets/index-y.css"><link rel="manifest" href="./manifest.webmanifest"><link rel="icon" href="icons/a.svg"><script src="https://evil.example/x.js"></script>'
  assert.deepEqual(initialAssets(html), ['assets/index-abc.js', 'assets/react-x.js', 'assets/index-y.css'])
})

test('money from people, apps and clients stays income (review cases)', () => {
  const inc = (d) => categorize({ description: d, amount: 5000, type: 'income' })
  for (const d of ['ZELLE PAYMENT RECEIVED FROM JANE DOE', 'REAL TIME TRANSFER FROM ACME LLC', 'RTP TRANSFER FROM UBER', 'ONLINE TRANSFER FROM JOHN SMITH', 'Instant Transfer from Venmo', 'PAYMENT RECEIVED - CLIENT INVOICE 1042', 'TX TWC UI EPAYMENT', 'PAYMENT RECEIVED SQUARE']) {
    assert.equal(inc(d), 'income_other', d)
  }
  assert.equal(inc('DIRECT DEPOSIT ACME CORP'), 'paycheck')
  assert.equal(inc('CAPITAL ONE MOBILE PYMT'), 'transfer_in')
  assert.equal(inc('TRANSFER FROM SAVINGS'), 'transfer_in')
  const out = (d) => categorize({ description: d, amount: 5000, type: 'expense' })
  assert.equal(out('INTERNAL TRANSFER TO LOAN 01'), 'debt')
  assert.equal(out('INTERNAL TRANSFER TO CHK'), 'own_transfer')
})

test('big price hikes and yearly edge cases (review cases)', () => {
  const hulu = [T('2026-08-05', 'HULU', 9.99), T('2026-09-05', 'HULU', 9.99), T('2026-10-05', 'HULU', 17.99)]
  const r = findRecurring(hulu, '2026-10')
  assert.equal(r.length, 1)
  assert.equal(r[0].increase, 800)
  // a store with wildly different amounts is still not "recurring"
  assert.equal(findRecurring([T('2026-09-05', 'PLANET FITNESS', 10), T('2026-10-05', 'PLANET FITNESS', 90)], '2026-10').length, 0)

  // Office Max is not a streaming service
  const shops = []
  for (const m of ['2026-09', '2026-10']) for (const d of ['OFFICE MAX', 'HULU', 'ESPN PLUS']) shops.push(T(`${m}-05`, d, 9.99, 'expense', 'subscriptions'))
  assert.doesNotMatch(findLeaks(shops, '2026-10').find((l) => l.kind === 'subscriptions').detail, /streaming/)

  // a repeat charge in the renewal month doesn't break the yearly pattern
  const prime = [T('2025-11-14', 'AMAZON PRIME', 139, 'expense', 'subscriptions'), T('2026-11-10', 'AMAZON PRIME', 139, 'expense', 'subscriptions'), T('2026-11-12', 'AMAZON PRIME', 139, 'expense', 'subscriptions')]
  assert.equal(findYearly(prime, '2026-11').length, 1)

  // $1 on a $500 bill is not a price hike
  const ins = [T('2025-10-02', 'STATE FARM', 500), T('2026-10-02', 'STATE FARM', 501)]
  assert.equal(findYearly(ins, '2026-10')[0].increase, 0)

  // a yearly "want" outside the subscriptions category still counts as 1/12 a month
  const domain = [T('2025-11-03', 'GODADDY DOMAINS', 180), T('2026-11-03', 'GODADDY DOMAINS', 180)]
  const sub = findLeaks(domain, '2026-11').find((l) => l.kind === 'subscriptions')
  assert.equal(sub.monthly, 1500)
})

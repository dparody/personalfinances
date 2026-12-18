export const types = [
  "Current",
  "Savings",
  "Investment",
  "Fixed Deposit",
  "Government Debentures",
  "Credit Card",
];
export const uid = () => crypto.randomUUID();
export const empty = () => ({
  version: 1,
  accounts: [],
  entries: [],
  statements: [],
  schedules: [],
});
export function ensure(ok, err) {
  if (!ok) throw new Error(err);
}
export function money(s) {
  const m = String(s)
    .trim()
    .match(/^([+-]?)(\d{1,13})(?:[.,](\d{1,2})0*)?$/);
  ensure(
    m,
    "Enter an amount with up to two decimal places and no thousands separators.",
  );
  return (
    (m[1] === "-" ? -1 : 1) *
    (Number(m[2]) * 100 + Number((m[3] || "").padEnd(2, "0")))
  );
}
export function validDate(d) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    !isNaN(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d
  );
}
export const signed = (e, a) =>
  e.a === a ? e.value : (e.received ?? -e.value);
export const belongs = (e, a) => e.a === a || e.b === a;
export function register(db, account) {
  const a = account.id;
  const reconciled = new Map(
    db.statements
      .filter((s) => s.a === a)
      .flatMap((s) => s.items.map((id) => [id, s.date])),
  );
  let balance = account.opening;
  const rows = db.entries
    .filter((e) => belongs(e, a))
    .sort((x, y) => x.date.localeCompare(y.date))
    .map((e) => {
      const value = signed(e, a);
      balance += value;
      return {
        e,
        value,
        balance,
        rec: reconciled.get(e.id),
        other: e.b ? (e.a === a ? e.b : e.a) : null,
      };
    });
  return { balance, rows, reconciled };
}
export const locked = (db, id) =>
  db.statements.some((s) => s.items.includes(id));
export function check(db) {
  const bad = "Invalid ledger or backup. Changes were not saved.";
  const str = (v) => typeof v === "string" && v.length <= 65536;
  const validId = (v) => str(v) && /^[a-z0-9-]{1,64}$/i.test(v);
  ensure(
    db.version === 1 &&
      ["accounts", "entries", "statements", "schedules"].every((k) =>
        Array.isArray(db[k]),
      ),
    bad,
  );
  if (db.categories) {
    ensure(
      Array.isArray(db.categories) &&
        db.categories.every(str) &&
        db.categories.includes(uncategorised) &&
        new Set(db.categories.map(norm)).size === db.categories.length,
      bad,
    );
    const keys = new Set();
    for (const r of db.payeeRules || []) {
      ensure(
        str(r.payee) &&
          r.payee.trim() &&
          db.categories.includes(r.cat) &&
          !keys.has(norm(r.payee)),
        bad,
      );
      keys.add(norm(r.payee));
    }
  }
  const bankNames = new Set();
  for (const bank of db.institutions || []) {
    ensure(
      str(bank.name) &&
        bank.name.trim() &&
        !bankNames.has(bank.name) &&
        ["address", "phone", "email", "notes"].every(
          (k) => bank[k] == null || str(bank[k]),
        ),
      bad,
    );
    bankNames.add(bank.name);
  }
  const map = new Map(),
    entries = new Map(),
    keys = new Set(),
    source = new Set(),
    last = new Map(),
    marks = new Set(),
    names = new Set();
  for (const a of db.accounts) {
    ensure(
      validId(a.id) &&
        !map.has(a.id) &&
        str(a.bank) &&
        a.bank.trim() &&
        str(a.name) &&
        a.name.trim() &&
        types.includes(a.type) &&
        Number.isSafeInteger(a.opening) &&
        ["GBP", "EUR", "USD"].includes(a.currency),
      bad,
    );
    ensure(
      ["number", "sortCode", "iban", "swift"].every(
        (k) => a[k] == null || str(a[k]),
      ),
      bad,
    );
    const n = JSON.stringify([
      a.bank.trim().toLowerCase(),
      a.name.trim().toLowerCase(),
    ]);
    ensure(
      !names.has(n),
      "This institution already has an account with that name.",
    );
    names.add(n);
    if (a.source) {
      ensure(
        str(a.source) && str(a.tail) && !source.has(a.source),
        "This OFX account is already linked to another register.",
      );
      source.add(a.source);
    }
    if (a.hint)
      ensure(validDate(a.hint.date) && Number.isSafeInteger(a.hint.end), bad);
    map.set(a.id, a);
  }
  for (const e of db.entries) {
    ensure(
      validId(e.id) &&
        !entries.has(e.id) &&
        map.has(e.a) &&
        Number.isSafeInteger(e.value) &&
        validDate(e.date) &&
        [e.payee, e.cat, e.memo, e.ref].every(str),
      bad,
    );
    if (e.b)
      ensure(
        e.a !== e.b &&
          e.value < 0 &&
          map.has(e.b) &&
          (map.get(e.a).currency === map.get(e.b).currency
            ? (e.received ?? -e.value) === -e.value
            : Number.isSafeInteger(e.received) && e.received > 0),
        "Choose two different accounts and valid transfer amounts.",
      );
    else ensure(e.payee.trim(), "Enter a payee or description.");
    if (e.bond) validateBond(e.bond, e, map.get(e.b || e.a));
    for (const [a, k] of Object.entries(e.bank || {})) {
      const key = JSON.stringify([a, k]);
      ensure(
        belongs(e, a) && str(k) && k && !keys.has(key),
        "Duplicate or misplaced OFX transaction ID.",
      );
      keys.add(key);
    }
    entries.set(e.id, e);
  }
  for (const p of db.schedules) {
    ensure(
      validId(p.id) &&
        !keys.has(p.id) &&
        map.has(p.a) &&
        validDate(p.date) &&
        frequencies.includes(p.freq) &&
        str(p.payee) &&
        p.payee.trim() &&
        str(p.memo) &&
        str(p.cat) &&
        Number.isSafeInteger(p.value) &&
        p.value < 0 &&
        Number.isInteger(p.anchor) &&
        p.anchor >= 1 &&
        p.anchor <= 31 &&
        (!p.until || validDate(p.until)),
      bad,
    );
    keys.add(p.id);
  }
  for (const s of db.statements) {
    ensure(
      validDate(s.date) &&
        map.has(s.a) &&
        Array.isArray(s.items) &&
        Number.isSafeInteger(s.end),
      bad,
    );
    const prev = last.get(s.a);
    ensure(
      !prev || prev.date <= s.date,
      "Reopen more recent statements first.",
    );
    ensure(s.manualLater === undefined || Array.isArray(s.manualLater), bad);
    const exceptions = new Set(s.manualLater);
    ensure(exceptions.size === (s.manualLater?.length ?? 0), bad);
    let sum = prev?.end ?? map.get(s.a).opening;
    for (const id of s.items) {
      const e = entries.get(id),
        key = s.a + ":" + id;
      ensure(e && belongs(e, s.a) && !marks.has(key), bad);
      ensure(
        e.date > s.date === exceptions.delete(id),
        "Entries after the statement date must be selected individually.",
      );
      marks.add(key);
      sum += signed(e, s.a);
      ensure(Number.isSafeInteger(sum), bad);
    }
    ensure(exceptions.size === 0, bad);
    ensure(
      sum === s.end,
      "The reconciled amounts do not balance. Reopen the affected statement first.",
    );
    last.set(s.a, s);
  }
  for (const a of db.accounts)
    ensure(
      register(db, a).rows.every((r) => Number.isSafeInteger(r.balance)),
      "Balance exceeds the supported limit.",
    );
  return db;
}
export function saveEntry(db, e) {
  const i = db.entries.findIndex((x) => x.id === e.id);
  ensure(
    !locked(db, e.id),
    "Reopen the statement before changing a reconciled entry.",
  );
  if (i < 0) db.entries.push(e);
  else {
    const old = db.entries[i];
    if (old.bank)
      for (const a of Object.keys(old.bank))
        ensure(
          belongs(e, a) && signed(e, a) === signed(old, a),
          "Keep the imported amount and its account when linking an OFX transfer.",
        );
    db.entries[i] = e;
  }
}
export function removeEntry(db, id) {
  ensure(
    !locked(db, id),
    "Reopen the statement before deleting a reconciled entry.",
  );
  db.entries = db.entries.filter((e) => e.id !== id);
}
export function review(db, a, statement) {
  ensure(
    !a.source || !statement.source || a.source === statement.source,
    "The OFX account number differs from the linked account.",
  );
  ensure(
    !statement.currency || a.currency === statement.currency,
    "The OFX currency differs from the account currency.",
  );
  ensure(
    (a.type === "Credit Card") === statement.card,
    "Choose an account matching the OFX statement type.",
  );
  const existing = db.entries.filter((e) => belongs(e, a.id));
  const ids = new Set(existing.map((e) => e.bank?.[a.id]).filter(Boolean));
  const byValue = new Map();
  for (const e of existing)
    if (!e.bank?.[a.id]) {
      const key = signed(e, a.id);
      if (!byValue.has(key)) byValue.set(key, []);
      byValue.get(key).push(e);
    }
  return statement.rows.map((r) => {
    const dup = ids.has(r.key);
    ids.add(r.key);
    const matches = dup
      ? []
      : (byValue.get(r.value) || []).filter(
          (e) =>
            Math.abs(Date.parse(r.date) - Date.parse(e.date)) <= 5 * 86400000,
        );
    return {
      r,
      dup,
      matches,
      action: dup ? "skip" : matches.length ? "review" : "new",
    };
  });
}
export function applyImport(db, a, statement, plan) {
  const used = new Set();
  for (const { r, dup, matches, action } of plan) {
    if (dup || action === "skip") continue;
    if (action === "new") {
      const { key, ...fields } = r;
      db.entries.push({
        ...fields,
        cat: defaultCategory(db, r.payee, r.cat),
        id: uid(),
        a: a.id,
        bank: { [a.id]: key },
      });
    } else {
      const e = db.entries.find((x) => x.id === action);
      ensure(
        e && matches.some((x) => x.id === action) && !used.has(action),
        "Choose a different register entry for each match.",
      );
      used.add(action);
      e.bank = { ...e.bank, [a.id]: r.key };
    }
  }
  if (statement.source) {
    a.source = statement.source;
    a.tail = statement.tail;
  }
  if (statement.hint && (!a.hint || a.hint.date <= statement.hint.date))
    a.hint = statement.hint;
}

// Keep explicit post-cutoff choices separate from everything a bulk action can select.
export class Reconciliation {
  constructor(reg, account, previous, date) {
    ensure(
      validDate(date) && (!previous || date >= previous.date),
      "Choose a date on or after the last statement.",
    );
    this.account = account.id;
    this.date = date;
    this.base = previous?.end ?? account.opening;
    this.due = [];
    this.later = [];
    for (const row of reg.rows) {
      if (row.rec) continue;
      (row.e.date <= date ? this.due : this.later).push(row);
    }
    this.manualLater = new Set();
    this.selectAll(true);
  }
  selectAll(checked) {
    this.selected = new Set(checked ? this.due.map((r) => r.e.id) : []);
  }
  toggle(row, checked) {
    const later = row.e.date > this.date;
    ensure(
      (later ? this.later : this.due).includes(row),
      "This transaction is not outstanding.",
    );
    const set = later ? this.manualLater : this.selected;
    if (checked) set.add(row.e.id);
    else set.delete(row.e.id);
  }
  get laterValue() {
    return this.later.reduce(
      (v, r) => (this.manualLater.has(r.e.id) ? v + BigInt(r.value) : v),
      0n,
    );
  }
  get balance() {
    return this.due.reduce(
      (v, r) => (this.selected.has(r.e.id) ? v + BigInt(r.value) : v),
      BigInt(this.base) + this.laterValue,
    );
  }
  match(end) {
    const result = autoMatch(
      this.due,
      BigInt(end) - BigInt(this.base) - this.laterValue,
    );
    if (result.ids) this.selected = new Set(result.ids);
    return result.mode;
  }
  statement(end) {
    ensure(
      Number.isSafeInteger(end) && BigInt(end) === this.balance,
      "The selected entries must match the statement ending balance.",
    );
    const items = this.due
      .filter((r) => this.selected.has(r.e.id))
      .map((r) => r.e.id);
    const manualLater = this.later
      .filter((r) => this.manualLater.has(r.e.id))
      .map((r) => r.e.id);
    return {
      a: this.account,
      date: this.date,
      end,
      items: [...items, ...manualLater],
      ...(manualLater.length ? { manualLater } : {}),
    };
  }
}

// Exact-cent subset search limited to the supplied eligible rows.
export function autoMatch(rows, target) {
  const sum = rows.reduce((x, r) => x + BigInt(r.value), 0n);
  target = BigInt(target);
  if (sum === target) return { mode: "all", ids: rows.map((r) => r.e.id) };
  if (
    !rows.length ||
    target > rows.reduce((v, r) => v + BigInt(Math.max(r.value, 0)), 0n) ||
    target < rows.reduce((v, r) => v + BigInt(Math.min(r.value, 0)), 0n)
  )
    return { mode: "none" };
  if (rows.length > 65) return { mode: "limit" };
  let paths = new Map([[0n, { prev: null }]]);
  for (const r of rows) {
    const next = new Map(paths);
    for (const [v, path] of paths) {
      const key = v + BigInt(r.value);
      next.set(key, next.has(key) || !path ? null : { prev: path, id: r.e.id });
      if (next.get(target) === null) return { mode: "multiple" };
      if (next.size > 55000) return { mode: "limit" };
    }
    paths = next;
  }
  if (!paths.has(target)) return { mode: "none" };
  const ids = [];
  for (let p = paths.get(target); p?.id; p = p.prev) ids.push(p.id);
  return { mode: "unique", ids };
}
export const frequencies = [
  "Daily",
  "Weekly",
  "Fortnightly",
  "Every 4 weeks",
  "Monthly",
  "Every 2 months",
  "Quarterly",
  "Every 6 months",
  "Yearly",
];
export function advance(p) {
  const index = frequencies.indexOf(p.freq);
  ensure(index >= 0, "Invalid repeat interval.");
  const d = new Date(p.date);
  if (index < 4) d.setUTCDate(d.getUTCDate() + [1, 7, 14, 28][index]);
  else {
    d.setUTCMonth(d.getUTCMonth() + [1, 2, 3, 6, 12][index - 4] + 1, 0);
    d.setUTCDate(Math.min(p.anchor, d.getUTCDate()));
  }
  return d.toISOString().slice(0, 10);
}
export function postDue(db, today) {
  let count = 0;
  for (const p of db.schedules) {
    while (!p.paused && p.date <= today && (!p.until || p.date <= p.until)) {
      ensure(
        ++count <= 20000,
        "More than 20,000 payments due. Choose a later first payment date.",
      );
      db.entries.push({
        id: uid(),
        schedule: p.id,
        a: p.a,
        date: p.date,
        payee: p.payee,
        value: p.value,
        cat: defaultCategory(db, p.payee, p.cat),
        memo: p.memo,
        ref: "",
      });
      p.date = advance(p);
    }
  }
  return count;
}

export function institutions(db) {
  const byName = new Map((db.institutions || []).map((x) => [x.name, x]));
  for (const a of db.accounts)
    if (!byName.has(a.bank)) byName.set(a.bank, { name: a.bank });
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export function setInstitution(db, item, original = "") {
  const list = institutions(db);
  const name = item.name.trim();
  ensure(
    name &&
      !list.some(
        (x) =>
          x.name !== original && x.name.toLowerCase() === name.toLowerCase(),
      ),
    "Choose a unique institution name.",
  );
  db.institutions = [
    ...list.filter((x) => x.name !== original),
    { ...item, name },
  ];
  if (original)
    for (const a of db.accounts) if (a.bank === original) a.bank = name;
}
export function validateBond(b, e, a) {
  ensure(
    a.type === "Government Debentures" &&
      Number.isSafeInteger(b.amount) &&
      b.amount > 0 &&
      ["GBP", "EUR", "USD"].includes(b.currency),
    "Invalid bond amount, account or currency.",
  );
  ensure(
    b.currency !== a.currency || b.amount === signed(e, a.id),
    "The bond amount must agree with its register entry.",
  );
  ensure(signed(e, a.id) > 0, "A bond purchase must have a positive value.");
  const imported = !!e.purchase;
  ensure(
    (imported && b.rate === "") ||
      (/^\d{1,3}(?:\.\d{1,8})?$/.test(b.rate) && Number(b.rate) <= 100),
    "Enter an annual interest rate from 0 to 100%.",
  );
  ensure(
    ["Variable", "Fixed income"].includes(b.period) ||
      (imported && b.period === ""),
    "Choose a fixed income or variable period.",
  );
  ensure(
    (imported && !b.expiry) ||
      (validDate(b.expiry) && (imported || b.expiry >= e.date)),
    "Expiration must be on or after the purchase date.",
  );
}

export const uncategorised = "Uncategorised";
export const norm = (s) =>
  s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
export function initCategories(db) {
  if (!db.categories) {
    const names = [
      "Groceries",
      "Dining",
      "Transport",
      "Salary",
      "Transfer",
      "Bills",
      "Housing",
      "Leisure",
      "Shopping",
      "Health",
      "Interest",
      "Travel",
      "Dividends",
      "Other",
      "Bond purchase",
      "Investment purchase",
      ...(db.money?.categories || []),
      ...db.entries.map((e) => e.cat),
      ...db.schedules.map((e) => e.cat),
    ];
    const byName = new Map([[norm(uncategorised), uncategorised]]);
    for (const n of names)
      if (n?.trim() && !byName.has(norm(n))) byName.set(norm(n), n.trim());
    db.categories = [...byName.values()];
    for (const e of [...db.entries, ...db.schedules])
      e.cat = byName.get(norm(e.cat)) || uncategorised;
  }
  db.payeeRules ??= [];
}
export function changeCategory(db, old, name) {
  initCategories(db);
  ensure(
    old !== uncategorised,
    "Uncategorised is the fallback for deleted categories.",
  );
  if (old) ensure(db.categories.includes(old), "Category missing.");
  if (name != null) {
    name = name.trim();
    ensure(
      name && name.length <= 240,
      "Enter a category name of up to 240 characters.",
    );
    ensure(
      !db.categories.some((c) => c !== old && norm(c) === norm(name)),
      "This category already exists.",
    );
  }
  if (old) {
    db.categories = db.categories.filter((c) => c !== old);
    for (const e of [...db.entries, ...db.schedules, ...db.payeeRules])
      if (e.cat === old) e.cat = name || uncategorised;
    if (!name)
      db.payeeRules = db.payeeRules.filter((r) => r.cat !== uncategorised);
  }
  if (name) db.categories.push(name);
}
export function defaultCategory(db, payee, fallback = uncategorised) {
  const match =
    payee && db.payeeRules?.find((r) => norm(r.payee) === norm(payee));
  return (
    match?.cat ||
    (!db.categories || db.categories.includes(fallback)
      ? fallback
      : uncategorised)
  );
}
export function assignCategory(db, id, cat, scope) {
  initCategories(db);
  const e = db.entries.find((e) => e.id === id);
  ensure(e && db.categories.includes(cat), "Choose a valid category.");
  e.cat = cat;
  if (scope === "one") return;
  ensure(
    e.payee.trim() && ["future", "all"].includes(scope),
    "Choose a named payee.",
  );
  const key = norm(e.payee);
  db.payeeRules = db.payeeRules.filter((r) => norm(r.payee) !== key);
  if (cat !== uncategorised) db.payeeRules.push({ payee: e.payee, cat });
  for (const p of db.schedules) if (norm(p.payee) === key) p.cat = cat;
  if (scope === "all")
    for (const item of db.entries) if (norm(item.payee) === key) item.cat = cat;
}
export function editDetails(db, id, { date, payee, memo, ref, cat }) {
  const e = db.entries.find((e) => e.id === id);
  ensure(
    e && validDate(date) && (e.b || payee.trim()),
    "Enter a valid date and payee.",
  );
  ensure(!db.categories || db.categories.includes(cat), "Choose a category.");
  if (e.date !== date) {
    for (const s of db.statements.filter((s) => s.items.includes(id))) {
      const later = new Set(s.manualLater || []);
      if (date > s.date) later.add(id);
      else later.delete(id);
      if (later.size) s.manualLater = [...later];
      else delete s.manualLater;
    }
  }
  Object.assign(e, {
    date,
    payee: payee.trim(),
    memo: memo.trim(),
    ref: ref.trim(),
    cat,
  });
}
export function deletePosting(db, id, accountId) {
  const e = db.entries.find((x) => x.id === id);
  ensure(
    e &&
      belongs(e, accountId) &&
      !db.statements.some((s) => s.a === accountId && s.items.includes(id)),
    "Reopen this statement to delete the entry.",
  );
  if (!locked(db, id)) return removeEntry(db, id);
  // The opposite leg is reconciled. Keep its posting and statement link intact.
  const other = e.a === accountId ? e.b : e.a;
  ensure(other, "No linked transfer found.");
  e.value = signed(e, other);
  e.a = other;
  delete e.b;
  delete e.received;
  if (e.bank) delete e.bank[accountId];
  e.payee ||= "Transfer";
  e.unlinkedTransfer = true;
}
export function categoryReport(db, ids, from, to) {
  const groups = [new Map(), new Map()];
  for (const e of db.entries) {
    if (
      !ids.has(e.a) ||
      e.date < from ||
      e.date > to ||
      e.b ||
      e.bond ||
      e.purchase ||
      e.adjustment ||
      e.unlinkedTransfer ||
      !e.value
    )
      continue;
    const group = groups[e.value > 0 ? 0 : 1],
      cat = e.cat || uncategorised;
    if (!group.has(cat))
      group.set(cat, { name: cat, total: 0, payees: new Map() });
    const c = group.get(cat),
      key = norm(e.payee),
      p = c.payees.get(key) || { name: e.payee, total: 0 };
    p.total += Math.abs(e.value);
    c.total += Math.abs(e.value);
    c.payees.set(key, p);
    ensure(
      Number.isSafeInteger(c.total),
      "Category total exceeds the supported limit.",
    );
  }
  const desc = (a, b) => b.total - a.total || a.name.localeCompare(b.name);
  return groups.map((g) =>
    [...g.values()]
      .sort(desc)
      .map((c) => ({ ...c, payees: [...c.payees.values()].sort(desc) })),
  );
}
export function statementReport(db, account, from, to) {
  const reg = register(db, account),
    rows = reg.rows.filter((r) => r.e.date >= from && r.e.date <= to);
  const opening =
    reg.rows.findLast((r) => r.e.date < from)?.balance ?? account.opening;
  return { rows, opening, end: rows.at(-1)?.balance ?? opening };
}
export function finishStatement(db, plan, end, adjust = 0) {
  const account = db.accounts.find((a) => a.id === plan.account);
  const prev = db.statements.findLast((s) => s.a === plan.account);
  ensure(
    account &&
      plan.base === (prev?.end ?? account.opening) &&
      Number.isSafeInteger(adjust) &&
      BigInt(end) === plan.balance + BigInt(adjust),
    "Check your statement and confirm the difference.",
  );
  const s = plan.statement(end - adjust);
  if (adjust) {
    s.end = end;
    s.adjustment = adjust;
    if (!prev) account.opening += adjust;
    else {
      const id = uid();
      const day = new Date(prev.date);
      day.setUTCDate(day.getUTCDate() + 1);
      const start =
        prev.date === s.date ? s.date : day.toISOString().slice(0, 10);
      db.entries.unshift({
        id,
        a: s.a,
        date: start,
        adjustment: true,
        payee: "Opening balance adjustment",
        cat: uncategorised,
        ref: "",
        memo: "Statement ending " + s.date,
        value: adjust,
      });
      s.adjustmentId = id;
      s.items.unshift(id);
    }
  }
  ensure(s.items.length || prev?.date !== s.date, "No new entries selected.");
  db.statements.push(s);
}
export function reopenStatement(db, id) {
  const i = db.statements.findLastIndex((s) => s.a === id);
  ensure(i >= 0, "No statement to reopen.");
  const [s] = db.statements.splice(i, 1);
  if (s.adjustmentId)
    db.entries = db.entries.filter((e) => e.id !== s.adjustmentId);
  else if (s.adjustment)
    db.accounts.find((a) => a.id === id).opening -= s.adjustment;
}

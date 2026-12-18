const crypto = require("node:crypto"),
  zlib = require("node:zlib");
const reader = require("./money-reader.cjs");
function expect(ok, reason) {
  if (!ok)
    throw Error(
      reason ||
        "This Money backup uses an unsupported record layout. No records were saved.",
    );
}
function verify(data, { check, register }) {
  check(data);
  const m = data.money;
  expect(
    m?.format === 1 && m.controls.length === data.accounts.length,
    "Missing Money import controls.",
  );
  for (const a of data.accounts) {
    const c = m.controls.find((x) => x.id === a.id),
      reg = register(data, a);
    expect(
      c &&
        c.rows === reg.rows.length &&
        c.end === reg.balance &&
        c.reconciled === reg.reconciled.size,
      "The converted register failed a balance check.",
    );
  }
  return data;
}
const index = (list, key) => new Map((list || []).map((r) => [r[key], r]));
const day = (s) => s?.slice(0, 10);
const isoDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(day(s)) ? day(s) : "");
function enrich(db, t) {
  if (!db.money || db.money.detailsVersion) return db;
  if (!t)
    [t] = JSON.parse(
      zlib.gunzipSync(Buffer.from(db.money.archive, "base64"), {
        maxOutputLength: 256 * 1024 * 1024,
      }),
    );
  const maps = index(t.XMAPACCT, "hacct"),
    addresses = index(t.ADDR, "haddr"),
    securities = index(t.SEC, "hsec");
  db.institutions ??= [];
  for (const f of t.FI || []) {
    const ad = addresses.get(f.haddr) || {};
    if (!f.szFull || db.institutions.some((b) => b.name === f.szFull)) continue;
    db.institutions.push({
      name: f.szFull,
      address:
        [
          ad.mAddr1,
          ad.mAddr2,
          ad.mAddr3,
          ad.mCity,
          ad.mState,
          ad.mPostalCode,
          ad.mCountry,
        ]
          .filter(Boolean)
          .join("\n") ||
        ad.mFreeForm ||
        "",
      phone: ad.mPhoneWork || ad.mPhoneHome || "",
      email: ad.mAddrEmail || "",
      notes: f.mComment || "",
    });
  }
  for (const a of db.accounts) {
    const map = maps.get(a.moneyId);
    if (!map) continue;
    a.number ??= map.szNum?.trim() || "";
    a.sortCode ??= /^\d{6}$/.test(map.szBankId) ? map.szBankId : "";
    a.iban ??= /^[A-Z]{2}\d{2}[A-Z\d]{11,30}$/i.test(a.number) ? a.number : "";
  }
  for (const e of db.entries) {
    if (!e.purchase || e.bond) continue;
    const a = db.accounts.find((a) => a.id === e.a);
    if (a.type !== "Government Debentures") continue;
    const s = securities.get(e.purchase.security) || {};
    e.bond = {
      amount: e.value,
      currency: a.currency,
      rate: s.dIntRate == null ? "" : String(s.dIntRate),
      period: /\bfixed\b/i.test(s.szFull)
        ? "Fixed income"
        : /\b(variable|floating)\b/i.test(s.szFull)
          ? "Variable"
          : "",
      expiry: isoDay(s.dtMaturity),
    };
  }
  db.money.detailsVersion = 1;
  return db;
}
function convert({ tables: t, archive }, fns) {
  const required = ["ACCT", "CAT", "PAY", "TRN", "CRNC"];
  expect(required.every((n) => Array.isArray(t[n])));
  const { money } = fns;
  const cents = (row, k = "amt") => money(row[k] ?? "0");
  const accounts = [],
    entries = [],
    statements = [],
    controls = [],
    holdings = [];
  const ac = index(t.ACCT, "hacct"),
    tx = index(t.TRN, "htrn"),
    cats = index(t.CAT, "hcat"),
    pay = index(t.PAY, "hpay"),
    ccy = index(t.CRNC, "hcrnc"),
    inst = index(t.FI, "hfi"),
    inv = index(t.TRN_INV, "htrn"),
    sec = index(t.SEC, "hsec"),
    maps = index(t.XMAPACCT, "hacct"),
    stmt = index(t.STMT, "hstmt");
  const aid = (k) => "money-" + k;
  expect(
    tx.size === t.TRN.length &&
      ac.size === t.ACCT.length &&
      !t.TRN_SPLIT?.length,
    "Split transactions or duplicate identifiers require a separate migration.",
  );
  expect(
    t.TRN.every((r) => (r.frq ?? -1) === -1 && [0, 1, 2].includes(r.cs)),
    "This file contains unsupported scheduled or unposted Money transactions.",
  );
  function category(k) {
    const path = [],
      seen = new Set();
    for (let c = cats.get(k); c; c = cats.get(c.hcatParent)) {
      expect(!seen.has(c.hcat));
      seen.add(c.hcat);
      if (c.nLevel || !path.length) path.unshift(c.szFull);
    }
    return path.join(" / ");
  }
  for (const [k, b] of ac) {
    if (b.fWatch) continue;
    const currency = ccy.get(b.hcrnc)?.szIsoCode,
      name = b.szFull;
    expect(
      ["GBP", "USD", "EUR"].includes(currency),
      "Unsupported currency in this Money backup.",
    );
    const type =
      b.at === 5
        ? /deben|government bond|gilt/i.test(name)
          ? "Government Debentures"
          : "Investment"
        : b.at === 1 || /credit card/i.test(name)
          ? "Credit Card"
          : /fixed.*deposit|time deposit/i.test(name)
            ? "Fixed Deposit"
            : /saving/i.test(name)
              ? "Savings"
              : "Current";
    const a = {
      id: aid(k),
      moneyId: k,
      name,
      type,
      currency,
      bank: inst.get(b.hfi)?.szFull || "No institution recorded",
      opening: cents(b, "amtOpen"),
    };
    if (b.at === 5) a.bookCost = true;
    if (ac.get(b.hacctRel)?.at === 5) a.investmentCash = true;
    const map = maps.get(k),
      n = map?.szNum?.trim();
    if (n) {
      a.tail = n.slice(-4);
      a.source = crypto
        .createHash("sha256")
        .update(
          JSON.stringify([
            type === "Credit Card",
            map.szBankId?.trim() || "",
            n,
          ]),
        )
        .digest("hex");
    }
    accounts.push(a);
  }
  const edges = new Map(),
    links = new Map(),
    positions = new Map();
  for (const { htrnFrom: i, htrnLink: j } of t.TRN_XFER || []) {
    expect(tx.has(i) && tx.has(j) && !edges.has(i) && !edges.has(j));
    edges.set(i, j);
    edges.set(j, i);
  }
  for (const r of [...t.TRN].sort((a, b) => a.htrn - b.htrn)) {
    const i = r.htrn;
    if (links.has(i)) continue;
    const e = {
      id: "tr-" + i,
      date: day(r.dt),
      a: aid(r.hacct),
      value: cents(r),
      cat: category(r.hcat) || "Uncategorised",
      payee: pay.get(r.lHpay)?.szFull || "",
      ref: r.szId || "",
      memo: r.mMemo || "",
      moneyIds: [i],
    };
    if (edges.has(i)) {
      const other = tx.get(edges.get(i));
      expect(
        other.hacctLink === r.hacct &&
          other.hacct === r.hacctLink &&
          other.dt === r.dt,
        "Transfer legs do not agree.",
      );
      const [from, to] = cents(r) < 0 ? [r, other] : [other, r];
      expect(cents(from) < 0 && cents(to) > 0);
      Object.assign(e, {
        a: aid(from.hacct),
        b: aid(to.hacct),
        value: cents(from),
        received: cents(to),
        cat: "Transfer",
      });
      e.moneyIds.push(other.htrn);
    } else if (inv.has(i)) {
      const q = inv.get(i),
        s = sec.get(r.hsec);
      expect(
        s && r.act === 1 && q.qty > 0 && e.value > 0,
        "This Money backup includes unsupported securities activity. Only purchase lots are supported.",
      );
      e.payee = s.szFull;
      e.cat = "Investment purchase";
      e.purchase = { security: s.hsec, quantity: q.qty, price: q.dPrice };
      const id = r.hacct + "-" + r.hsec;
      if (!positions.has(id))
        positions.set(id, {
          id: s.hsec,
          account: r.hacct,
          name: s.szFull,
          currency: ccy.get(ac.get(r.hacct).hcrnc).szIsoCode,
          qty: 0,
          cost: 0,
          count: 0,
          maturity: isoDay(s.dtMaturity),
          rate: s.dIntRate,
        });
      const p = positions.get(id);
      p.qty += q.qty;
      p.cost += e.value;
      p.count++;
    } else {
      expect(!r.hacctLink);
      if (!e.payee.trim())
        e.payee =
          stmt.get(r.hstmtRel)?.szNamePay?.trim() || "No payee recorded";
    }
    for (const j of e.moneyIds) {
      const row = tx.get(j);
      expect(!links.has(j));
      links.set(j, e.id);
      if (row.mFiStmtId)
        (e.bank ??= {})[aid(row.hacct)] = "id:" + row.mFiStmtId;
    }
    entries.push(e);
  }
  expect(links.size === tx.size);
  for (const a of accounts) {
    const b = ac.get(a.moneyId),
      rr = t.TRN.filter((r) => r.hacct === a.moneyId),
      cleared = rr.filter((r) => r.cs === 2);
    const end = (rows) => a.opening + rows.reduce((v, r) => v + cents(r), 0);
    if (cleared.length) {
      expect(
        isoDay(b.dtEndRec) && end(cleared) === cents(b, "amtEndRec"),
        "A Money reconciliation does not balance. Complete any open reconciliation before backing up.",
      );
      statements.push({
        a: a.id,
        date: day(b.dtEndRec),
        end: cents(b, "amtEndRec"),
        items: cleared
          .sort((x, y) => x.dt.localeCompare(y.dt) || x.htrn - y.htrn)
          .map((r) => links.get(r.htrn)),
        legacy: true,
      });
    }
    controls.push({
      id: a.id,
      rows: rr.length,
      reconciled: cleared.length,
      end: end(rr),
    });
  }
  expect(controls.reduce((n, c) => n + c.rows, 0) === tx.size);
  for (const p of positions.values()) {
    const lots = (t.LOT || []).filter(
      (l) => l.hsec === p.id && l.hacct === p.account,
    );
    const totals = (t.SOQ || []).filter(
      (l) => l.hsec === p.id && l.hacct === p.account,
    );
    for (const [rows, key] of [
      [lots, "qty"],
      [totals, "dQty"],
    ])
      if (rows.length)
        expect(
          Math.abs(p.qty - rows.reduce((v, r) => v + r[key], 0)) < 0.000001,
          "Investment quantity mismatch.",
        );
    holdings.push(p);
  }
  const m = {
    format: 1,
    controls,
    holdings,
    archive,
    tables: Object.keys(t).length,
    recordCount: Object.values(t).reduce((n, v) => n + v.length, 0),
    payees: t.PAY.map((p) => p.szFull).filter(Boolean),
    categories: t.CAT.map((c) => category(c.hcat)),
    watch: t.ACCT.find((a) => a.fWatch)?.szFull || "Watch list",
    transferCount: edges.size / 2,
    entryCount: entries.length,
  };
  return verify(
    enrich(
      { version: 1, accounts, entries, statements, schedules: [], money: m },
      t,
    ),
    fns,
  );
}
async function recover(source, fns) {
  return convert(await reader.read(source), fns);
}
module.exports = {
  recover,
  convert,
  available: reader.available,
  verify,
  enrich,
};

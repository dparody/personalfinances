import {
  types,
  institutions,
  setInstitution,
  frequencies,
  ensure,
  validDate,
  money,
  uid,
  register,
  locked,
  saveEntry,
  review,
  applyImport,
  check,
  Reconciliation,
  initCategories,
  changeCategory,
  defaultCategory,
  norm,
  assignCategory,
  editDetails,
  deletePosting,
  finishStatement,
  reopenStatement,
  uncategorised,
  categoryReport,
  statementReport,
  postDue,
  belongs,
  signed,
} from "./ledger.js";
import { parseOFX } from "./ofx.js";
import { icons } from "./icons.js";
const $ = (s) => document.querySelector(s),
  root = $("#app"),
  dialog = $("dialog");
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (x) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        x
      ],
  );
const ic = (name, size = 17) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${icons[name] || icons.circle}</svg>`;
const btn = (act, title, icon = "", cls = "", id = "", tip = "") =>
  `<button type="button" data-action="${act}" data-id="${esc(id)}" class="${cls}" ${tip ? `title="${esc(tip)}" aria-label="${esc(tip)}"` : ""}>${icon ? ic(icon) : ""}${title}</button>`;
const opts = (list, val) =>
  list
    .map((x) => {
      const [v, label] = Array.isArray(x) ? x : [x, x];
      return `<option value="${esc(v)}" ${v === val ? "selected" : ""}>${esc(label)}</option>`;
    })
    .join("");
const inp = (n, label, val = "", attrs = "", span = "") =>
  `<label class="${span}">${label}<input name="${n}" value="${esc(val)}" ${attrs} ${attrs.includes("maxlength=") ? "" : 'maxlength="' + (n === "memo" ? 65536 : 240) + '"'}></label>`;
const sel = (n, label, items, v, attrs = "", span = "") =>
  `<label class="${span}">${label}<select name="${n}" ${attrs}>${opts(items, v)}</select></label>`;
const note = (s, cls = "") => `<div class="note ${cls}">${s}</div>`;
const iso = (d) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
const today = () => iso(new Date());
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});
const dt = (d) => dateFormat.format(new Date(d + "T12:00:00"));
const currencies = [
  ["GBP", "GBP  ·  British pound (£)"],
  ["EUR", "EUR  ·  Euro (€)"],
  ["USD", "USD  ·  US dollar ($)"],
];
const fmt = Object.fromEntries(
  currencies.map(([currency]) => [
    currency,
    new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    }),
  ]),
);
const cash = (n, c = A?.currency || "GBP") => fmt[c].format(n / 100);
const dec = (n) => (n / 100).toFixed(2);
const typeIcons = [
  "wallet",
  "piggy-bank",
  "chart-no-axes-combined",
  "lock-keyhole",
  "landmark",
  "credit-card",
];
const accIcon = (a) => typeIcons[types.indexOf(a.type)];
let env,
  db,
  A,
  view,
  reg,
  filter,
  regs,
  busy = false,
  toastTimer;
const account = (id) => db.accounts.find((a) => a.id === id);
const label = (a) => a.bank + " · " + a.name + " (" + a.currency + ")";
const accList = () => db.accounts.map((a) => [a.id, label(a)]);
const entryName = (e, a) =>
  e.b
    ? (e.a === a ? "To " : "From ") +
      account(e.a === a ? e.b : e.a).name +
      (e.payee ? " · " + e.payee : "")
    : e.payee;
const last = (a) => db.statements.findLast((s) => s.a === a);
function toast(s) {
  clearTimeout(toastTimer);
  $("#toast").hidden = false;
  $("#toast").textContent = s;
  toastTimer = setTimeout(() => ($("#toast").hidden = true), 4600);
}
function fail(e) {
  const el = $("#error");
  if (dialog.open && el) {
    el.textContent = e.message;
    el.hidden = false;
  } else toast(e.message);
}
async function call(k, v) {
  const { error, result } = await window.mymoney.call(k, v);
  ensure(!error, error);
  return result;
}
function reset() {
  filter = {
    state: "All",
    q: "",
    from: "",
    to: "",
    direction: "",
    category: "",
    asc: false,
    page: 0,
  };
}
const statuses = ["All", "Unreconciled", "Reconciled"];
function rememberView() {
  if (!env?.id || !db || !$("article")) return;
  // A visit to another section must not displace the last open account.
  if (!A && account(env.resume?.view)) return;
  const details = {
    id: env.id,
    view,
    filter: { ...filter },
    scroll: $("article").scrollTop,
    side: $("aside .scroll").scrollTop,
  };
  env.resume = details;
  call("remember", details).catch(fail);
}
document.addEventListener(
  "scroll",
  (e) => {
    if (e.target.matches?.("article, aside .scroll")) rememberView();
  },
  true,
);
function go(id) {
  view = id;
  A = account(id);
  reset();
  render();
}
async function load(obj) {
  if (!obj) return;
  if (obj.setup) return setup(obj);
  dialog.close();
  env = obj;
  db = env.db;
  A = reg = undefined;
  if (env.first) return firstInstance();
  initCategories(db);
  reportSettings = null;
  const saved = env.resume;
  const valid =
    saved &&
    (account(saved.view) ||
      ["overview", "repeat", "institutions", "categories", "reports"].includes(
        saved.view,
      ) ||
      (saved.view === "archive" && db.money));
  view = valid ? saved.view : db.money ? "archive" : "overview";
  A = account(view);
  reset();
  if (A && saved?.filter) {
    for (const key of Object.keys(filter)) {
      if (typeof saved.filter[key] === typeof filter[key])
        filter[key] = saved.filter[key];
    }
    if (!statuses.includes(filter.state)) filter.state = "All";
    if (!Number.isSafeInteger(filter.page) || filter.page < 0) filter.page = 0;
  }
  render();
  await due();
  if (valid) {
    $("article").scrollTop = saved.scroll || 0;
    $("aside .scroll").scrollTop = saved.side || 0;
    rememberView();
  }
  if (env.remembered === false)
    toast(
      "Could not save your place. Check the data folder and free disk space.",
    );
}
async function save(change, msg, move) {
  const scroll = $("article")?.scrollTop || 0;
  const next = structuredClone(db);
  change(next);
  const count = postDue(next, today());
  check(next);
  const rev = await call("save", { id: env.id, rev: env.rev, db: next });
  env.rev = rev;
  env.db = db = next;
  dialog.close();
  if (move) go(move);
  else {
    A = account(view);
    render();
    $("article").scrollTop = scroll;
  }
  if (msg || count)
    toast(
      [
        msg,
        count
          ? count + " recurring payment" + (count === 1 ? "" : "s") + " posted."
          : "",
      ]
        .filter(Boolean)
        .join("  "),
    );
}
async function due() {
  if (
    db.schedules.some(
      (p) => !p.paused && p.date <= today() && (!p.until || p.date <= p.until),
    )
  )
    await save(() => {});
}
function modal(
  title,
  body,
  action,
  onSubmit,
  { wide = false, left = "", cancel = "Cancel", sub = "" } = {},
) {
  dialog.className = wide ? "wide" : "";
  dialog.innerHTML = `<form><header><div><h2>${title}</h2><small>${sub || esc(env.name)}</small></div>${btn("close", "", "x", "icon", "", "Close")}</header><section>${body}</section><div id="error" role="alert" hidden></div><footer>${left}<div class="grow"></div>${btn("close", cancel)}${action ? `<button class="primary" id="submit">${action}</button>` : ""}</footer></form>`;
  if (!dialog.open) dialog.showModal();
  $("dialog section").scrollTop = 0;
  $("dialog form").onsubmit = (e) => {
    e.preventDefault();
    if (onSubmit)
      run(() => onSubmit(Object.fromEntries(new FormData(e.target)), e.target));
  };
}
function confirm(title, body, action, fn) {
  modal(title, body, action, fn);
  $("#submit").className = "danger";
}
async function run(fn) {
  if (busy) return;
  busy = true;
  try {
    if ($("#error")) $("#error").hidden = true;
    await fn();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}
function render() {
  regs = new Map(db.accounts.map((a) => [a.id, register(db, a)]));
  reg = regs.get(view);
  const banks = [...new Set(db.accounts.map((a) => a.bank))];
  const nav = (id, t, i) =>
    btn("go", t, i, "nav " + (view === id ? "active" : ""), id);
  document.title = env.name + " — Home Finances";
  root.innerHTML = `<aside>
 <div class="brand"><img src="mark.svg" alt="">Home Finances</div>
 ${btn("instances", `<span class="clip">${esc(env.name)}</span>${ic("chevrons-up-down", 15)}`, "layers-3", "instance")}
 <nav>${nav("overview", "Overview", "layout-dashboard")}${nav("institutions", "Institutions", "landmark")}${nav("repeat", "Recurring payments", "calendar-sync")}${nav("categories", "Categories", "tag")}${nav("reports", "Reports", "chart-pie")}${moneyNavigation()}</nav>
 <div class="navlabel">Accounts${btn("account", "", "plus", "icon", "", "Add account")}</div>
 <div class="scroll">${banks
   .map(
     (bank) =>
       `<div class="bank">${esc(bank)}</div>${db.accounts
         .filter((a) => a.bank === bank)
         .map((a) =>
           btn(
             "go",
             `<span class="clip">${esc(a.name)}</span><span class="sideamt">${cash(regs.get(a.id).balance, a.currency)}</span>`,
             accIcon(a),
             "nav acct " + (view === a.id ? "active" : ""),
             a.id,
             label(a),
           ),
         )
         .join("")}`,
   )
   .join("")}
 ${btn("account", "Add account", "plus", "nav add")}</div>
 <div class="tools">${btn("location", "Data location", "folder-open", "nav")}${btn("backup", "Backup &amp; restore", "hard-drive", "nav")}${btn("help", "Help &amp; shortcuts", "circle-help", "nav")}</div>
 </aside><main><div class="crumb">${ic("landmark", 16)} ${A ? `<span class="clip">${esc(A.bank)}</span>${ic("chevron-right", 14)}${A.type}` : "Personal finance"}<div class="grow"></div>${btn("instances", esc(env.name), "layers-3", "plain")}<span class="local">${ic("shield-check", 16)} Saved locally</span></div>
 <article>${A ? registerPage() : view === "reports" ? reportsPage() : view === "categories" ? categoryPage() : view === "institutions" ? institutionPage() : view === "repeat" ? recurringPage() : view === "archive" && db.money ? moneyPage() : overview()}</article>${A ? bottomActions() : ""}</main>`;
  if (view === "categories")
    $("#catSearch").oninput = (e) => {
      for (const row of document.querySelectorAll(".catTable tbody tr"))
        row.hidden = !norm(row.textContent).includes(norm(e.target.value));
    };
  if (A) drawRows();
  else rememberView();
}
function overview() {
  const totals = currencies
    .map(([c]) => [c, db.accounts.filter((a) => a.currency === c)])
    .filter((x) => x[1].length);
  return `<div class="heading"><div><h1>Overview</h1><small>${esc(env.name)}</small></div><div class="grow"></div>${btn("instances", "Instances", "layers-3")}${btn("account", "Add account", "plus", "primary")}</div>
 ${
   !totals.length
     ? emptyPanel(
         "landmark",
         "Add your first account",
         "Create an account with its opening balance, then import an OFX statement or enter transactions by hand.",
         btn("account", "Add account", "plus", "primary"),
       )
     : `<div class="totals">${totals
         .map(
           ([c, ac]) =>
             `<div class="panel"><small>Net balance · ${c}${ac.some((x) => x.bookCost) ? " · includes holdings at cost" : ""}</small><h2>${cash(
               ac.reduce((v, a) => v + regs.get(a.id).balance, 0),
               c,
             )}</h2><small>${ac.length} account${ac.length === 1 ? "" : "s"}</small></div>`,
         )
         .join("")}</div>
 ${charts(totals)}<div class="panel"><div class="bar"><h3>All accounts</h3></div><table><thead><tr><th>Account</th><th>Institution</th><th>Type</th><th>Currency</th><th class="num">Ending balance</th><th></th></tr></thead><tbody>${db.accounts.map((a) => `<tr data-action="go" data-id="${a.id}"><td><b>${esc(a.name)}</b></td><td>${esc(a.bank)}</td><td>${a.type}</td><td>${a.currency}</td><td class="num"><b>${cash(regs.get(a.id).balance, a.currency)}</b></td><td>${btn("go", "", "chevron-right", "icon", a.id, "Open account")}</td></tr>`).join("")}</tbody></table></div>`
 }`;
}
function emptyPanel(icon, title, s, action = "") {
  return `<div class="empty">${ic(icon, 32)}<h3>${title}</h3><p>${s}</p>${action}</div>`;
}
function spark() {
  const points = [A.opening, ...reg.rows.map((r) => r.balance)].slice(-45);
  if (points.length < 2) return "";
  const lo = Math.min(...points),
    hi = Math.max(...points),
    line = points
      .map((v, i) =>
        [
          (i * 118) / (points.length - 1),
          38 - (34 * (v - lo)) / (hi - lo || 1),
        ].join(","),
      )
      .join(" ");
  return `<svg class="spark" viewBox="-1 0 124 46"><title>Last ${points.length - 1} transactions</title><defs><linearGradient id="wash" x2="0%" y2="100%"><stop stop-color="#c88e54" stop-opacity=".25"/><stop offset="1" stop-color="#c88e54" stop-opacity="0"/></linearGradient></defs><polygon points="0,46 ${line} 118,46" fill="url(#wash)"/><polyline points="${line}" fill="none" stroke="#996e4d" stroke-width="2" stroke-linejoin="round"/><circle cx="118" cy="${line.split(",").at(-1)}" r="3.2" fill="#996e4d"/></svg>`;
}
function registerPage() {
  const open = reg.rows.filter((r) => !r.rec),
    s = last(A.id);
  return `<div class="heading"><div class="titleicon">${ic(accIcon(A), 26)}</div><div><div class="row"><h1>${esc(A.name)}</h1>${btn("account", "", "pencil", "icon", A.id, "Edit account")}</div><small>${A.currency}${A.number || A.tail ? " &nbsp; •••• " + esc((A.number || A.tail).slice(-4)) : ""} &nbsp; · &nbsp; ${reg.rows.length} transactions</small></div><div class="grow"></div>${btn("statement", "Statement", "file-text")}${btn("import", "Import OFX", "file-up")}</div>
 <div class="panel metrics">
 <div><div><small>${A.bookCost ? "Balance at cost" : "Ending balance"}</small><strong>${cash(reg.balance)}</strong><small>${A.type === "Credit Card" ? (reg.balance <= 0 ? "Outstanding debt" : "In credit") : "Opening " + cash(A.opening)}</small></div>${spark()}</div>
 <div><div><small>Unreconciled</small><strong>${cash(open.reduce((v, r) => v + r.value, 0))}</strong><small>${open.length} transaction${open.length === 1 ? "" : "s"}</small></div></div>
 <div><div><small>Last reconciled</small><strong class="date">${s ? dt(s.date) : "No statement"}</strong>${btn("history", s ? cash(s.end) + " · History" : "Statement history", "", "text")}</div>${btn("reconcile", "Reconcile", "circle-check-big", "tint")}</div></div>
 <div class="panel register"><div class="bar"><h3>${debenture(A) ? "Bonds &amp; transactions" : "Transactions"}</h3><div class="grow"></div><label class="search">${ic("search", 16)}<input id="search" placeholder="Search transactions" aria-label="Search transactions" value="${esc(filter.q)}"></label>${btn("filter", "Filters", "sliders-horizontal", isFiltered() ? "tint" : "")}</div>
 <div class="tabs">${statuses.map((state, i) => btn("state", state + ` <span>${[reg.rows.length, open.length, reg.rows.length - open.length][i]}</span>`, "", state === filter.state ? "selected" : "", state)).join("")}<div class="grow"></div>${isFiltered() || filter.q ? btn("clear", "Clear filters", "x", "text") : ""}</div><div id="rows"></div></div>`;
}
const isFiltered = () =>
  filter.state !== "All" ||
  filter.from ||
  filter.to ||
  filter.direction ||
  filter.category;
const sum = (rows, f) => rows.reduce((v, r) => v + f(r), 0);
function drawRows() {
  let rows = reg.rows.filter(
    ({ e, value, rec }) =>
      (filter.state === "All" || (filter.state === "Reconciled") === !!rec) &&
      (!filter.from || e.date >= filter.from) &&
      (!filter.to || e.date <= filter.to) &&
      (!filter.direction ||
        {
          in: value > 0,
          out: value < 0,
          transfer: e.b,
          ofx: e.bank?.[A.id],
          repeat: e.schedule,
        }[filter.direction]) &&
      (!filter.category || e.cat === filter.category) &&
      [
        entryName(e, A.id),
        e.bond?.period,
        e.bond?.expiry,
        e.bond?.rate,
        e.bond?.currency,
        e.bond ? dec(e.bond.amount) : "",
        e.cat,
        e.memo,
        e.ref,
        dec(value),
        cash(value),
        e.date,
        dt(e.date),
      ]
        .join(" ")
        .toLowerCase()
        .includes(filter.q.trim().toLowerCase()),
  );
  if (!filter.asc) rows.reverse();
  const size = 75,
    n = rows.length;
  filter.page = Math.min(filter.page, Math.max(0, Math.ceil(n / size) - 1));
  const start = filter.page * size;
  $("#rows").innerHTML = n
    ? `${
        debenture(A)
          ? bondTable(rows.slice(start, start + size))
          : `<table class="tx"><thead><tr><th>${btn("sort", "Date", filter.asc ? "arrow-up" : "arrow-down", "sort")}</th><th>Payee</th><th>Category</th><th class="center">Status</th><th class="num">Money out</th><th class="num">Money in</th><th class="num">Balance</th><th></th></tr></thead><tbody>
 ${rows
   .slice(start, start + size)
   .map(
     ({ e, value, rec, balance }) =>
       `<tr data-action="expand" data-id="${e.id}" aria-expanded="false" tabindex="0"><td class="dim">${dt(e.date)}</td><td>${lineName(e)}</td><td class="category">${btn("tagEntry", esc(e.cat), "", "text lineCat", e.id, "Change category")}</td><td class="center"><span class="${rec ? "ok" : "pending"}" title="${rec ? "Reconciled · " + dt(rec) : "Unreconciled"}" aria-label="${rec ? "Reconciled" : "Unreconciled"}">${ic(rec ? "circle-check" : "circle-dashed", 17)}</span></td><td class="num">${value < 0 ? cash(-value) : " "}</td><td class="num positive">${value >= 0 ? cash(value) : ""}</td><td class="num"><b>${cash(balance)}</b></td><td>${btn("entry", "", "ellipsis", "icon", e.id, "View or edit transaction")}</td></tr>`,
   )
   .join("")}</tbody></table>`
      }
 <div class="foot">${n > size ? btn("prev", "", "chevron-left", "icon", "", "Previous page") + (start + 1) + "–" + Math.min(n, start + size) + " of " + n + btn("next", "", "chevron-right", "icon", "", "Next page") : n + " transactions"}</div>`
    : emptyPanel(
        "list-filter",
        reg.rows.length ? "No matching transactions" : "No transactions yet",
        reg.rows.length
          ? "Try a different date, status or search."
          : debenture(A)
            ? "Select New bond below to record your first investment."
            : "Import an OFX file or add a transaction to start the register.",
        reg.rows.length
          ? btn("clear", "Clear filters")
          : debenture(A)
            ? ""
            : btn("import", "Import OFX", "file-up"),
      );
  rememberView();
}

function instances() {
  modal(
    "Switch instance",
    `<div class="choices">${env.list.map((x) => btn("switch", `<div><b>${esc(x.name)}</b><small>${x.money ? "Microsoft Money" : "Personal"} instance</small></div><div class="grow"></div>${x.id === env.id ? ic("check") : ic("chevron-right")}`, "layers-3", x.id === env.id ? "chosen" : "", x.id)).join("")}</div>${note("Instances keep separate accounts, recurring payments and statements. Home Finances reopens the last instance and account you viewed.")}${env.prepared ? btn("migrate", "Import Money backup", "book-open", "tint") : ""}`,
    null,
    null,
    { cancel: "Close", left: btn("create", "New instance", "plus", "primary") },
  );
}
function create(restore = false) {
  modal(
    restore ? "Restore as a new instance" : "New instance",
    `<div class="grid">${inp("name", "Instance name", "", 'required maxlength="48" placeholder="e.g. Household" autofocus', "full")}${restore ? inp("password", "Backup password", "", 'type="password" required minlength="10"', "full") : ""}</div>${note(restore ? "Choose a .homefinances, .mymoney or .harbour backup. For a Microsoft Money .mbf file, choose Import Money backup. Existing instances stay unchanged." : "The new instance will start empty. Add your accounts after creating it.")}`,
    restore ? "Choose backup" : "Create instance",
    async (f) =>
      load(
        await call(restore ? "restore" : "create", {
          name: f.name,
          password: f.password,
        }),
      ),
  );
}
function backup() {
  modal(
    "Backup &amp; restore",
    `<div class="autoBack"><div><b>Automatic backups</b><small>All instances on every normal exit</small></div>${btn("snapshots", "View backups", "history", "tint")}</div><p>Save an encrypted copy of <b>${esc(env.name)}</b>. Keep the password somewhere safe. A forgotten password cannot be recovered.</p><div class="grid">${inp("password", "Backup password", "", 'type="password" minlength="10" placeholder="At least 10 characters" required', "full")}${inp("again", "Confirm password", "", 'type="password" required', "full")}</div>${note("This manual backup contains only this instance. Restore always creates a separate instance.")}`,
    "Save backup",
    async (f) => {
      ensure(f.password === f.again, "Passwords do not match.");
      if (await call("backup", f)) {
        dialog.close();
        toast("Encrypted backup saved.");
      }
    },
    { left: btn("restore", "Restore…", "folder-open", "plain") },
  );
}
function filterForm() {
  modal(
    "Filter transactions",
    `<div class="grid">${sel("state", "Reconciliation status", statuses, filter.state, "", "full")}${inp("from", "From", filter.from, 'type="date"')}${inp("to", "To", filter.to, 'type="date"')}${sel(
      "direction",
      "Transaction type",
      [
        ["", "All transactions"],
        ["out", "Money out"],
        ["in", "Money in"],
        ["transfer", "Transfers"],
        ["ofx", "Imported or matched"],
        ["repeat", "Recurring payments"],
      ],
      filter.direction,
    )}${sel("category", "Category", [["", "All categories"], ...[...new Set(reg.rows.map((r) => r.e.cat))].sort()], filter.category)}</div>${note("Balances include every transaction in the account.")}`,
    "Apply filters",
    (f) => {
      ensure(
        !f.from || !f.to || f.from <= f.to,
        "The end date must be on or after the start date.",
      );
      Object.assign(filter, f, { page: 0 });
      dialog.close();
      render();
    },
    { left: btn("clear", "Reset", "", "plain") },
  );
}
const fields = (
  e,
) => `${inp("payee", "Payee", e?.payee, 'required list="payees"', "full")}
 <datalist id="payees">${opts([...new Set([...(db.money?.payees || []), ...db.payeeRules.map((r) => r.payee), ...db.entries.map((x) => x.payee).filter(Boolean)])])}</datalist>
 ${sel("cat", "Category", categoryOptions(), e?.cat || uncategorised, "", "full")}`;
const sub = () =>
  esc(env.name) + " &nbsp; / &nbsp; " + esc(A.name) + " · " + A.currency;
function entry(id, transfer = false, base = null) {
  const e = db.entries.find((x) => x.id === id) || base;
  if (e && (locked(db, id) || (e.purchase && !e.bond))) return editProtected(e);
  if (debenture(A) && !transfer && (!e || e.bond)) return bondForm(e);
  transfer = transfer || !!e?.b;
  if (transfer && db.accounts.length < 2) {
    modal(
      "Transfer between accounts",
      note("Add a second account to record a transfer."),
      null,
      null,
      { left: btn("account", "Add account", "plus", "primary") },
    );
    return;
  }
  const other = db.accounts.find((a) => a.id !== A.id)?.id;
  const from = e?.b ? e.a : e?.value > 0 ? other : A.id,
    to = e?.b ? e.b : e?.value > 0 ? A.id : other;
  const imported = e?.bank;
  const which =
    A.type === "Credit Card"
      ? ["Purchase / charge", "Payment / refund"]
      : ["Money out", "Money in"];
  modal(
    (id ? "Edit " : "New ") + (transfer ? "transfer" : "transaction"),
    `<div class="grid">
 ${
   transfer
     ? sel("from", "From", accList(), from, "", "full") +
       sel("to", "To", accList(), to, "", "full")
     : sel(
         "direction",
         "Type",
         [
           ["out", which[0]],
           ["in", which[1]],
         ],
         e?.value > 0 ? "in" : "out",
         "",
         "full",
       )
 }
 ${inp("date", "Date", e?.date || today(), 'type="date" required')}
 ${inp("amount", transfer ? "Amount sent" : "Amount (" + A.currency + ")", e ? dec(Math.abs(e.value)) : "", 'required inputmode="decimal" placeholder="0.00" autofocus')}
 ${transfer ? inp("received", "Amount received", e?.received ? dec(e.received) : "", 'inputmode="decimal" placeholder="0.00"', "full") + inp("payee", "Payee", e?.payee, "", "full") + sel("cat", "Category", categoryOptions(), e?.cat || defaultCategory(db, "", "Transfer"), "", "full") : fields(e)}
 ${inp("memo", "Description", e?.memo)}${inp("ref", "Reference", e?.ref)}</div>
 ${transfer ? note("Both accounts will update together. This records a transfer locally.") : ""}
 ${imported ? note("Linked OFX entry. The bank amount is fixed. Delete and reimport to replace it.") : ""}
 ${id && !transfer && db.accounts.length > 1 ? btn("convert", "Record as transfer", "arrow-left-right", "text", id) : ""}`,
    "Save " + (transfer ? "transfer" : "transaction"),
    (f) => {
      const amount = money(f.amount);
      ensure(
        amount > 0,
        "Enter a positive amount. Use the type to choose the direction.",
      );
      const t = {
        ...e,
        id: id || uid(),
        date: f.date,
        a: transfer ? f.from : A.id,
        b: transfer ? f.to : null,
        value: transfer || f.direction === "out" ? -amount : amount,
        cat: f.cat.trim() || uncategorised,
        memo: f.memo.trim(),
        ref: f.ref.trim(),
        payee: f.payee.trim(),
      };
      if (transfer) {
        ensure(
          belongs(t, A.id),
          "Include the current account on one side of the transfer.",
        );
        t.received =
          account(t.a).currency === account(t.b).currency
            ? amount
            : money(f.received);
      }
      return save((d) => saveEntry(d, t), "Transaction saved.", A.id);
    },
    {
      left: id ? btn("delete", "Delete", "trash-2", "red", id) : "",
      sub: sub(),
    },
  );
  suggestCategory(e);
  if (transfer) {
    function update() {
      const form = $("dialog form"),
        a = account(form.elements.from.value),
        b = account(form.elements.to.value),
        field = form.elements.received;
      field.parentElement.hidden = a.currency === b.currency;
      field.required = a.currency !== b.currency;
      field.parentElement.firstChild.nodeValue =
        "Amount received (" + b.currency + ")";
      form.elements.amount.parentElement.firstChild.nodeValue =
        "Amount sent (" + a.currency + ")";
    }
    $("dialog form").onchange = update;
    update();
  }
}
function recurringPage() {
  return `<div class="heading"><div><h1>Recurring payments</h1><small>Local register entries · No bank instructions</small></div><div class="grow"></div>${btn("schedule", "New payment", "plus", "primary")}</div>
 <div class="panel">${
   db.schedules.length
     ? `<table><thead><tr><th>Description</th><th>Account</th><th>Frequency</th><th>Next date</th><th class="num">Payment</th><th></th></tr></thead><tbody>${db.schedules
         .slice()
         .sort((a, b) => a.date.localeCompare(b.date))
         .map((p) => {
           const a = account(p.a);
           return `<tr data-action="schedule" data-id="${p.id}"><td><b>${esc(p.payee)}</b><small>${esc(p.cat)}</small></td><td>${esc(a.name)}<small>${esc(a.bank)}</small></td><td>${p.freq}</td><td>${p.paused ? "Paused" : p.until && p.date > p.until ? "Ended" : dt(p.date)}</td><td class="num">${cash(-p.value, a.currency)}</td><td>${btn("schedule", "", "pencil", "icon", p.id, "Edit payment")}</td></tr>`;
         })
         .join("")}</tbody></table>`
     : emptyPanel(
         "calendar-sync",
         "No recurring payments",
         "Schedule rent, subscriptions or other regular expenses. Due payments are added when this instance opens and while it stays open.",
         btn("schedule", "New payment", "plus", "primary"),
       )
 }</div>`;
}
function schedule(id) {
  if (!db.accounts.length) return accountForm();
  const p = db.schedules.find((x) => x.id === id);
  modal(
    p ? "Edit recurring payment" : "New recurring payment",
    `<div class="grid">
 ${sel("a", "Pay from", accList(), p?.a || A?.id, "", "full")}
 ${inp("amount", "Payment amount", p ? dec(-p.value) : "", 'inputmode="decimal" required placeholder="0.00"')}
 ${sel("freq", "Repeat", frequencies, p?.freq || "Monthly")}
 ${inp("date", p ? "Next payment" : "First payment", p?.date || today(), 'required type="date"')}
 ${inp("until", "End date (optional)", p?.until, 'type="date"')}
 ${fields(p)}${inp("memo", "Description", p?.memo, "", "full")}
 <label class="inline full"><input type="checkbox" name="paused" ${p?.paused ? "checked" : ""}> Pause automatic entries</label></div>${note("Saving posts all due dates through today, including missed dates when resuming. Change the next date to skip missed payments. Posted entries stay in the register.")}`,
    "Save payment",
    (f) => {
      const value = -money(f.amount);
      ensure(
        value < 0 && f.payee.trim(),
        "Enter a positive amount and description.",
      );
      ensure(
        !f.until || f.until >= f.date,
        "The end date must be on or after the next payment.",
      );
      const t = {
        id: id || uid(),
        date: f.date,
        until: f.until,
        anchor: p && p.date === f.date ? p.anchor : +f.date.slice(-2),
        a: f.a,
        value,
        freq: f.freq,
        cat: f.cat.trim() || "Uncategorised",
        payee: f.payee.trim(),
        memo: f.memo.trim(),
        paused: !!f.paused,
      };
      return save((d) => {
        if (p)
          Object.assign(
            d.schedules.find((x) => x.id === id),
            t,
          );
        else d.schedules.push(t);
      }, "Payment saved.");
    },
    { left: p ? btn("end", "Delete", "trash-2", "red", id) : "" },
  );
  suggestCategory(p);
}

function reconcile() {
  const prev = last(A.id);
  const hint = A.hint && (!prev || A.hint.date > prev.date) ? A.hint : null;
  let plan;
  modal(
    "Reconcile statement",
    `<div class="recon"><div class="grid">
    ${inp("date", "Statement date", hint?.date || (prev?.date > today() ? prev.date : today()), `required type="date" min="${prev?.date || "0001-01-01"}"`)}
    ${inp("end", "Ending balance (" + A.currency + ")", hint ? dec(hint.end) : "", 'required inputmode="decimal" placeholder="0.00"')}</div>
    ${btn("auto", "Auto-reconcile", "wand-sparkles", "tint")}</div>
    <div id="calc" aria-live="polite"></div>
    <div id="adjustment" hidden></div><div id="matchnote"></div>
    <div id="later"></div>
    <div id="candidate"></div><div id="pastStatements"></div>`,
    "Finish reconciliation",
    (f) => {
      ensure(plan && plan.date === f.date, "Check the statement date again.");
      const statement = { date: f.date, end: money(f.end) };
      const delta = f.confirmAdjust
        ? Number(BigInt(statement.end) - plan.balance)
        : 0;
      const left = plan.later.length - plan.manualLater.size;
      return save(
        (d) => finishStatement(d, plan, statement.end, delta),
        `Reconciled through ${dt(statement.date)} at ${cash(statement.end)}.` +
          (left
            ? ` ${left} later ${left === 1 ? "entry remains" : "entries remain"} unreconciled.`
            : ""),
      );
    },
    { wide: true, sub: sub() },
  );
  const els = $("dialog form").elements;
  const auto = $('dialog [data-action="auto"]');
  const countText = (n) => (n === 1 ? "1 entry" : n + " entries");
  function calc() {
    if (!plan) return;
    let end;
    try {
      end = money(els.end.value);
    } catch {}
    const balance = plan.balance;
    const difference = end == null ? null : BigInt(end) - balance;
    const extra = plan.manualLater.size;
    const count = plan.selected.size + extra;
    $("#calc").innerHTML = `<div class="totals mini">
      <div><small>${prev ? "Previous statement" : "Opening balance"}</small><b>${cash(plan.base)}</b></div>
      <div><small>Selected (${count})</small><b>${cash(Number(balance - BigInt(plan.base)))}</b></div>
      <div><small>Cleared balance</small><b>${cash(Number(balance))}</b></div>
      <div><small>Difference</small><b class="${difference === 0n ? "positive" : "negative"}">${difference == null ? "—" : cash(Number(difference))}</b></div>
      </div>`;
    const adjust = $("#adjustment");
    adjust.hidden = difference === null || difference === 0n;
    adjust.innerHTML = adjust.hidden
      ? ""
      : `<div class="note warning"><label class="inline"><input type="checkbox" name="confirmAdjust">Confirm opening balance adjustment of ${cash(Number(difference))} · ${cash(plan.base)} → ${cash(plan.base + Number(difference))}</label><div>${prev ? "A separate adjustment will be posted at the start of this period. Previous statements stay unchanged." : "This changes the account opening balance."} Review missing transactions first. Applied only when you finish.</div></div>`;
    const finish = $("#submit");
    finish.disabled = difference !== 0n || (!count && prev?.date === plan.date);
    finish.textContent = "Finish reconciliation";
    if (!adjust.hidden)
      adjust.querySelector("input").onchange = (ev) => {
        finish.disabled = !ev.target.checked;
        finish.textContent = ev.target.checked
          ? "Adjust and reconcile"
          : "Finish reconciliation";
      };
    if ($("#laterCount")) {
      $("#laterCount").textContent = extra
        ? extra + " manually included"
        : "None included";
      $("#laterCount").classList.toggle("negative", extra > 0);
    }
    if ($("#all")) {
      $("#all").checked = plan.selected.size === plan.due.length;
      $("#all").indeterminate =
        plan.selected.size > 0 && plan.selected.size < plan.due.length;
    }
  }
  function table(rows, later) {
    const set = later ? plan.manualLater : plan.selected;
    return `<table><thead><tr><th>${later ? "" : '<input type="checkbox" aria-label="Select all through statement date" id="all">'}</th><th>Date</th><th>${later ? "Later transaction" : "Unreconciled entry"}</th><th class="num">Amount</th></tr></thead><tbody>${rows
      .map(
        ({ e, value }, i) =>
          `<tr><td><input type="checkbox" data-row="${i}" id="r${e.id}" value="${e.id}" ${set.has(e.id) ? "checked" : ""}></td><td>${dt(e.date)}</td><td><label for="r${e.id}">${esc(entryName(e, A.id))}</label></td><td class="num">${cash(value)}</td></tr>`,
      )
      .join("")}</tbody></table>`;
  }
  function drawDue() {
    $("#candidate").innerHTML =
      `<h3>Through ${dt(plan.date)} · ${countText(plan.due.length)}</h3>` +
      (plan.due.length
        ? table(plan.due, false)
        : note("No outstanding transactions through this date."));
    calc();
  }
  function instructions() {
    $("#matchnote").innerHTML = note(
      "Check the selected entries against your statement. Later transactions stay unreconciled unless you tick them individually." +
        (A.type === "Credit Card" ? " Enter amounts owed as negative." : ""),
    );
  }
  function resetDate() {
    const date = els.date.value;
    $("#error").hidden = true;
    if (!validDate(date) || (prev && date < prev.date)) {
      plan = null;
      $("#adjustment").hidden = true;
      $("#submit").disabled = auto.disabled = true;
      $("#calc").innerHTML =
        $("#candidate").innerHTML =
        $("#later").innerHTML =
          "";
      $("#matchnote").innerHTML = note(
        "Choose a valid statement date" +
          (prev ? " on or after " + dt(prev.date) : "") +
          ".",
        "warning",
      );
      return;
    }
    auto.disabled = false;
    plan = new Reconciliation(reg, A, prev, date);
    instructions();
    $("#later").innerHTML = plan.later.length
      ? `<details open>
      <summary>After ${dt(date)} · ${countText(plan.later.length)}<span id="laterCount"></span></summary>
      <p>Tick a later transaction only if it appears on this statement. Changing the statement date resets your selections.</p>
      <div class="laterRows">${table(plan.later, true)}</div></details>`
      : "";
    drawDue();
  }
  const past = reg.rows.filter((r) => r.rec).reverse();
  if (past.length) {
    $("#pastStatements").innerHTML =
      `<details><summary>Already reconciled · ${countText(past.length)}</summary><p>Included in previous statements. These amounts are already reflected in the starting balance.</p><div class="laterRows"></div></details>`;
    const old = $("#pastStatements details");
    old.ontoggle = () => {
      if (old.open && !old.querySelector("table"))
        old.querySelector(".laterRows").innerHTML =
          `<table><thead><tr><th>Date</th><th>Payee</th><th>Statement</th><th class="num">Amount</th></tr></thead><tbody>${past.map(({ e, value, rec }) => `<tr><td>${dt(e.date)}</td><td>${esc(entryName(e, A.id))}</td><td>${dt(rec)}</td><td class="num">${cash(value)}</td></tr>`).join("")}</tbody></table>`;
    };
  }
  resetDate();
  els.date.oninput = () => {
    if (hint && els.date.value !== hint.date && els.end.value === dec(hint.end))
      els.end.value = "";
    resetDate();
  };
  els.end.oninput = () => {
    $("#error").hidden = true;
    if (plan) {
      instructions();
      calc();
    }
  };
  function change(e) {
    if (!plan || !e.target.matches('input[type="checkbox"]')) return;
    const box = e.target;
    if (box.id === "all") {
      plan.selectAll(box.checked);
      drawDue();
    } else {
      const rows = e.currentTarget.id === "later" ? plan.later : plan.due;
      plan.toggle(rows[Number(box.dataset.row)], box.checked);
      calc();
    }
    instructions();
  }
  $("#candidate").onchange = $("#later").onchange = change;
  auto.onclick = () =>
    run(() => {
      ensure(
        plan && plan.date === els.date.value,
        "Choose a valid statement date.",
      );
      const mode = plan.match(money(els.end.value));
      const messages = {
        all: "All eligible entries balance. Check the selection and finish to save.",
        unique:
          "A combination through the statement date balances. Check the selection before finishing.",
        multiple: "Several combinations balance. Check the entries manually.",
        none: "No match through the statement date. Check the balance and the transactions on your statement.",
        limit:
          "The full list does not balance. Check the statement entries manually.",
      };
      $("#matchnote").innerHTML = note(
        messages[mode] +
          (plan.manualLater.size
            ? " Your manually selected later entries are included."
            : ""),
        ["unique", "all"].includes(mode) ? "success" : "warning",
      );
      drawDue();
    });
}
function history() {
  const list = db.statements.filter((s) => s.a === A.id).reverse();
  modal(
    "Statement history",
    list.length
      ? list
          .map(
            (s) =>
              `<details><summary>${s.legacy ? "Money history through " : ""}${dt(s.date)} &nbsp; · &nbsp; ${cash(s.end)} &nbsp; · &nbsp; ${s.items.length} entries</summary>${s.adjustment ? note("Opening balance adjustment · " + cash(s.adjustment)) : ""}${s.items
                .map((id) => {
                  const e = db.entries.find((x) => x.id === id);
                  return `<p>${dt(e.date)} &nbsp; ${esc(entryName(e, A.id))} &nbsp; ${cash(signed(e, A.id))}${s.manualLater?.includes(id) ? " <b>· Included manually after cutoff</b>" : ""}</p>`;
                })
                .join("")}</details>`,
          )
          .join("") +
          note(
            "Reopen the latest statement to make its entries unreconciled. Transfers may also be locked by the other account.",
          )
      : note("No completed statements in this account."),
    null,
    null,
    {
      left: list.length ? btn("reopen", "Reopen latest", "undo-2", "red") : "",
      cancel: "Close",
      sub: sub(),
    },
  );
}
async function readFile(file) {
  if (!file) return;
  ensure(file.size < 32 * 1024 * 1024, "Choose an OFX file under 32 MB.");
  const blocks = await parseOFX(new Uint8Array(await file.arrayBuffer()));
  if (blocks.length === 1) return preview(blocks[0]);
  modal(
    "Choose statement",
    sel(
      "which",
      "Import one statement at a time",
      blocks.map((s, i) => [
        String(i),
        [s.type, s.currency, "•••• " + s.tail, s.rows.length + " entries"].join(
          " · ",
        ),
      ]),
    ),
    "Continue",
    (f) => preview(blocks[+f.which]),
  );
}
function preview(s) {
  const plan = review(db, A, s);
  const duplicates = plan.filter((x) => x.dup).length;
  const possible = plan.filter((x) => x.matches.length).length;
  const unlinked = !A.source && s.source;
  const first =
    !reg.rows.length &&
    !last(A.id) &&
    s.hint &&
    s.rows.every((r) => r.date <= s.hint.date);
  const opening = first
    ? s.hint.end - sum(plan, (x) => (x.dup ? 0 : x.r.value))
    : null;
  modal(
    "Review OFX import",
    `<p>${s.type} ${esc(s.currency || A.currency)} ${s.tail ? "•••• " + esc(s.tail) : "· no account number"} &nbsp; → &nbsp; <b>${esc(label(A))}</b></p>
 ${s.hint ? `<p>Bank ledger balance &nbsp; <b>${cash(s.hint.end)}</b> on ${dt(s.hint.date)}</p>` : ""}
 ${note(`${s.rows.length} transactions · ${duplicates} duplicates skipped · ${possible} possible matches. ${possible ? "Match keeps the manual entry and links its bank ID. Review same-amount entries within five days." : ""}`)}
 ${unlinked ? `<label class="inline confirm"><input type="checkbox" required> Link this account to OFX ending ${esc(s.tail)} in ${esc(env.name)}</label>` : ""}
 ${first ? `<label class="inline confirm"><input type="checkbox" name="opening"> Set opening balance to ${cash(opening)} (only for a complete statement)</label>` : ""}
 <div id="importTotal"></div>
 <table class="review"><thead><tr><th>Date</th><th>Description</th><th class="num">Amount</th><th>Action</th></tr></thead><tbody>${plan.map(({ r, dup, matches, action }, i) => `<tr><td>${dt(r.date)}</td><td>${esc(r.payee)}<small>${esc(r.memo)}</small></td><td class="num">${cash(r.value)}</td><td>${dup ? "Duplicate" : `<select aria-label="Import action ${i + 1}" data-index="${i}">${opts([...(matches.length ? [["review", "Choose action…"]] : []), ["new", "Import new"], ["skip", "Skip"], ...matches.map((e) => [e.id, "Match · " + dt(e.date) + " · " + entryName(e, A.id)])], action)}</select>`}</td></tr>`).join("")}</tbody></table>`,
    "Confirm import",
    (f) => {
      ensure(
        !plan.some((x) => x.action === "review"),
        "Choose what to do with each possible match.",
      );
      return save(
        (d) => {
          const a = d.accounts.find((x) => x.id === A.id);
          if (f.opening) a.opening = opening;
          applyImport(d, a, s, plan);
        },
        "OFX import complete.",
        A.id,
      );
    },
    { wide: true, sub: sub() },
  );
  function calc() {
    const selected = plan.filter((x) => x.action === "new");
    const unresolved = plan.filter((x) => x.action === "review").length;
    const matched = plan.filter(
      (x) => x.action !== "new" && x.action !== "skip" && x.action !== "review",
    ).length;
    const box = $("[name=opening]");
    if (box) {
      box.disabled = selected.length !== plan.length - duplicates;
      if (box.disabled) box.checked = false;
    }
    $("#importTotal").textContent =
      selected.length +
      " new · " +
      matched +
      " matched · " +
      unresolved +
      " to review · Resulting balance " +
      cash(
        (box?.checked ? opening : reg.balance) +
          sum(selected, (x) => x.r.value),
      );
    $("#submit").disabled = !!unresolved || !(selected.length + matched);
  }
  $("dialog form").onchange = (e) => {
    if (e.target.dataset.index != null)
      plan[+e.target.dataset.index].action = e.target.value;
    calc();
  };
  calc();
}
function help() {
  modal(
    "Using Home Finances",
    `<h3>Money conversion</h3><p>Choose Import Money backup at setup or in the instance menu. Select a local, compatible Microsoft Money .mbf backup. Each import opens a new instance. Money archive keeps the original records, including categories, payees, bank downloads and investment lots.</p>
 <h3>Reconcile a statement</h3><p>Enter the statement date and ending balance. Auto-reconcile and Select all only select transactions through that date. Expand After to tick later entries individually if your statement includes them. The difference must be zero to finish.</p>
 <h3>Categories and reports</h3><p>Click a row to expand the description. Use its tag to assign a category and its three dots to edit or delete. Reports includes statements and income and expenditure by category. Choose dates, then save a PDF or print.</p>
 <h3>Filter transactions</h3><p>Choose All, Reconciled or Unreconciled above the list, or select a reconciliation status in Filters. Clear filters restores the full list.</p>
 <h3>Switch instances</h3><p>Use the instance name under Home Finances to switch or create an empty ledger. Home Finances reopens your last instance and account with the same filters. Your accounts and statements stay separate.</p>
 <h3>Cards and transfers</h3><p>Use negative balances for debt. Record a card payment as a transfer from your current account. Match it on each OFX import. Transfers between currencies need both amounts.</p>
 <h3>Institutions and bonds</h3><p>Use Institutions to store contact information. The pencil beside an account changes its details and institution. For a Government Debentures account, New bond records a single investment. Enter a register cost when the bond currency differs.</p>
 <h3>Register shortcuts</h3><p>Ctrl + N &nbsp; New transaction<br>Ctrl + F &nbsp; Search<br>Ctrl + I &nbsp; Import OFX<br>Ctrl + R &nbsp; Reconcile<br>Esc &nbsp; Close a dialogue</p>
 <p>Home Finances 2.0.1 · Windows · Local records only. Government debentures are recorded at cost. No live market prices.</p>`,
    null,
    null,
    { cancel: "Close" },
  );
}
const actions = {
  expand,
  tagEntry,
  ruleEdit,
  categoryEdit,
  categoryDelete,
  statement: () => openReport("statement", A.id),
  pdf: () => outputReport("pdf"),
  print: () => outputReport("print"),
  showReport: () => updateReport(),

  institution: institutionForm,
  migrate,
  records,
  close: () => dialog.close(),
  location: () => locationForm(),
  browse: () => chooseFolder(),
  start: () => useFolder("default"),
  retry: () => useFolder("retry"),
  instances,
  create: () => create(),
  restore: () => create(true),
  snapshots: exitBackups,
  backup,
  help,
  switch: async (id) => load(await call("switch", id)),
  go,
  account: accountForm,
  removeAccount: (id) =>
    confirm("Delete empty account?", esc(account(id).name), "Delete", () =>
      save(
        (d) => (d.accounts = d.accounts.filter((a) => a.id !== id)),
        "Account removed.",
        "overview",
      ),
    ),
  entry: (id) => entry(id),
  transfer: () => entry("", true),
  convert: (id) => entry(id, true),
  delete: removePosting,
  schedule,
  end: (id) =>
    confirm(
      "Delete recurring payment?",
      note("Posted transactions will remain in their accounts."),
      "Delete",
      () =>
        save(
          (d) => (d.schedules = d.schedules.filter((p) => p.id !== id)),
          "Schedule removed.",
        ),
    ),
  import: () => {
    $("#ofx").value = "";
    $("#ofx").click();
  },
  reconcile,
  history,
  reopen: () =>
    confirm(
      "Reopen latest statement?",
      note(
        last(A.id)?.legacy
          ? "This reopens the entire imported reconciliation history for this account. All previously reconciled entries in this account will become outstanding. Make a backup first."
          : "The entries will be available to reconcile again. Any opening adjustment for this statement will be reversed.",
      ),
      "Reopen",
      () => save((d) => reopenStatement(d, A.id), "Statement reopened."),
    ),
  filter: filterForm,
  state: (id) => {
    filter.state = id;
    filter.page = 0;
    render();
  },
  clear: () => {
    dialog.close();
    go(view);
  },
  sort: () => {
    filter.asc = !filter.asc;
    filter.page = 0;
    drawRows();
  },
  next: () => {
    filter.page++;
    drawRows();
    $(".register").scrollIntoView();
  },
  prev: () => {
    filter.page = Math.max(0, filter.page - 1);
    drawRows();
    $(".register").scrollIntoView();
  },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (!b || b.disabled || !Object.hasOwn(actions, b.dataset.action)) return;
  run(() => actions[b.dataset.action](b.dataset.id));
});
document.addEventListener("input", (e) => {
  if (e.target.id === "search") {
    filter.q = e.target.value;
    filter.page = 0;
    drawRows();
  }
});
$("#ofx").onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  run(() => readFile(file));
};
document.addEventListener("keydown", (e) => {
  if (
    (e.key === "Enter" || e.key === " ") &&
    e.target.matches('tr[data-action="expand"]')
  ) {
    e.preventDefault();
    expand(e.target.dataset.id);
    return;
  }
  if (!A || !e.ctrlKey || dialog.open || e.shiftKey || e.altKey) return;
  const fn = {
    n: () => entry(""),
    f: () => $("#search").focus(),
    i: actions.import,
    r: reconcile,
  }[e.key.toLowerCase()];
  if (fn) {
    e.preventDefault();
    run(fn);
  }
});
setInterval(() => {
  if (db && !dialog.open) run(due);
}, 60000);
run(async () => {
  try {
    await load(await call("load"));
  } catch (e) {
    root.textContent = "Unable to open Home Finances. " + e.message;
    throw e;
  }
});

function welcome(content) {
  root.innerHTML = `<div class="welcome"><div class="intro"><div class="brand"><img src="mark.svg" alt="">Home Finances</div>
 <div class="coast"><svg viewBox="0 0 360 200" aria-hidden="true"><circle cx="233" cy="81" r="52" fill="#eabd69"/><path d="M0 94Q64 63 138 96T287 106L360 74V200H0Z" fill="#b99372"/><path d="M0 118L48 99L106 102L170 127L236 130L308 89L360 93V200H0Z" fill="#74523e"/><path d="M0 130H360V200H0Z" fill="#c58b5a"/><path d="M0 166Q58 151 134 172T296 170L360 161V201H0Z" fill="#aa633e"/><path d="M90 129L138 42V129Z" fill="#fff5d9"/><path d="M145 129V67L183 129Z" fill="#ead2a1"/><path d="M82 135H193L179 151H100Z" fill="#332018"/><path d="M200 149H276M213 160H287M29 180H139M182 186H249" fill="none" stroke="#f8deaa" stroke-width="2" stroke-linecap="round"/></svg></div>
 </div><section><span class="eyebrow">${ic("shield-check", 14)} LOCAL STORAGE</span>${content}</section></div>`;
}
function firstInstance() {
  document.title = "Home Finances";
  welcome(`<h1>Create your first instance</h1>
  <p>Each instance keeps its own accounts and transactions. Start with an empty instance or import your records.</p>
  <div class="firstActions">
  ${btn("create", "New instance", "plus", "primary")}
  ${env.prepared ? btn("migrate", "Import Money backup (.mbf)", "book-open") : ""}
  ${btn("restore", "Restore a Home Finances backup", "hard-drive")}
  </div>
  <small>Data folder</small>
  <div class="path">${ic("folder-open", 19)}<span>${esc(env.dir)}</span></div>
  ${btn("browse", "Change folder", "", "text")}`);
}
function setup(info) {
  welcome(`
 <h1>${info.error ? "Reconnect your data" : "Where should Home Finances save your data?"}</h1>
 <p>${info.error ? esc(info.error) : "Choose a folder on this computer. You can create an empty instance or import your Microsoft Money records."}</p>
 ${info.error ? "" : `<div class="path">${ic("folder-open", 19)}<span>${esc(info.defaultPath)}</span></div>`}
 ${info.error ? "" : `<label class="inline setupImport"><input type="checkbox" id="setupImport">Import a Microsoft Money backup (.mbf) during setup</label>`}
 <div class="row">${btn("browse", "Choose folder…", "folder-open")}${info.error ? btn("retry", "Retry", "", "primary") : btn("start", "Use this folder", "check", "primary")}</div>
 <small>Use a private folder outside OneDrive or other sync services. You can change the location later.</small>`);
}
async function useFolder(mode) {
  const offer = $("#setupImport")?.checked;
  await load(await call("useLocation", mode));
  if (offer && env) migrate();
}
async function chooseFolder() {
  const dest = await call("browse");
  if (!dest) return;
  const copy = env?.id && !dest.existing;
  modal(
    dest.existing
      ? "Open existing data?"
      : copy
        ? "Copy and switch folders?"
        : "Use this folder?",
    `<div class="path">${ic("folder-open", 19)}<span>${esc(dest.path)}</span></div>${note(copy ? "Home Finances will copy all instances to this location and verify the files before switching. The original folder will remain unchanged. Future updates will go only to the new folder." : dest.existing ? "Home Finances will reopen the last instance used in this folder. No ledgers will be merged or overwritten." : "Home Finances will store your instances in this folder.")}`,
    copy
      ? "Copy and switch"
      : dest.existing
        ? "Open folder"
        : "Use this folder",
    () => useFolder(copy ? "copy" : "open"),
    { sub: "Local storage" },
  );
}
function locationForm() {
  modal(
    "Data location",
    `<div class="path">${ic("folder-open", 19)}<span>${esc(env.dir)}</span></div><p>All instances, their previous revisions and the protected encryption key are here. The path is remembered in your Windows profile.</p>${note("Choose a private local folder outside cloud sync services. Use an encrypted backup to migrate to another PC or Windows profile.")}`,
    null,
    null,
    {
      cancel: "Close",
      left: btn("browse", "Choose folder…", "folder-open", "primary"),
    },
  );
}

async function exitBackups() {
  const list = await call("snapshots");
  const date = (n) =>
    new Date(
      n
        .slice(n.indexOf("-") + 1, n.indexOf("-") + 24)
        .replace(/T(\d+)-(\d+)-/, "T$1:$2:") + "Z",
    ).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "medium" });
  const intro = note(
    "Each normal exit saves a dated copy of all instances in the Backups subfolder. These encrypted copies need your original Windows profile and Home Finances key. For another PC, make a manual backup.",
  );
  if (!list.length)
    return modal(
      "Automatic backups",
      intro +
        "<p>The first backup will appear after closing and reopening Home Finances.</p>",
      null,
      null,
      { cancel: "Close" },
    );
  let items = [];
  try {
    items = await call("snapshotItems", list[0]);
  } catch {}
  modal(
    "Automatic backups",
    `${intro}<div class="grid">${sel(
      "snapshot",
      "Backup time",
      list.map((n) => [n, date(n)]),
      list[0],
      "",
      "full",
    )}${sel("id", "Instance to restore", items, env.id, "", "full")}${inp("name", "New instance name", "", 'required placeholder="e.g. Recovered ledger"', "full")}</div>${note("Restore makes a separate instance. Existing ledgers stay unchanged.")}`,
    "Restore copy",
    async (f) => load(await call("recover", f)),
  );
  if (!items.length) {
    $("#submit").disabled = true;
    fail(Error("The newest backup could not be read. Select an earlier copy."));
  }
  $("[name=snapshot]").onchange = async (e) => {
    const el = $("select[name=id]"),
      v = e.target.value;
    el.innerHTML = "";
    $("#submit").disabled = true;
    $("#error").hidden = true;
    try {
      const items = await call("snapshotItems", v);
      if (e.target.value === v) {
        el.innerHTML = opts(items, env.id);
        $("#submit").disabled = false;
      }
    } catch (err) {
      fail(err);
    }
  };
}

function moneyNavigation() {
  return (
    (db.money
      ? btn(
          "go",
          "Money archive",
          "book-open",
          "nav " + (view === "archive" ? "active" : ""),
          "archive",
        )
      : "") +
    (env.prepared
      ? btn("migrate", "Import Money backup", "book-open", "nav moneyLink")
      : "")
  );
}
function migrate() {
  const names = new Set(env.list.map((x) => x.name.toLowerCase()));
  let name = "Money import",
    i = 1;
  while (names.has(name.toLowerCase())) name = "Money import " + ++i;
  modal(
    "Import Money backup",
    `<p>Choose a local Microsoft Money <b>.mbf</b> backup. For a converted <b>.homefinances</b> file, use Restore instead. Each import creates its own copy, so you can review a newer backup separately.</p>
 ${inp("name", "New instance name", name, "required")}
 ${note("Home Finances reads the file locally. Use a compatible backup without password protection. The original file and existing instances stay unchanged.")}`,
    "Choose .mbf file",
    async (f) => {
      ensure(
        f.name.trim() && f.name.length <= 48,
        "Choose a name up to 48 characters.",
      );
      const submit = $("#submit");
      submit.textContent = "Reading backup…";
      submit.disabled = true;
      let obj;
      try {
        obj = await call("migrate", f.name);
      } finally {
        submit.textContent = "Choose .mbf file";
        submit.disabled = false;
      }

      if (obj) {
        await load(obj);
        toast("Money backup imported into a new instance.");
      }
    },
    { left: btn("restore", "Restore…", "folder-open", "plain") },
  );
}
const formatN = (n) => n.toLocaleString("en-GB", { maximumFractionDigits: 10 });
function moneyPage() {
  const m = db.money,
    rows = m.controls;
  const count = sum(rows, (x) => x.rows),
    reconciled = sum(rows, (x) => x.reconciled);
  return `<div class="heading"><div class="titleicon">${ic("book-open", 24)}</div><div><h1>Money archive</h1><small>${esc(env.name)} · Original records at import</small></div><div class="grow"></div>${btn("records", "Browse records", "search")}${btn("go", "Open accounts", "wallet", "primary", "overview")}</div>
 <div class="totals">
 ${[
   [count, "Transaction rows"],
   [reconciled, "Reconciled"],
   [count - reconciled, "Unreconciled"],
   [m.holdings.length, "Investment holdings"],
 ]
   .map(
     ([n, label]) =>
       `<div class="panel"><small>${label}</small><h2>${formatN(n)}</h2></div>`,
   )
   .join("")}</div>
 <div class="panel moneyPanel"><div class="bar"><h3>Imported balances</h3><div class="grow"></div><small>At conversion</small></div>
 <table><thead><tr><th>Account</th><th class="num">Rows</th><th class="num">Reconciled</th><th class="num">Open</th><th class="num">Ending balance</th><th></th></tr></thead><tbody>${rows
   .map((c) => {
     const a = account(c.id);
     return `<tr data-action="go" data-id="${c.id}"><td><b>${esc(a.name)}</b><small>${esc(a.bank)}${a.bookCost ? " · Purchase cost" : ""}</small></td><td class="num">${formatN(c.rows)}</td><td class="num">${formatN(c.reconciled)}</td><td class="num">${formatN(c.rows - c.reconciled)}</td><td class="num"><b>${cash(c.end, a.currency)}</b></td><td>${btn("go", "", "chevron-right", "icon", a.id, "Open register")}</td></tr>`;
   })
   .join("")}</tbody></table>
 <div class="archiveInfo">${note("Transfers appear in both registers and count once as linked entries. Reconciled rows are grouped at each account’s last saved statement date. Watch lists are separate from account balances.")}</div></div>
 <div class="panel moneyPanel"><div class="bar"><h3>Investment holdings</h3><div class="grow"></div>${btn("records", "Watch list", "book-open", "text", "watch")}</div>
 <table><thead><tr><th>Security</th><th>Maturity</th><th class="num">Purchases</th><th class="num">Units</th><th class="num">Purchase cost</th></tr></thead><tbody>${m.holdings.map((h) => `<tr><td>${esc(h.name)}</td><td>${h.maturity ? dt(h.maturity) : "—"}</td><td class="num">${h.count}</td><td class="num">${formatN(h.qty)}</td><td class="num">${cash(h.cost, h.currency || "GBP")}</td></tr>`).join("")}</tbody></table>
 <div class="archiveInfo">${note("Original quantities and acquisition costs are fixed at import. Costs are included once in each investment register. These are historical values. No market price feed is connected.")}</div></div>
 <div class="panel moneyPanel"><div class="bar"><h3>Original records</h3><div class="grow"></div><small>${formatN(m.recordCount)} records · ${m.tables} tables</small></div><div class="recordLinks">${[
   ["PAY", "Payees"],
   ["CAT", "Categories"],
   ["TRN", "Transactions"],
   ["STMT", "Bank downloads"],
   ["TRN_INV", "Purchases"],
   ["LOT", "Lots"],
   ["SEC", "Securities"],
   ["ACCT", "Accounts"],
   ["FI", "Institutions"],
 ]
   .map(([k, label]) => btn("records", label, "", "", k))
   .join("")}</div></div>`;
}
async function records(initial) {
  const binary = Uint8Array.from(atob(db.money.archive), (v) =>
    v.charCodeAt(0),
  );
  const stream = new Blob([binary])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const [tables, schema] = await new Response(stream).json();
  if (initial === "watch") {
    const watched = tables.SEC.filter((r) => r.fWatch);
    modal(
      esc(db.money.watch),
      `<table><thead><tr><th>Security</th><th>Symbol</th><th>Currency</th></tr></thead><tbody>${watched.map((r) => `<tr><td>${esc(r.szFull)}</td><td>${esc(r.szSymbol || "—")}</td><td>${esc(tables.CRNC.find((c) => c.hcrnc === r.hcrnc)?.szIsoCode)}</td></tr>`).join("")}</tbody></table>${note("Watch-list items have no effect on your balances.")}`,
      null,
      null,
      {
        wide: true,
        cancel: "Close",
        sub: "Original Money watch list",
        left: btn("records", "All securities", "book-open", "text", "SEC"),
      },
    );
    return;
  }
  const labels = {
    ACCT: "Accounts",
    FI: "Institutions",
    PAY: "Payees",
    CAT: "Categories",
    TRN: "Transactions",
    TRN_INV: "Investment purchases",
    LOT: "Lots",
    SEC: "Securities and watch list",
    STMT: "Bank downloads",
    TRN_XFER: "Transfers",
    SOQ: "Quantities",
    SP: "Security prices",
    CRNC: "Currencies",
    CRNC_EXCHG: "Exchange rates",
    SAV_GOAL: "Savings goals",
    BGT: "Budgets",
    XMAPACCT: "Bank links",
  };
  const names = [
    ...Object.keys(labels),
    ...Object.keys(tables)
      .filter((n) => !Object.hasOwn(labels, n))
      .sort(),
  ];
  const tableOptions = names
    .filter((n) => Object.hasOwn(tables, n))
    .map((n) => [
      n,
      (labels[n] ? labels[n] + " · " : "") + n + " (" + tables[n].length + ")",
    ]);
  modal(
    "Original Money records",
    `<div class="grid">${sel("table", "Table", tableOptions, initial || "PAY")}${inp("find", "Search this table", "", 'placeholder="Filter by a value or name"')}</div>
 <div class="foot sourceControls"><small id="sourceCount"></small><div class="grow"></div><button type="button" id="sourcePrev">Previous</button><button type="button" id="sourceNext">Next</button></div>
 <div id="sourceRows"></div>`,
    null,
    null,
    {
      wide: true,
      cancel: "Close",
      sub: "Read-only · Select a record to inspect its original fields",
    },
  );
  const select = $("select[name=table]"),
    query = $("input[name=find]");
  let page = 0,
    matches = [],
    table;
  function draw() {
    const start = page * 25,
      end = Math.min(start + 25, matches.length);
    $("#sourceCount").textContent = matches.length
      ? start + 1 + "–" + end + " of " + formatN(matches.length)
      : "No records";
    $("#sourcePrev").disabled = !page;
    $("#sourceNext").disabled = end >= matches.length;
    const kind = schema[table];
    $("#sourceRows").scrollTop = 0;
    $("#sourceRows").innerHTML =
      matches
        .slice(start, end)
        .map((index) => {
          const r = tables[table][index];
          const name =
            r.szFull ||
            r.szNamePay ||
            r.szName ||
            r.szSecName ||
            r.szSymbol ||
            r.mMemo ||
            r.dt?.slice(0, 10) ||
            table;
          const amount = r.amt != null ? String(r.amt) : "";
          return `<details class="original"><summary>${index + 1} &nbsp; ${esc(String(name).slice(0, 85))} <span>${esc(amount)}</span></summary><dl></dl></details>`;
        })
        .join("") || note("This selection is empty.");
    $("#sourceRows")
      .querySelectorAll("details")
      .forEach(
        (d, i) =>
          (d.ontoggle = () => {
            if (!d.open || d.querySelector("dt")) return;
            const r = tables[table][matches[start + i]];
            d.querySelector("dl").innerHTML = Object.entries(r)
              .map(
                ([k, v]) =>
                  `<dt>${esc(k)}</dt><dd>${["OLE", "BINARY"].includes(kind[k]) ? "Base64 · " : ""}${esc(v)}</dd>`,
              )
              .join("");
          }),
      );
  }
  function refresh() {
    table = select.value;
    page = 0;
    const q = query.value.toLowerCase().trim();
    matches = tables[table].flatMap((r, i) =>
      !q || Object.values(r).some((x) => String(x).toLowerCase().includes(q))
        ? [i]
        : [],
    );
    draw();
  }
  select.onchange = () => {
    query.value = "";
    refresh();
  };
  query.oninput = refresh;
  $("#sourceNext").onclick = () => {
    page++;
    draw();
    $("dialog section").scrollTop = 0;
  };
  $("#sourcePrev").onclick = () => {
    page--;
    draw();
    $("dialog section").scrollTop = 0;
  };
  refresh();
}

const memoField = (n, label, val = "") =>
  `<label class="full">${label}<textarea name="${n}" maxlength="12000" rows="2">${esc(val)}</textarea></label>`;
function contactFields(b = {}) {
  return `${memoField("address", "Address", b.address)}${inp("phone", "Contact number", b.phone, 'type="tel"')}${inp("email", "Email", b.email, 'type="email"')}${memoField("notes", "Notes", b.notes)}`;
}
function contact(f, name) {
  return {
    name,
    address: f.address?.trim() || "",
    phone: f.phone?.trim() || "",
    email: f.email?.trim() || "",
    notes: f.notes?.trim() || "",
  };
}
function institutionPage() {
  const list = institutions(db);
  return `<div class="heading"><div><h1>Institutions</h1><small>Contact details for this instance</small></div><div class="grow"></div>${btn("institution", "New institution", "plus", "primary")}</div>
 <div class="panel">${
   list.length
     ? `<table class="institutions"><thead><tr><th>Institution</th><th>Address</th><th>Contact number</th><th>Email</th><th>Accounts</th><th></th></tr></thead><tbody>
 ${list.map((b, i) => `<tr data-action="institution" data-id="${i}"><td><b>${esc(b.name)}</b></td><td>${esc(b.address || "—")}</td><td>${esc(b.phone || "—")}</td><td>${esc(b.email || "—")}</td><td>${db.accounts.filter((a) => a.bank === b.name).length}</td><td>${btn("institution", "", "pencil", "icon", i, "Edit institution")}</td></tr>`).join("")}</tbody></table>`
     : emptyPanel(
         "landmark",
         "No institutions",
         "Add a bank or investment provider.",
       )
 } </div>`;
}
function institutionForm(index) {
  const b = index === "" ? null : institutions(db)[Number(index)];
  modal(
    b ? "Edit institution" : "New institution",
    `<div class="grid">${inp("bank", "Institution name", b?.name, "required autofocus", "full")}${contactFields(b || {})}</div>${b ? note("Renaming an institution updates all its accounts. To move only one account, edit that account instead.") : ""}`,
    "Save institution",
    (f) =>
      save(
        (d) => setInstitution(d, contact(f, f.bank), b?.name),
        "Institution saved.",
      ),
  );
}
function accountForm(id) {
  const a = account(id),
    list = institutions(db);
  const used =
    a &&
    (db.entries.some((e) => belongs(e, id)) ||
      db.schedules.some((p) => p.a === id) ||
      last(id) ||
      a.source ||
      a.moneyId);
  const bondAccount =
    a && db.entries.some((e) => e.bond && (e.b || e.a) === id);
  const bankFor = (value) =>
    list.find((b) => b.name.toLowerCase() === value.trim().toLowerCase());
  modal(
    a ? "Edit account" : "Add account",
    `<div class="grid">
 ${inp("bank", "Institution", a?.bank, 'required list="banks" placeholder="Select or enter a new institution" autofocus autocomplete="off"', "full")}<datalist id="banks">${opts(list.map((b) => b.name))}</datalist>
 <fieldset id="newBank" class="full" hidden disabled><legend>New institution · optional contact details</legend><div class="grid">${contactFields()}</div></fieldset>
 ${inp("name", "Account name", a?.name, 'required placeholder="e.g. Everyday account"')}
 ${inp("number", "Account number", a?.number, 'autocomplete="off"')}
 ${inp("sortCode", "Sort code", a?.sortCode, 'placeholder="00-00-00" autocomplete="off"')}
 ${inp("swift", "SWIFT code", a?.swift, 'autocomplete="off"')}
 ${inp("iban", "IBAN", a?.iban, 'autocomplete="off"', "full")}
 ${sel("type", "Account type", types, a?.type, bondAccount ? "disabled" : "")}
 ${sel("currency", "Currency", currencies, a?.currency || "GBP", used ? "disabled" : "")}
 ${inp("opening", "Opening balance", a ? dec(a.opening) : "0.00", 'required inputmode="decimal" ' + (last(id) ? "readonly" : ""), "full")}</div>
 ${note(a?.source ? "Changing the institution or account details keeps your bank import link and transaction history." : "Enter the balance before your first transaction. Enter credit card debt as a negative amount.")}`,
    "Save account",
    (f) => {
      const bank = bankFor(f.bank),
        name = f.bank.trim();
      const item = {
        ...a,
        id: a?.id || uid(),
        name: f.name.trim(),
        number: f.number.trim(),
        sortCode: f.sortCode.trim(),
        iban: f.iban.trim().toUpperCase(),
        swift: f.swift.trim().toUpperCase(),
        bank: bank?.name || name,
        currency: f.currency || a.currency,
        type: f.type || a.type,
        opening: money(f.opening),
      };
      ensure(item.name && item.bank, "Enter an institution and account name.");
      if (a?.source)
        ensure(
          (item.type === "Credit Card") === (a.type === "Credit Card"),
          "The original OFX link requires the same bank or card statement type.",
        );
      return save(
        (d) => {
          if (!bank) setInstitution(d, contact(f, name));
          if (a)
            Object.assign(
              d.accounts.find((x) => x.id === id),
              item,
            );
          else d.accounts.push(item);
        },
        "Account saved.",
        item.id,
      );
    },
    {
      left:
        a && !used ? btn("removeAccount", "Delete", "trash-2", "red", id) : "",
    },
  );
  const bank = $("dialog [name=bank]"),
    fields = $("#newBank");
  bank.oninput = () => {
    fields.disabled = fields.hidden =
      !bank.value.trim() || !!bankFor(bank.value);
  };
  bank.oninput();
}
function charts(totals) {
  return totals
    .map(([code, items]) => {
      const values = items.map((a) => regs.get(a.id).balance);
      const low = Math.min(0, ...values),
        high = Math.max(0, ...values),
        scale = 600 / (high - low || 1),
        zero = -low * scale;
      return `<div class="panel chart"><div class="bar"><h3>Account balances</h3><div class="grow"></div><small>${code} · ${items.length} account${items.length === 1 ? "" : "s"}</small></div>
 ${items
   .map((a, i) => {
     const value = values[i],
       w = Math.abs(value) * scale;
     return `<button class="chartItem" type="button" data-action="go" data-id="${a.id}" title="${esc(label(a))}"><span class="disc d${i % 6}">${ic(accIcon(a))}</span><span class="chartLabel"><b class="clip">${esc(a.name)}</b><small class="clip">${esc(a.bank)}</small></span>
 <svg viewBox="-1 0 602 30" preserveAspectRatio="none" aria-hidden="true"><rect x="0" width="600" y="7" height="16" rx="4" fill="#f2eee4"/><rect x="${value < 0 ? zero - w : zero}" y="7" width="${w}" height="16" rx="${Math.min(w / 2, 4)}" fill="${value < 0 ? "#b05d38" : "#8b5b41"}"/><line x1="${zero}" x2="${zero}" y1="1" y2="29" stroke="#968b71" stroke-width="1.6"/></svg>
 <b class="num ${value < 0 ? "negative" : ""}">${cash(value, code)}</b>${ic("chevron-right", 15)}</button>`;
   })
   .join("")}</div>`;
    })
    .join("");
}
const debenture = (a) => a?.type === "Government Debentures";
function bottomActions() {
  return `<div class="regActions"><div class="row"><div class="grow"></div>${btn("transfer", "Transfer", "arrow-left-right")}${btn("entry", debenture(A) ? "New bond" : "New transaction", "plus", "primary")}</div></div>`;
}
function bondForm(e) {
  const b = e?.bond,
    imported = !!e?.purchase;
  const disabled = imported ? "disabled" : "";
  const periods = ["Fixed income", "Variable"];
  modal(
    imported ? "Investment purchase" : e ? "Edit bond" : "New bond",
    `<div class="grid">
 ${inp("description", "Bond name or payee", e?.payee, "required autofocus", "full")}
 ${inp("date", "Purchase date", e?.date || today(), 'required type="date"')}
 ${inp("expiry", "Expiration date", b?.expiry, 'type="date" ' + (imported ? "" : "required"))}
 ${inp("rate", "Annual interest rate (%)", b?.rate, 'type="number" min="0" max="100" step="0.00000001" placeholder="e.g. 4.25" ' + (imported ? "" : "required"))}
 ${sel("period", "Period", imported ? [["", "Unspecified"], ...periods] : periods, b?.period || (!imported ? "Fixed income" : ""))}
 ${inp("amount", "Amount", b ? dec(b.amount) : "", 'required inputmode="decimal" ' + disabled)}
 ${sel("currency", "Currency", currencies, b?.currency || A.currency, disabled)}
 ${inp("cost", "Cost in " + A.currency + " for this register", e ? dec(e.value) : "", 'inputmode="decimal"', "full")}
 ${inp("memo", "Description", e?.memo)}${inp("ref", "Reference", e?.ref)}</div>
 ${note(imported ? "The original purchase amount is preserved. You can complete missing bond terms here. The Money archive stays unchanged." : "Each bond adds its cost to this register. The rate and expiration are recorded for reference. Interest is not posted automatically.")}`,
    "Save bond",
    (f) => {
      const currency = f.currency || b?.currency,
        amount = imported ? b.amount : money(f.amount);
      const value = currency === A.currency ? amount : money(f.cost);
      ensure(
        amount > 0 && value > 0,
        "Enter a positive bond amount and register cost.",
      );
      ensure(f.description.trim(), "Enter a bond description.");
      const t = {
        ...e,
        id: e?.id || uid(),
        a: A.id,
        date: f.date || e?.date,
        value,
        payee: f.description.trim(),
        cat:
          e?.cat || defaultCategory(db, f.description.trim(), "Bond purchase"),
        memo: f.memo.trim(),
        ref: f.ref.trim(),
        bond: {
          amount,
          currency,
          rate: f.rate,
          period: f.period,
          expiry: f.expiry,
        },
      };
      return save((d) => saveEntry(d, t), "Bond saved.", A.id);
    },
    {
      left: e ? btn("delete", "Delete", "trash-2", "red", e.id) : "",
      sub: sub(),
    },
  );
  const els = $("dialog form").elements;
  function recalc() {
    els.cost.parentElement.hidden = els.cost.disabled =
      els.currency.value === A.currency;
    els.cost.required = !els.cost.disabled;
  }
  els.currency.onchange = recalc;
  recalc();
}
function bondTable(rows) {
  return `<table class="bondTable"><thead><tr><th>Purchase date</th><th>Description</th><th>Interest</th><th>Period</th><th>Expiration</th><th class="num">Amount</th><th class="num">Balance</th><th></th></tr></thead><tbody>${rows
    .map(({ e, value, balance, rec }) => {
      const b = e.bond;
      return `<tr data-action="expand" data-id="${e.id}" tabindex="0"><td>${dt(e.date)}</td><td>${lineName(e)}<small>${rec ? "Reconciled · " : ""}${esc(e.cat)}</small></td><td>${b?.rate ? esc(b.rate) + "%" : "—"}</td><td>${esc(b?.period || "—")}</td><td>${b?.expiry ? dt(b.expiry) : "—"}</td><td class="num">${cash(b?.amount ?? value, b?.currency || A.currency)}<small>${b && b.currency !== A.currency ? cash(value) + " cost" : A.currency}</small></td><td class="num"><b>${cash(balance)}</b></td><td>${btn("entry", "", "ellipsis", "icon", e.id, "View entry")}</td></tr>`;
    })
    .join("")}</tbody></table>`;
}
function categoryOptions() {
  return [
    uncategorised,
    ...db.categories
      .filter((c) => c !== uncategorised)
      .sort((a, b) => a.localeCompare(b)),
  ];
}
function categoryPage() {
  const list = categoryOptions();
  const counts = new Map(),
    rules = new Map();
  for (const e of db.entries) counts.set(e.cat, (counts.get(e.cat) || 0) + 1);
  for (const r of db.payeeRules) {
    if (!rules.has(r.cat)) rules.set(r.cat, []);
    rules.get(r.cat).push(r.payee);
  }
  return `<div class="heading"><div><h1>Categories</h1><small>${list.length} categories · ${db.payeeRules.length} payee defaults</small></div><div class="grow"></div>${btn("categoryEdit", "Add category", "plus", "primary")}</div>
 <div class="panel"><div class="bar"><h3>Category list</h3><div class="grow"></div><label class="search">${ic("search")}<input id="catSearch" placeholder="Find a category or payee"></label></div>
 <table class="catTable"><thead><tr><th>Category</th><th class="num">Transactions</th><th>Assigned payees</th><th></th></tr></thead><tbody>
 ${list
   .map(
     (
       c,
     ) => `<tr><td><b>${esc(c)}</b></td><td class="num">${counts.get(c) || 0}</td><td>${
       (rules.get(c) || [])
         .sort()
         .map((p) => btn("ruleEdit", esc(p), "tag", "text", p))
         .join(" ") || "—"
     }</td>
 <td class="num">${c === uncategorised ? "" : btn("categoryEdit", "", "pencil", "icon", c, "Rename category") + btn("categoryDelete", "", "trash-2", "icon", c, "Delete category")}</td></tr>`,
   )
   .join("")}</tbody></table></div>`;
}
function categoryEdit(old) {
  modal(
    old ? "Rename category" : "New category",
    inp("categoryName", "Category name", old, "required autofocus"),
    old ? "Save changes" : "Add category",
    (f) =>
      save((d) => changeCategory(d, old, f.categoryName), "Category saved."),
  );
}
function categoryDelete(old) {
  const n = db.entries.filter((e) => e.cat === old).length;
  confirm(
    "Delete category?",
    `<p>Delete <b>${esc(old)}</b>? All ${n} linked transactions will remain in their accounts as Uncategorised. The matching payee defaults will be removed and recurring payments will be uncategorised.</p>`,
    "Delete category",
    () => save((d) => changeCategory(d, old, null), "Category removed."),
  );
}
function ruleEdit(payee) {
  const key = norm(payee);
  modal(
    "Payee default",
    `<h3>${esc(payee)}</h3><br>${sel("cat", "Category", categoryOptions(), defaultCategory(db, payee))}<p>Choose Uncategorised to remove this default.</p><label class="inline"><input type="checkbox" name="past">Apply to all existing transactions for this payee</label>`,
    "Save default",
    (f) =>
      save((d) => {
        d.payeeRules = d.payeeRules.filter((r) => norm(r.payee) !== key);
        if (f.cat !== uncategorised) d.payeeRules.push({ payee, cat: f.cat });
        for (const e of [...d.schedules, ...(f.past ? d.entries : [])])
          if (norm(e.payee) === key) e.cat = f.cat;
      }, "Payee default updated."),
  );
}
function tagEntry(id) {
  const e = db.entries.find((x) => x.id === id);
  const payee = e.payee.trim(),
    key = norm(payee);
  const n = db.entries.filter((t) => norm(t.payee) === key).length;
  const options = [["one", "This transaction only"]];
  if (payee) {
    options.push(
      ["future", "This transaction and future entries for this payee"],
      ["all", `All ${n} existing entries and future entries for this payee`],
    );
  }
  modal(
    "Assign category",
    `<h3>${esc(entryName(e, A.id))}</h3><p>${dt(e.date)} · ${cash(signed(e, A.id))}</p>
 ${sel("cat", "Category", categoryOptions(), e.cat)}
 ${sel("scope", "Apply to", options, "one")}
 ${note(payee ? `Current payee default · <b>${esc(defaultCategory(db, payee, "") || "None")}</b><br>Payee changes apply across this instance, including reconciled entries. Choosing Uncategorised for future entries removes the default.` : "This transfer has no named payee. Edit it to add a payee.")}`,
    "Save category",
    (f) =>
      save((d) => assignCategory(d, id, f.cat, f.scope), "Category updated."),
    { sub: sub() },
  );
}
function suggestCategory(e) {
  const pay = $("dialog [name=payee]"),
    cat = $("dialog [name=cat]");
  if (!pay || !cat) return;
  pay.oninput = () => {
    cat.value =
      e && norm(pay.value) === norm(e.payee)
        ? e.cat
        : defaultCategory(db, pay.value);
  };
}
function editProtected(e) {
  const statements = db.statements.filter((s) => s.items.includes(e.id));
  const amount = cash(signed(e, A.id));
  modal(
    e.purchase ? "Investment purchase" : "Edit transaction",
    `<div class="grid">
 ${inp("date", "Transaction date", e.date, 'type="date" required')}
 ${inp("value", "Amount", amount, "disabled")}
 ${fields(e)}${inp("memo", "Description", e.memo, 'maxlength="65536"', "full")}${inp("ref", "Reference", e.ref)}
 </div>
 ${e.purchase ? note(esc(formatN(e.purchase.quantity)) + " units at " + esc(e.purchase.price) + " GBP per unit") : ""}
 ${note(statements.length ? "The amount and account stay fixed. This entry remains in the reconciled statement even if you change its date." : "The original purchase amount is fixed.")}
 <label id="dateConsent" class="inline" hidden><input type="checkbox" name="keep">Keep this transaction reconciled after moving it past the statement date</label>`,
    "Save changes",
    (f) => save((d) => editDetails(d, e.id, f), "Transaction updated."),
    {
      sub: sub(),
      left: reg.reconciled.has(e.id)
        ? ""
        : btn("delete", "Delete", "trash-2", "red", e.id),
    },
  );
  if (e.b) $("dialog [name=payee]").required = false;
  suggestCategory(e);
  const date = $("dialog [name=date]"),
    consent = $("dialog [name=keep]");
  date.oninput = () => {
    consent.checked = false;
    consent.required =
      date.value !== e.date && statements.some((s) => date.value > s.date);
    $("#dateConsent").hidden = !consent.required;
  };
}
function lineName(e) {
  return `<div class="payLine">${btn("tagEntry", "", "tag", "icon tagButton", e.id, "Assign category or payee default")}<div><b>${esc(entryName(e, A.id))}</b><div class="description" hidden>${esc(e.memo || "No description")}${e.ref ? "<small>Reference · " + esc(e.ref) + "</small>" : ""}</div></div></div>`;
}
function expand(id) {
  const row = document.querySelector(
    'tr[data-action=expand][data-id="' + id + '"]',
  );
  const box = row.querySelector(".description");
  box.hidden = !box.hidden;
  row.setAttribute("aria-expanded", String(!box.hidden));
}
function removePosting(id) {
  const e = db.entries.find((x) => x.id === id);
  const text = e.b
    ? locked(db, id)
      ? "Only this side will be removed. The other account keeps its reconciled posting."
      : "Both sides of this transfer will be deleted."
    : "This removes this entry and any linked OFX ID.";
  confirm(
    "Delete transaction?",
    `<p>${esc(entryName(e, A.id))} · ${dt(e.date)} · ${cash(signed(e, A.id))}</p>${note(text)}`,
    "Delete",
    () => save((d) => deletePosting(d, id, A.id), "Transaction deleted."),
  );
}

let reportSettings = null;
const palette = [
  "#623e30",
  "#cc914c",
  "#95796e",
  "#b66343",
  "#dec19a",
  "#49322e",
  "#a09478",
  "#925436",
  "#bc9990",
  "#805f48",
  "#b88459",
  "#765d62",
];
function openReport(kind, id) {
  reportSettings = { ...reportSettings, kind, id };
  go("reports");
}
function reportsPage() {
  if (!db.accounts.length)
    return emptyPanel(
      "file-text",
      "Reports",
      "Add an account to report on its transactions.",
      btn("account", "Add account", "plus", "primary"),
    );
  const latest =
    db.entries.reduce((max, e) => (e.date > max ? e.date : max), "") || today();
  const options = [...new Set(db.accounts.map((a) => a.currency))].map((c) => [
    "ccy:" + c,
    "All " + c + " accounts",
  ]);
  const s = (reportSettings = {
    kind: "category",
    from: latest.slice(0, 4) + "-01-01",
    to: latest > today() ? latest : today(),
    ...reportSettings,
  });
  const statement = s.kind === "statement";
  if (!account(s.id) && !(!statement && options.some(([id]) => id === s.id)))
    s.id = statement ? db.accounts[0].id : options[0][0];
  return `<div class="heading"><h1>Reports</h1><div class="grow"></div>${btn("print", "Print", "printer")}${btn("pdf", "Save PDF", "file-down", "primary")}</div>
 <div class="panel reportForm">
 ${sel(
   "kind",
   "Report",
   [
     ["category", "Category report"],
     ["statement", "Account statement"],
   ],
   s.kind,
 )}
 ${sel("id", "Account", statement ? accList() : [...options, ...accList()], s.id)}
 ${inp("from", "From", s.from, 'type="date" required')}${inp("to", "To", s.to, 'type="date" required')}
 ${btn("showReport", "Apply", "check", "tint")}
 </div><div class="panel" id="paper">${reportBody(s)}</div>`;
}
function updateReport() {
  const get = (name) =>
    document.querySelector('.reportForm [name="' + name + '"]').value;
  const [kind, id, from, to] = ["kind", "id", "from", "to"].map(get);
  ensure(
    validDate(from) && validDate(to) && from <= to,
    "Choose valid dates in chronological order.",
  );
  const needsUpdate = kind !== reportSettings.kind;
  reportSettings = { kind, id, from, to };
  if (needsUpdate) render();
  else $("#paper").innerHTML = reportBody(reportSettings);
}
document.addEventListener("change", (e) => {
  if (e.target.closest(".reportForm") && e.target.tagName === "SELECT")
    run(updateReport);
});
async function outputReport(mode) {
  if (!$("#paper")) return;
  const changing = $(".reportForm [name=kind]").value !== reportSettings.kind;
  updateReport();
  if (changing) return;
  await document.fonts.ready;
  const r = reportSettings;
  const ok = await call("report", {
    mode,
    kind: r.kind,
    from: r.from,
    to: r.to,
  });
  if (ok) toast(mode === "pdf" ? "PDF saved." : "Sent to printer.");
}
function reportBody(s) {
  const a = account(s.id),
    ccy = a?.currency || s.id.slice(4);
  const isStatement = s.kind === "statement";
  const title = isStatement ? "Account statement" : "Category report";
  const scope = a
    ? label(a) +
      (a.number || a.tail ? " · •••• " + (a.number || a.tail).slice(-4) : "")
    : "All " + ccy + " accounts";
  const header = `<div class="paperHead"><div><strong>HOME FINANCES</strong><h2>${title}</h2><b>${esc(scope)}</b></div><div>${esc(env.name)}<br>${dt(s.from)} – ${dt(s.to)}</div></div>`;
  const amount = (v) => cash(v, ccy);
  if (isStatement) {
    const { rows, opening, end } = statementReport(db, a, s.from, s.to);
    const line = (label, v) =>
      `<tr class="reportTotal"><td colspan="4">${label}</td><td class="num">${amount(v)}</td></tr>`;
    return (
      header +
      `<table class="statementTable"><thead><tr><th>Date</th><th>Payee and description</th><th class="num">Money out</th><th class="num">Money in</th><th class="num">Balance</th></tr></thead><tbody>
 ${line("Opening balance", opening)}${rows.map(({ e, balance, value }) => `<tr><td>${dt(e.date)}</td><td><b>${esc(entryName(e, a.id))}</b><small>${esc([e.memo, e.ref].filter(Boolean).join(" · "))}</small></td><td class="num">${value < 0 ? amount(-value) : ""}</td><td class="num">${value > 0 ? amount(value) : ""}</td><td class="num">${amount(balance)}</td></tr>`).join("")}
 ${line("Ending balance", end)}</tbody></table><p>${rows.length} transactions · Includes all entries recorded in this account for the selected dates.</p>`
    );
  }
  const ids = new Set(
    a ? [a.id] : db.accounts.filter((x) => x.currency === ccy).map((x) => x.id),
  );
  const groups = categoryReport(db, ids, s.from, s.to),
    titles = ["Income", "Expenditure"];
  const total = (g) => sum(g, (c) => c.total);
  return (
    header +
    `<div class="pies">${groups.map((g, j) => pie(g, titles[j], amount, total(g))).join("")}</div>
 <div class="reportNet"><span>Net income</span><b>${amount(total(groups[0]) - total(groups[1]))}</b></div>
 <p>Excludes linked transfers, investment purchases and reconciliation adjustments.</p>
 ${groups
   .map(
     (
       g,
       j,
     ) => `<table class="categoryBreakdown"><thead><tr><th>${titles[j]} by category and payee</th><th class="num">Share</th><th class="num">${ccy}</th></tr></thead><tbody>
 ${g.map((c, i) => `<tr class="reportTotal"><td>${swatch(i)}${esc(c.name)}</td><td class="num">${percent(c.total, total(g))}</td><td class="num">${amount(c.total)}</td></tr>${c.payees.map((p) => `<tr><td class="subPayee">${esc(p.name)}</td><td></td><td class="num">${amount(p.total)}</td></tr>`).join("")}`).join("")}
 <tr class="reportTotal"><td colspan="2">Total ${titles[j].toLowerCase()}</td><td class="num">${amount(total(g))}</td></tr></tbody></table>`,
   )
   .join("")}`
  );
}
const percent = (part, total) => ((100 * part) / total).toFixed(1) + "%";
const swatch = (i) =>
  `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill="${palette[i % palette.length]}"/></svg>`;
function pie(groups, title, amount, total) {
  let start = 0;
  const point = (v) =>
    [
      80 + 76 * Math.sin(v * 2 * Math.PI),
      80 - 76 * Math.cos(v * 2 * Math.PI),
    ].join(" ");
  const top = groups.slice(0, 5);
  if (groups.length > 5)
    top.push({
      name: "Other slices",
      total: sum(groups.slice(5), (c) => c.total),
    });
  const slices = groups
    .map((g, i) => {
      const fraction = g.total / total,
        end = start + fraction;
      const shape =
        groups.length === 1
          ? '<circle cx="80" cy="80" r="76"/>'
          : `<path d="M80 80 L${point(start)} A76 76 0 ${fraction > 0.5 ? 1 : 0} 1 ${point(end)} Z"/>`;
      start = end;
      return `<g fill="${palette[i % palette.length]}" stroke="#fffdf9" stroke-width="${groups.length > 16 ? 0.3 : 1.5}"><title>${esc(g.name)} · ${amount(g.total)}</title>${shape}</g>`;
    })
    .join("");
  return `<div class="pie"><small>${title}</small><h2>${amount(total)}</h2><div><svg viewBox="0 0 160 160" role="img" aria-label="${title} by category">${slices || '<circle cx="80" cy="80" r="76" fill="#e9ddd1"/>'}</svg><div>${top.map((g, i) => `<div class="legend">${i < 5 ? swatch(i) : "…"}<span>${esc(g.name)}</span><b>${percent(g.total, total)}</b></div>`).join("") || "No entries"}</div></div></div>`;
}

import { ensure, money, validDate } from "./ledger.js";
function decode(bytes) {
  const header = new TextDecoder().decode(bytes.slice(0, 500));
  if (bytes[0] === 255 && bytes[1] === 254)
    return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255)
    return new TextDecoder("utf-16be").decode(bytes);
  const label =
    header.match(/CHARSET\s*:\s*([\w-]+)/i)?.[1] ||
    header.match(/encoding=["']([^"']+)/i)?.[1];
  if (label && !/^(?:none|unicode|utf-?8)$/i.test(label)) {
    try {
      return new TextDecoder(
        /^125\d$/.test(label) ? "windows-" + label : label,
      ).decode(bytes);
    } catch {}
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
function field(s, k) {
  const raw = new RegExp(
    "<" + k + "\\b[^>]*>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))",
    "i",
  ).exec(s);
  if (!raw) return "";
  if (raw[1] != null) return raw[1].trim();
  return raw[2]
    .trim()
    .replace(/&(amp|lt|gt|quot|apos|#x[\da-f]+|#\d+);/gi, (_, c) =>
      c.startsWith("#")
        ? String.fromCodePoint(Number(c.slice(1).replace(/^x/i, "0x")))
        : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[c.toLowerCase()],
    );
}
function day(s) {
  const d = s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
  ensure(validDate(d), "Invalid OFX date.");
  return d;
}
async function hash(s) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(h), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
export async function parseOFX(bytes) {
  ensure(
    bytes.length < 32 * 1024 * 1024,
    "Choose an OFX file smaller than 32 MB.",
  );
  const text = decode(bytes).replace(/<!--[\s\S]*?-->/g, "");
  ensure(
    /<OFX\b/i.test(text) && /<\/OFX\s*>/i.test(text),
    "The file is not a complete OFX document.",
  );
  ensure(
    !/<(?:CORRECTFITID|CORRECTACTION|INVSTMTRS)\b/i.test(text),
    "This file includes corrections or security trades. Use a standard bank or credit card statement.",
  );
  const blocks = [
    ...text.matchAll(/<(STMTRS|CCSTMTRS)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi),
  ];
  ensure(
    blocks.length && blocks.length === text.match(/<(?:CC)?STMTRS\b/gi)?.length,
    "No complete bank or credit card statement found.",
  );
  const out = [];
  for (const [, kind, s] of blocks) {
    const card = kind.toUpperCase() === "CCSTMTRS",
      acct = field(s, "ACCTID"),
      currency = field(s, "CURDEF").toUpperCase();
    const source = acct
      ? await hash(JSON.stringify([card, field(s, "BANKID"), acct]))
      : "";
    const rows = [],
      counts = new Map(),
      ids = new Map();
    for (const [, t] of s.matchAll(
      /<STMTTRN\b[^>]*>([\s\S]*?)<\/STMTTRN\s*>/gi,
    )) {
      try {
        const date = day(field(t, "DTPOSTED") || field(t, "DTUSER")),
          value = money(field(t, "TRNAMT")),
          memo = field(t, "MEMO"),
          ref = field(t, "CHECKNUM") || field(t, "REFNUM");
        const payee =
          field(t, "NAME") || memo || field(t, "TRNTYPE") || "Bank entry";
        const fit = field(t, "FITID"),
          fp = JSON.stringify([date, value, payee, memo, ref]);
        const n = (counts.get(fp) || 0) + 1;
        counts.set(fp, n);
        const key = fit
          ? "id:" + fit
          : "fallback:" + (await hash(fp)) + ":" + n;
        ensure(
          !ids.has(key) || ids.get(key) === fp,
          "Bank transaction ID is reused with different details.",
        );
        ids.set(key, fp);
        rows.push({
          date,
          value,
          payee,
          memo: memo === payee ? "" : memo,
          ref,
          cat: "Uncategorised",
          key,
        });
      } catch (e) {
        throw Error("Transaction " + (rows.length + 1) + " • " + e.message);
      }
    }
    ensure(
      rows.length && rows.length === s.match(/<STMTTRN\b/gi)?.length,
      "No transactions found or a transaction is incomplete.",
    );
    const bal = s.match(/<LEDGERBAL\b[^>]*>([\s\S]*?)<\/LEDGERBAL\s*>/i)?.[1];
    const hint =
      bal && field(bal, "BALAMT") && field(bal, "DTASOF")
        ? { date: day(field(bal, "DTASOF")), end: money(field(bal, "BALAMT")) }
        : null;
    out.push({
      rows,
      source,
      card,
      currency,
      tail: acct.slice(-4),
      type: card
        ? "Credit Card"
        : field(s, "ACCTTYPE").toUpperCase() === "SAVINGS"
          ? "Savings"
          : "Current",
      hint,
    });
  }
  return out;
}

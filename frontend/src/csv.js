// Reads bank exports in the browser and rewrites them as the date,description,amount
// CSV that POST /api/imports accepts. The server's parse_csv() stays the only set of
// import rules, so a rewritten file gets exactly the checks a hand-made one does.

const ANIX_COLUMNS = ['date', 'description', 'amount'];
const TYPES = ['income', 'expense', 'transfer', 'refund', 'unknown'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMERIC_DATE = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[T\s].*)?$/;
const DAY_MONTH_YEAR = /^(\d{1,2})[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{2,4})$/i;
const MONTH_DAY_YEAR = /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{2,4})$/i;
const HEADER_WORDS = /date|descr|payee|memo|amount|debit|credit|withdraw|deposit|merchant|details|transaction|balance/i;

const clean = value => String(value ?? '').trim();
const lower = value => clean(value).toLowerCase();
const quote = value => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** Splits CSV text into records. Quoted fields may contain commas, doubled quotes, and
 * line breaks. A quotation mark opens a quoted field only at the start of a field (after
 * any spaces); elsewhere it is text, as in Python's csv module, so `55" TV` stays one value.
 * Blank lines are skipped, as Python's csv.DictReader skips them, so record numbers match
 * the "Row N" numbers in the server's messages (the header is row 1). A quoted field that
 * never closes takes in the rest of the file; unclosedQuoteRow is the record where it
 * opened, or 0. */
export function parseCsv(text) {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records = [];
  let record = [], field = '', quoted = false, content = false, opened = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !field.trim()) { quoted = true; content = true; field = ''; opened = records.length + 1; }
    else if (c === ',') { record.push(field); field = ''; content = true; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      if (content) { record.push(field); records.push(record); }
      record = []; field = ''; content = false;
    } else { field += c; content = true; }
  }
  if (content) { record.push(field); records.push(record); }
  return { records, unclosedQuote: quoted, unclosedQuoteRow: quoted ? opened : 0 };
}

/** True when the first record names the date, description, and amount columns, which is
 * all the server needs (names are compared trimmed and lowercased, as the server does). */
export function hasAnixColumns(header = []) {
  const names = header.map(lower);
  return ANIX_COLUMNS.every(name => names.includes(name));
}

function makeDate(year, month, day) {
  const y = year.length === 2 ? 2000 + Number(year) : year.length === 4 ? Number(year) : NaN;
  const m = Number(month), d = Number(day);
  if (!Number.isInteger(y) || m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const monthNumber = name => {
  const index = MONTHS.indexOf(name.slice(0, 3).toLowerCase());
  return index < 0 ? null : String(index + 1);
};

/** Converts one date to YYYY-MM-DD, or returns null. format is 'mdy', 'dmy', or 'ymd' and
 * only matters for all-number dates whose year comes last; month names are unambiguous. */
export function convertDate(value, format) {
  const text = clean(value);
  let parts = DAY_MONTH_YEAR.exec(text);
  if (parts) return monthNumber(parts[2]) && makeDate(parts[3], monthNumber(parts[2]), parts[1]);
  parts = MONTH_DAY_YEAR.exec(text);
  if (parts) return monthNumber(parts[1]) && makeDate(parts[3], monthNumber(parts[1]), parts[2]);
  parts = NUMERIC_DATE.exec(text);
  if (!parts) return null;
  const [, a, b, c] = parts;
  if (a.length === 4 || format === 'ymd') return makeDate(a, b, c);
  return format === 'dmy' ? makeDate(c, b, a) : makeDate(c, a, b);
}

/** Guesses the order of all-number dates from sample values. Year first is chosen only when
 * every date starts with a four-digit year, which any setting reads correctly anyway. For
 * the rest, a day above 12 settles it; when nothing does, month first is assumed, as in
 * US bank exports. */
export function detectDateFormat(values) {
  let yearFirst = false, other = false, dayFirst = false, monthFirst = false;
  for (const value of values) {
    const parts = NUMERIC_DATE.exec(clean(value));
    if (!parts) continue;
    if (parts[1].length === 4) { yearFirst = true; continue; }
    other = true;
    if (Number(parts[1]) > 12) dayFirst = true;
    if (Number(parts[2]) > 12) monthFirst = true;
  }
  if (yearFirst && !other) return 'ymd';
  return dayFirst && !monthFirst ? 'dmy' : 'mdy';
}

/** Reads a money amount as integer cents, or returns null. Accepts $, USD, thousands
 * separators, a leading or trailing minus, and parentheses for negative numbers. */
export function parseCents(value) {
  let text = clean(value).replace(/[‒–—−]/g, '-');
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1).trim(); }
  if (text.endsWith('-')) { negative = !negative; text = text.slice(0, -1).trim(); }
  text = text.replace(/^(usd|us\$)\s*/i, '').replace(/\s*usd$/i, '');
  for (let step = 0; step < 2; step++) {
    if (text.startsWith('-')) { negative = !negative; text = text.slice(1).trim(); }
    else if (text.startsWith('+')) text = text.slice(1).trim();
    if (text.startsWith('$')) text = text.slice(1).trim();
  }
  const parts = /^(\d*)(?:\.(\d{1,2}))?$/.exec(text.replace(/[,\s]/g, ''));
  if (!parts || (!parts[1] && !parts[2])) return null;
  const cents = Number(parts[1] || '0') * 100 + Number((parts[2] || '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

export function formatCents(cents) {
  const size = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(size / 100)}.${String(size % 100).padStart(2, '0')}`;
}

const looksLikeData = record => record.some(value => convertDate(value, 'mdy') || convertDate(value, 'dmy'));

/** The record that holds the column names: the first of the opening records with at least
 * two header-like names and no dates, which skips summary lines some banks put on top.
 * Returns -1 when the file starts with data. */
export function findHeaderRow(records) {
  const found = records.slice(0, 15).findIndex(record => !looksLikeData(record) && record.filter(value => HEADER_WORDS.test(value)).length >= 2);
  if (found >= 0) return found;
  return records.length && looksLikeData(records[0]) ? -1 : 0;
}

/** Display names for the columns: the header's names, or Column 1, Column 2, and so on. */
export function columnNames(records, headerRow) {
  const width = Math.max(0, ...records.slice(Math.max(0, headerRow), Math.max(0, headerRow) + 20).map(record => record.length));
  return Array.from({ length: width }, (_, i) => (headerRow >= 0 && clean(records[headerRow][i])) || `Column ${i + 1}`);
}

/** Proposes how to read a file: which record holds the names, which columns hold the date,
 * description, and amount, the date order, and how spending is signed. Pass headerRow to
 * redo the guess after the person picks a different record for the column names. */
export function guessMapping(records, headerRow = findHeaderRow(records)) {
  const names = columnNames(records, headerRow).map(name => name.toLowerCase());
  const body = records.slice(headerRow + 1, headerRow + 81);
  const values = column => body.map(record => clean(record[column])).filter(Boolean);
  const share = (column, test) => {
    const list = values(column);
    return list.length ? list.filter(test).length / list.length : 0;
  };
  const isDate = value => Boolean(convertDate(value, 'mdy') || convertDate(value, 'dmy'));
  const isAmount = value => parseCents(value) !== null;
  const pick = (...tests) => {
    for (const test of tests) {
      const index = names.findIndex(name => (typeof test === 'string' ? name === test : test.test(name)));
      if (index >= 0) return index;
    }
    return -1;
  };
  const columns = names.map((_, i) => i);
  let date = pick('date', 'transaction date', 'trans. date', 'trans date', 'posting date', 'posted date', 'post date', /date/);
  if (date < 0) date = columns.find(i => share(i, isDate) > .8) ?? -1;
  let amount = pick('amount', 'transaction amount', /amount|\bamt\b/);
  const debit = pick('debit', 'withdrawal', 'withdrawals', 'money out', 'paid out', /debit|withdraw|money out|paid out|outflow/);
  const credit = pick('credit', 'deposit', 'deposits', 'money in', 'paid in', /credit|deposit|money in|paid in|inflow/);
  const mode = amount < 0 && debit >= 0 && credit >= 0 ? 'split' : 'single';
  if (amount < 0 && mode === 'single') amount = columns.find(i => i !== date && share(i, isAmount) > .8) ?? -1;
  let description = pick('description', 'payee', 'merchant', 'name', 'transaction description', 'details', 'memo', /descr|payee|merchant|narrative|detail|memo/);
  if (description < 0) {
    const used = new Set([date, amount, debit, credit]);
    const length = column => values(column).reduce((total, value) => total + value.length, 0) / Math.max(1, values(column).length);
    description = columns.filter(i => !used.has(i) && share(i, value => isDate(value) || isAmount(value)) < .5).sort((a, b) => length(b) - length(a))[0] ?? -1;
  }
  // Spending counts as positive only when most of at least three amounts are positive;
  // otherwise Anix's own convention, spending as negative numbers, is assumed.
  const amounts = mode === 'single' && amount >= 0 ? values(amount).map(parseCents).filter(Boolean) : [];
  const spending = amounts.length >= 3 && amounts.filter(cents => cents > 0).length / amounts.length > .6 ? 'positive' : 'negative';
  return { headerRow, date, dateFormat: detectDateFormat(date >= 0 ? values(date) : []), description, mode, amount, debit, credit, spending };
}

/** Writes the records as an Anix CSV using a mapping from guessMapping(). Rows with no
 * amount or a zero amount are left out, because the server rejects them. A value that
 * cannot be converted is written unchanged, so the server reports that row. rowMap gives
 * the original record number of each written row, to translate the server's row numbers. */
export function buildAnixCsv(records, mapping, categories) {
  const { headerRow, date, dateFormat, description, mode, amount, debit, credit, spending } = mapping;
  const header = headerRow >= 0 ? records[headerRow].map(lower) : [];
  const rows = records.slice(headerRow + 1);
  const used = [date, description, amount, debit, credit];
  const column = name => {
    const index = header.indexOf(name);
    return index >= 0 && !used.includes(index) ? index : -1;
  };
  const allValid = (index, test) => rows.every(record => !clean(record[index]) || test(clean(record[index])));
  // Anix's optional columns are kept when the file has them and the server would accept them.
  const extras = [];
  for (const name of ['transaction_id', 'account_label']) if (column(name) >= 0) extras.push([name, column(name), clean]);
  if (column('category') >= 0 && allValid(column('category'), value => categories.includes(value))) extras.push(['category', column('category'), clean]);
  if (column('transaction_type') >= 0 && allValid(column('transaction_type'), value => TYPES.includes(value.toLowerCase()))) extras.push(['transaction_type', column('transaction_type'), clean]);
  if (column('statement_start') >= 0 && column('statement_end') >= 0) {
    const toDate = value => (clean(value) ? convertDate(value, dateFormat) ?? clean(value) : '');
    extras.push(['statement_start', column('statement_start'), toDate], ['statement_end', column('statement_end'), toDate]);
  }
  const lines = [['date', 'description', 'amount', ...extras.map(([name]) => name)].join(',')];
  const rowMap = [], noAmount = [], zero = [];
  let shortened = 0;
  rows.forEach((record, index) => {
    const number = headerRow + index + 2;
    let cents = null, unreadable = null;
    if (mode === 'split') {
      const out = clean(record[debit]), into = clean(record[credit]);
      if (!out && !into) { noAmount.push(number); return; }
      const paid = out ? parseCents(out) : 0, received = into ? parseCents(into) : 0;
      if (paid === null || received === null) unreadable = [out, into].filter(Boolean).join(' / ');
      else cents = Math.abs(received) - Math.abs(paid);
    } else {
      const raw = clean(record[amount]);
      if (!raw) { noAmount.push(number); return; }
      const parsed = parseCents(raw);
      if (parsed === null) unreadable = raw;
      else cents = spending === 'positive' ? -parsed : parsed;
    }
    if (cents === 0) { zero.push(number); return; }
    const fullText = clean(record[description]).replace(/\s+/g, ' ');
    if (fullText.length > 140) shortened++;
    const rawDate = clean(record[date]);
    const fields = [convertDate(rawDate, dateFormat) ?? rawDate, fullText.slice(0, 140), unreadable ?? formatCents(cents), ...extras.map(([, index, convert]) => convert(record[index]))];
    lines.push(fields.map(quote).join(','));
    rowMap.push(number);
  });
  return { text: `${lines.join('\n')}\n`, rowMap, noAmount, zero, shortened, kept: extras.map(([name]) => name) };
}

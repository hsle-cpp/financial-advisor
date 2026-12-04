import React, { useEffect, useMemo, useRef, useState } from 'react';
import { request, sampleCsv } from './api';
import { buildAnixCsv, columnNames, guessMapping, hasAnixColumns, parseCents, parseCsv } from './csv';

const NAV = [['home', 'Home'], ['activity', 'Activity'], ['goals', 'Goals'], ['insights', 'Insights']];
const CATEGORIES = ['Income', 'Housing', 'Groceries', 'Dining', 'Transport', 'Utilities', 'Subscriptions', 'Shopping', 'Health', 'Debt', 'Savings', 'Other'];
const money = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(value) || 0);
const month = period => period ? new Date(`${period}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '';
const date = value => new Date(`${value}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const STARTER_QUESTIONS = ['What did I spend most on?', 'What changed from last month?', 'Are any charges repeated?'];
const fullDate = value => new Date(value.length === 10 ? `${value}T00:00:00` : value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const plural = (count, word) => `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;
const NO_MESSAGES = [];
const DATE_FORMATS = [['mdy', 'Month first (03/15/2026)'], ['dmy', 'Day first (15/03/2026)'], ['ymd', 'Year first (2026-03-15)']];
// Each theme: icon, label, and the theme the button switches to next.
const THEMES = { auto: ['◐', 'Auto', 'light'], light: ['☀', 'Light', 'dark'], dark: ['☾', 'Dark', 'auto'] };

/** Makes a server CSV message easier to act on. rowMap, from buildAnixCsv(), turns the row
 * numbers of a converted file back into the rows of the file the person chose. */
function describeProblem(problem, rowMap) {
  let text = problem.replace(/Invalid isoformat string: '(.*)'$/, "the date '$1' is not written as YYYY-MM-DD");
  const row = /^Row (\d+):/.exec(text);
  if (row && rowMap) text = text.replace(/^Row \d+/, `Row ${rowMap[Number(row[1]) - 2] ?? row[1]}`);
  return text;
}

function Button({ children, onClick, type = 'button', variant = 'primary', disabled = false }) {
  return <button type={type} className={`button ${variant}`} onClick={onClick} disabled={disabled}>{children}</button>;
}
function Card({ children, className = '', ...props }) { return <section className={`card ${className}`} {...props}>{children}</section>; }
function PageTitle({ eyebrow, title, description }) { return <header className="page-title"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1>{description && <p>{description}</p>}</header>; }
function Evidence({ item, period, revision }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  async function inspect(id = item.id) {
    try { setError(''); setDetail(await request(`/api/evidence/${encodeURIComponent(id)}?period=${period}&analysisRevision=${revision}`)); }
    catch (e) { setDetail(null); setError(e.message); }
  }
  return <details className="source" onToggle={e => { if (e.currentTarget.open) inspect(); }}><summary>View source</summary>{error ? <p className="error">{error}</p> : <><p>{detail?.text || item.text || 'Loading source…'}</p>{detail?.sourceIds?.map(id => <button className="text-button" key={id} onClick={() => inspect(id)}>{id} ↗</button>)}{detail?.version && <small>Guidance version {detail.version} · {detail.review_status || 'review status unknown'}</small>}</>}</details>;
}
function Coverage({ coverage, goActivity }) {
  if (!coverage) return null;
  const overlap = coverage.overlapCandidates?.length || 0;
  const caution = coverage.status === 'partial' || overlap > 0;
  return <div className={`coverage ${caution ? 'caution' : ''}`}><div><strong>{overlap ? 'Some transactions may appear twice' : coverage.status === 'partial' ? 'This month may be incomplete' : 'About these totals'}</strong><p>These figures only reflect imported transactions. Statement completeness is not verified.</p></div><details><summary>See data details</summary><ul>{coverage.notes?.map((note, i) => <li key={i}>{note}</li>)}</ul>{overlap > 0 && <p>{overlap} possible overlap{overlap === 1 ? '' : 's'} found. Check the transactions before relying on totals.</p>}{goActivity && <button className="text-button" onClick={goActivity}>Review activity ↗</button>}</details></div>;
}
function Review({ data, period }) {
  const [mode, setMode] = useState('MONTHLY');
  const [setup, setSetup] = useState(null);
  const [run, setRun] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { request('/api/agent-reviews/setup').then(setSetup).catch(e => setError(e.message)); }, []);
  useEffect(() => { setRun(null); setError(''); }, [period, data.analysisRevision, data.consent]);
  useEffect(() => { if (!run || !['QUEUED', 'RUNNING'].includes(run.status)) return; const timer = setInterval(() => request(`/api/agent-reviews/${run.id}`).then(setRun).catch(e => setError(e.message)), 1000); return () => clearInterval(timer); }, [run?.id, run?.status]);
  async function start() {
    setError(''); setRun(null);
    try { setRun(await request('/api/agent-reviews', 'POST', { mode, period, expectedAnalysisRevision: data.analysisRevision }, { 'Idempotency-Key': crypto.randomUUID() })); }
    catch (e) { setError(e.message); }
  }
  return <Card><div className="section-top"><div><span className="eyebrow">OPTIONAL GUIDANCE</span><h2>Review this month</h2></div></div><p>Get a short explanation of your recorded spending and a question to consider next.</p><div className="review-options" role="group" aria-label="Review focus">{[['MONTHLY', 'Whole month'], ['SPENDING', 'Spending'], ['SAVINGS_GOAL', 'Your goal']].map(([key, label]) => <button key={key} className={`option ${mode === key ? 'active' : ''}`} aria-pressed={mode === key} onClick={() => { setMode(key); setRun(null); }}>{label}</button>)}</div>{setup?.status === 'READY' ? <Button onClick={start} disabled={!data.consent || !period || ['QUEUED', 'RUNNING'].includes(run?.status)}>Start review</Button> : <div className="inline-note">{setup?.status === 'OFFLINE' ? 'Local AI is unavailable. Your monthly totals and activity are still available.' : setup?.status === 'MODEL_MISSING' ? 'The local AI model needs to be installed before a review can run.' : 'Checking local AI availability…'}<details><summary>Setup details</summary><p>Start Ollama and run <code>./scripts/setup-ollama.sh</code> on this computer.</p></details></div>}{['QUEUED', 'RUNNING'].includes(run?.status) && <p role="status">Preparing your review…</p>}{error && <p className="error" role="alert">{error}</p>}{run?.status === 'COMPLETED' && <div className="review-results">{run.mock && <p className="inline-note">Demo review from mock mode. No local language model was used.</p>}{run.proseFallback && <p className="inline-note">This review uses a verified written summary because the local AI response could not be checked.</p>}{run.sections?.length ? run.sections.map(section => <section key={section.key} className="review-section"><h3>{section.title}</h3><p>{section.text}</p><details><summary>Why am I seeing this?</summary>{section.evidenceIds?.map(id => { const item = run.evidence?.find(e => e.id === id); return item && <Evidence key={id} item={item} period={period} revision={data.analysisRevision} />; })}</details></section>) : <p>{run.action}</p>}</div>}<p className="fine-print">Educational guidance is a classroom draft pending human review. Check sources before acting.</p></Card>;
}

function ColumnMapper({ records, mapping, onChange, converted, onUseOriginal }) {
  const names = columnNames(records, mapping.headerRow);
  const body = records.slice(mapping.headerRow + 1);
  const example = column => {
    const value = body.map(record => (record[column] ?? '').trim()).find(Boolean);
    return value ? ` · ${value.length > 24 ? `${value.slice(0, 23)}…` : value}` : '';
  };
  const set = changes => onChange({ ...mapping, ...changes });
  const columnSelect = (key, label) => (
    <label>{label}
      <select value={mapping[key]} onChange={e => set({ [key]: Number(e.target.value) })}>
        <option value={-1}>Choose a column</option>
        {names.map((name, column) => <option key={column} value={column}>{name}{example(column)}</option>)}
      </select>
    </label>
  );
  const notes = [
    converted.noAmount.length > 0 && `Left out ${plural(converted.noAmount.length, 'row')} with no amount, such as a balance line (row ${converted.noAmount.slice(0, 5).join(', ')}${converted.noAmount.length > 5 ? ', …' : ''}).`,
    converted.zero.length > 0 && `Left out ${plural(converted.zero.length, 'row')} with a zero amount (row ${converted.zero.slice(0, 5).join(', ')}${converted.zero.length > 5 ? ', …' : ''}).`,
    converted.shortened > 0 && `Shortened ${plural(converted.shortened, 'description')} to Anix's limit of 140 characters.`,
    converted.kept.length > 0 && `Also kept these Anix columns: ${converted.kept.join(', ')}.`,
  ].filter(Boolean);
  return (
    <div className="mapper">
      <div className="mapper-head">
        <div><span className="eyebrow">YOUR BANK'S FORMAT</span><h3>How should Anix read this file?</h3><p>Anix guessed these settings. Check the preview below before adding the file.</p></div>
        {onUseOriginal && <button className="text-button" onClick={onUseOriginal}>Use the file as it is</button>}
      </div>
      <div className="mapper-grid">
        <label className="wide">Column names
          <select value={mapping.headerRow} onChange={e => onChange(guessMapping(records, Number(e.target.value)))}>
            <option value={-1}>The file has no column names</option>
            {records.slice(0, 15).map((record, index) => <option key={index} value={index}>Row {index + 1}: {record.filter(value => value.trim()).join(', ').slice(0, 70)}</option>)}
          </select>
        </label>
        {columnSelect('date', 'Date')}
        <label>Date format
          <select value={mapping.dateFormat} onChange={e => set({ dateFormat: e.target.value })}>
            {DATE_FORMATS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <div className="wide">{columnSelect('description', 'Description')}</div>
        <fieldset className="wide">
          <legend>Amounts</legend>
          <label className="choice"><input type="radio" name="amount-mode" checked={mapping.mode === 'single'} onChange={() => set({ mode: 'single' })} /> One amount column</label>
          <label className="choice"><input type="radio" name="amount-mode" checked={mapping.mode === 'split'} onChange={() => set({ mode: 'split' })} /> Separate columns for money out and money in</label>
        </fieldset>
        {mapping.mode === 'single' ? <>
          {columnSelect('amount', 'Amount')}
          <label>Spending is shown as
            <select value={mapping.spending} onChange={e => set({ spending: e.target.value })}>
              <option value="negative">Negative numbers (-12.50)</option>
              <option value="positive">Positive numbers (12.50)</option>
            </select>
          </label>
        </> : <>
          {columnSelect('debit', 'Money out (debit)')}
          {columnSelect('credit', 'Money in (credit)')}
        </>}
      </div>
      {notes.length > 0 && <ul className="mapper-notes">{notes.map(note => <li key={note}>{note}</li>)}</ul>}
    </div>
  );
}

function ImportDialog({ seed, consentOn, busy, result, onFile, onSample, onCommit, onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [agreed, setAgreed] = useState(consentOn);
  useEffect(() => {
    if (!seed) return;
    const { records, unclosedQuoteRow } = parseCsv(seed.text);
    setFile({ ...seed, records, unclosedQuoteRow });
    // A file without Anix's column names opens the column settings right away.
    setMapping(records.length && !hasAnixColumns(records[0]) ? guessMapping(records) : null);
  }, [seed]);
  const converted = useMemo(() => (file && mapping ? buildAnixCsv(file.records, mapping, CATEGORIES) : null), [file, mapping]);
  const upload = converted ? converted.text : file?.text;
  // The server never sees the original quoting of a converted file, so the browser reports a
  // quote that never closes: the rows after it would be read as one value.
  const brokenQuote = mapping ? file?.unclosedQuoteRow || 0 : 0;
  useEffect(() => {
    if (!file) { setPreview(null); setChecking(false); return; }
    let active = true;
    setChecking(true);
    setPreviewError('');
    const timer = setTimeout(() => {
      request('/api/imports/preview', 'POST', { filename: file.name, csv: upload })
        .then(value => { if (active) setPreview(value); })
        .catch(error => { if (active) { setPreview(null); setPreviewError(error.message); } })
        .finally(() => { if (active) setChecking(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [file, upload]);
  // An unconverted file whose amounts are all positive may list spending as positive numbers.
  const allPositive = useMemo(() => {
    if (!file || mapping || !file.records.length) return false;
    const column = file.records[0].map(name => name.trim().toLowerCase()).indexOf('amount');
    const amounts = file.records.slice(1).map(record => parseCents(record[column])).filter(Boolean);
    return amounts.length >= 3 && amounts.every(cents => cents > 0);
  }, [file, mapping]);
  const adjust = () => setMapping(guessMapping(file.records));
  const close = event => { if (event.target === event.currentTarget) onClose(); };
  if (result) {
    return <div className="modal-backdrop" onMouseDown={close}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <button className="modal-close" aria-label="Close dialog" onClick={onClose}>×</button>
      <span className="eyebrow">STATEMENT ADDED</span>
      <h2 id="import-title">You're ready to explore</h2>
      <p>{result.replayed ? 'This statement was already added, so no transactions were counted twice.' : `${result.acceptedCount || 0} transactions were added.`}</p>
      {result.periods?.length > 0 && <p>Months available: {result.periods.map(month).join(', ')}.</p>}
      {result.savedRuleMatches > 0 && <p className="inline-note">{plural(result.savedRuleMatches, 'transaction')} got a category from your saved rules.</p>}
      {result.ignoredColumns?.length > 0 && <p className="inline-note">Columns not used: {result.ignoredColumns.join(', ')}.</p>}
      <Button onClick={onDone}>See my month</Button>
    </div></div>;
  }
  return <div className="modal-backdrop" onMouseDown={close}><div className="modal import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title">
    <button className="modal-close" aria-label="Close dialog" onClick={onClose}>×</button>
    <span className="eyebrow">ADD TRANSACTIONS</span>
    <h2 id="import-title">Add a statement</h2>
    <p>Choose the CSV file your bank exports. Anix checks it and shows what it will add before anything is saved.</p>
    <label className="file-picker">Choose a CSV file, or drop one here<input type="file" accept=".csv,text/csv" onChange={e => { const chosen = e.target.files?.[0]; e.target.value = ''; if (chosen) onFile(chosen); }} /></label>
    <button className="text-button" onClick={onSample}>Or use the sample statement ↗</button>
    {file && <p className="selected-file">Selected: <strong>{file.name}</strong></p>}
    {file && mapping && <ColumnMapper records={file.records} mapping={mapping} onChange={setMapping} converted={converted} onUseOriginal={hasAnixColumns(file.records[0] || []) ? () => setMapping(null) : null} />}
    {file && <div className="import-preview" aria-live="polite">
      {checking && !preview && <p role="status">Checking the file…</p>}
      {previewError && <p className="error">{previewError}</p>}
      {brokenQuote > 0 && <div className="preview-problems">
        <strong>1 problem to fix before this file can be added</strong>
        <ul><li>Row {brokenQuote}: a quotation mark opens a value that never closes, so Anix cannot tell where this row and the rows after it end. Fix the quotation marks in the file, then choose it again.</li></ul>
      </div>}
      {preview?.valid && !brokenQuote && <>
        <strong className="preview-title">Ready to add {plural(preview.acceptedCount, 'transaction')}</strong>
        <p>{fullDate(preview.observedStart)} to {fullDate(preview.observedEnd)} · {preview.periods.map(month).join(', ')}</p>
        {preview.alreadyImported && <p className="inline-note">You already added this exact file, so adding it again changes nothing.</p>}
        {!preview.alreadyImported && preview.possibleDuplicates > 0 && <p className="inline-note caution">{plural(preview.possibleDuplicates, 'row')} match transactions you already added from another file. Anix adds them and flags them as possible overlaps, so check those months' totals.</p>}
        {allPositive && <p className="inline-note caution">Every amount in this file is positive, so Anix would count all of it as money in. If your bank shows spending as positive numbers, <button className="text-button" onClick={adjust}>adjust the columns and formats</button>.</p>}
        {preview.savedRuleMatches > 0 && <p className="fine-print">{plural(preview.savedRuleMatches, 'row')} will get a category from your saved rules.</p>}
        {preview.ignoredColumns.length > 0 && <p className="fine-print">Columns not used: {preview.ignoredColumns.join(', ')}.</p>}
        <div className="table-scroll"><table className="preview-table">
          <caption className="sr-only">The first rows as Anix will add them</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Amount</th><th scope="col">Category</th></tr></thead>
          <tbody>{preview.sample.map((row, index) => <tr key={index}><td>{fullDate(row.date)}</td><td>{row.description}</td><td className={Number(row.amount) > 0 ? 'positive' : ''}>{money(row.amount)}</td><td>{row.category}</td></tr>)}</tbody>
        </table></div>
        {preview.acceptedCount > preview.sample.length && <p className="fine-print">Showing the first {preview.sample.length} of {plural(preview.acceptedCount, 'row')}.</p>}
      </>}
      {preview && !preview.valid && !brokenQuote && <div className="preview-problems">
        <strong>{plural(preview.problemCount, 'problem')} to fix before this file can be added</strong>
        <ul>{preview.problems.slice(0, 20).map((problem, index) => <li key={index}>{describeProblem(problem, converted?.rowMap)}</li>)}</ul>
        {preview.problemCount > 20 && <p className="fine-print">…and {preview.problemCount - 20} more.</p>}
        <p className="fine-print">Row numbers count the lines of your file, skipping blank lines.</p>
        {!mapping && file.records.length > 0 && <Button variant="secondary" onClick={adjust}>Adjust columns and formats</Button>}
      </div>}
    </div>}
    <div className="consent-box"><span className="eyebrow">YOUR CHOICE</span><label><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} /><span>I agree to local analysis of these transactions so Anix can show my monthly picture.</span></label><p>Data is stored on this computer. You can change privacy settings at any time.</p></div>
    <div className="modal-actions"><Button disabled={busy || checking || !preview?.valid || !agreed || brokenQuote > 0} onClick={() => onCommit(file.name, upload)}>{busy ? 'Adding…' : 'Add statement'}</Button><Button variant="quiet" onClick={onClose}>Cancel</Button></div>
  </div></div>;
}

function SimilarPrompt({ prompt, busy, onApply, onDismiss }) {
  const [selected, setSelected] = useState(() => new Set(prompt.matches.filter(item => item.label_source !== 'USER').map(item => item.id)));
  const [remember, setRemember] = useState(false);
  const count = prompt.matches.length;
  const canRemember = prompt.savedRule !== prompt.category;
  const toggle = id => setSelected(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const ruleText = prompt.savedRule ? `use ${prompt.category} instead of ${prompt.savedRule} for future imports that look like this` : `use ${prompt.category} for future imports that look like this`;
  if (!count) {
    return <div className="similar-prompt" role="region" aria-labelledby="similar-title">
      <h3 id="similar-title">Remember {prompt.category} for “{prompt.description}”?</h3>
      <p>Anix can {ruleText}. Transactions you already added stay as they are.</p>
      <div className="actions"><Button variant="secondary" disabled={busy} onClick={() => onApply([], true)}>Remember for future imports</Button><Button variant="quiet" onClick={onDismiss}>Not now</Button></div>
    </div>;
  }
  return <div className="similar-prompt" role="region" aria-labelledby="similar-title">
    <h3 id="similar-title">Change similar transactions to {prompt.category}?</h3>
    <p>{plural(count, 'other transaction')} look{count === 1 ? 's' : ''} like “{prompt.description}”, in this month or others. Descriptions match when they are the same once numbers and punctuation are ignored.</p>
    <ul className="similar-list">{prompt.matches.map(item => <li key={item.id}><label>
      <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
      <span><strong>{item.description}</strong><small>{fullDate(item.posted)} · {money(item.amount)} · {item.category}{item.label_source === 'USER' ? ' (you chose this)' : ''}</small></span>
    </label></li>)}</ul>
    {canRemember ? <label className="remember"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /><span>Also {ruleText}</span></label> : <p className="fine-print">Future imports that look like this already get {prompt.category}.</p>}
    <div className="actions"><Button disabled={busy || (!selected.size && !remember)} onClick={() => onApply([...selected], remember)}>{selected.size ? `Change ${plural(selected.size, 'transaction')}` : 'Remember for future imports'}</Button><Button variant="quiet" onClick={onDismiss}>Not now</Button></div>
  </div>;
}

export default function App() {
  const [tab, setTab] = useState('home');
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [importSeed, setImportSeed] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [goalName, setGoalName] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalSaved, setGoalSaved] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [aiStatus, setAiStatus] = useState(null);
  const [aiMock, setAiMock] = useState(false);
  // Chat keeps one conversation per month. pendingChat is {period} while an answer is on its way.
  const [conversations, setConversations] = useState({});
  const [pendingChat, setPendingChat] = useState(null);
  const [similarPrompt, setSimilarPrompt] = useState(null);
  const [rules, setRules] = useState([]);
  const [theme, setTheme] = useState(() => (THEMES[localStorage.getItem('anix-theme')] ? localStorage.getItem('anix-theme') : 'auto'));
  const [dragging, setDragging] = useState(false);
  const [reminders, setReminders] = useState([]);
  const [imports, setImports] = useState([]);
  const [selectedPeriod, setSelectedPeriod] = useState(() => localStorage.getItem('anix-period') || '');
  const [periodAnalysis, setPeriodAnalysis] = useState(null);
  const [analysisError, setAnalysisError] = useState('');
  const messagesView = useRef(null);
  const noticeTimer = useRef(null);
  // Increases whenever consent turns off, so answers requested before then are dropped.
  const privacyGeneration = useRef(0);
  const dropFile = useRef(null);
  const show = message => { clearTimeout(noticeTimer.current); setNotice(message); noticeTimer.current = setTimeout(() => setNotice(''), 5000); };
  const fail = error => show(error.message || 'Something went wrong. Please try again.');
  const messages = conversations[selectedPeriod] || NO_MESSAGES;
  const chatPending = pendingChat?.period === selectedPeriod;
  useEffect(() => { request('/api/state').then(setData).catch(fail); return () => clearTimeout(noticeTimer.current); }, []);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'auto' ? (media.matches ? 'dark' : 'light') : theme; };
    apply();
    if (theme === 'auto') localStorage.removeItem('anix-theme'); else localStorage.setItem('anix-theme', theme);
    if (theme !== 'auto') return undefined;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    // A CSV dropped anywhere on the page opens the import dialog with that file.
    let depth = 0;
    const hasFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');
    const enter = event => { if (hasFiles(event)) { depth += 1; setDragging(true); } };
    const leave = event => { if (hasFiles(event)) { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); } };
    const over = event => { if (hasFiles(event)) event.preventDefault(); };
    const drop = event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      if (event.dataTransfer.files.length) dropFile.current(event.dataTransfer.files[0], event.dataTransfer.files.length);
    };
    const events = [['dragenter', enter], ['dragleave', leave], ['dragover', over], ['drop', drop]];
    events.forEach(([name, handler]) => window.addEventListener(name, handler));
    return () => events.forEach(([name, handler]) => window.removeEventListener(name, handler));
  }, []);
  useEffect(() => { if (data?.goal) { setGoalName(data.goal.name); setGoalTarget(String(data.goal.target)); setGoalSaved(String(data.goal.saved)); } }, [data?.goal?.name, data?.goal?.target, data?.goal?.saved]);
  useEffect(() => { if (data?.periods?.length && (!selectedPeriod || !data.periods.includes(selectedPeriod))) setSelectedPeriod(data.periods.at(-1)); }, [data?.periods, selectedPeriod]);
  useEffect(() => {
    // Turning analysis off hides imported records, so forget every conversation built on them.
    if (data?.consent) return;
    privacyGeneration.current += 1;
    setConversations({});
    setPendingChat(null);
    setSimilarPrompt(null);
  }, [data?.consent]);
  useEffect(() => { if (data?.periods) setConversations(all => (Object.keys(all).every(period => data.periods.includes(period)) ? all : Object.fromEntries(Object.entries(all).filter(([period]) => data.periods.includes(period))))); }, [data?.periods]);
  useEffect(() => { setSimilarPrompt(prompt => (prompt && prompt.analysisRevision !== data?.analysisRevision ? null : prompt)); }, [data?.analysisRevision]);
  useEffect(() => { if (!data?.consent) { setRules([]); return; } request('/api/category-rules').then(result => setRules(result.rules || [])).catch(() => setRules([])); }, [data?.consent]);
  useEffect(() => {
    if (!data?.consent || !selectedPeriod) { setPeriodAnalysis(null); setAnalysisError(''); setReminders([]); return; }
    let active = true;
    setAnalysisError('');
    localStorage.setItem('anix-period', selectedPeriod);
    request(`/api/analysis?period=${selectedPeriod}`).then(result => { if (active) setPeriodAnalysis(result); }).catch(error => { if (active) setAnalysisError(error.message || 'Could not load this month.'); });
    request(`/api/reminders?period=${selectedPeriod}`).then(result => { if (active) setReminders(result.reminders || []); }).catch(() => { if (active) setReminders([]); });
    return () => { active = false; };
  }, [selectedPeriod, data?.analysisRevision, data?.consent]);
  useEffect(() => { if (!data?.consent) { setImports([]); return; } request('/api/imports').then(result => setImports(result.imports || [])).catch(() => setImports([])); }, [data?.analysisRevision, data?.consent]);
  useEffect(() => { if (tab === 'insights' && messagesView.current) messagesView.current.scrollTop = messagesView.current.scrollHeight; }, [tab, messages, chatPending]);
  useEffect(() => { if (tab !== 'insights') return; let active = true; request('/api/agent-reviews/setup').then(result => { if (active) { setAiStatus(result.status); setAiMock(!!result.mock); } }).catch(() => { if (active) { setAiStatus('OFFLINE'); setAiMock(false); } }); return () => { active = false; }; }, [tab]);
  const analysis = periodAnalysis?.period === selectedPeriod && periodAnalysis?.analysisRevision === data?.analysisRevision ? periodAnalysis : data?.analysis?.period === selectedPeriod ? data.analysis : null;
  const filtered = useMemo(() => analysis?.transactions?.filter(t => (!filter || t.category === filter) && (!search || `${t.description} ${t.category}`.toLowerCase().includes(search.toLowerCase()))) || [], [analysis, filter, search]);
  async function mutate(work, message) { try { setBusy(true); const result = await work(); setData(result); setPeriodAnalysis(null); if (message) show(message); return result; } catch (e) { fail(e); return null; } finally { setBusy(false); } }
  function openImport() { setImportSeed(null); setImportResult(null); setImportOpen(true); }
  function openImportWith(seed) { setImportSeed(seed); setImportResult(null); setImportOpen(true); }
  async function chooseSample() { try { openImportWith({ name: 'sample-statement.csv', text: await sampleCsv() }); } catch (e) { fail(e); } }
  async function chooseFile(file) {
    if (!/\.(csv|txt)$/i.test(file.name) && !/csv|text\/plain/i.test(file.type)) { show('Anix reads CSV files. Download your statement from your bank as CSV, then add it here.'); return; }
    try { openImportWith({ name: file.name, text: await file.text() }); } catch (e) { fail(e); }
  }
  dropFile.current = (file, count) => {
    if (busy) return;
    chooseFile(file);
    if (count > 1) show(`Anix adds one statement at a time, so only ${file.name} was opened.`);
  };
  async function commitImport(name, text) {
    try { setBusy(true); if (!data.consent) setData(await request('/api/consent', 'POST', { consent: true })); const result = await request('/api/imports', 'POST', { filename: name, csv: text }); setData(result); setPeriodAnalysis(null); setImportResult(result.importResult || { acceptedCount: result.last_import?.row_count }); if (result.importResult?.periods?.length) setSelectedPeriod(result.importResult.periods.at(-1)); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function askQuestion(value) {
    const question = value.trim(); const period = selectedPeriod;
    if (!question || pendingChat || aiStatus !== 'READY' || !period) return;
    // Answers remember the data they were based on, so a later change marks them outdated.
    const basis = { question, analysisRevision: data.analysisRevision, goalRevision: data.goalRevision };
    const generation = privacyGeneration.current;
    const add = message => setConversations(all => ({ ...all, [period]: [...(all[period] || []), message] }));
    add({ role: 'user', text: question }); setChatInput(''); setPendingChat({ period });
    try { const answer = await request('/api/chat', 'POST', { question, period, expectedAnalysisRevision: basis.analysisRevision }); if (generation === privacyGeneration.current) add({ role: 'assistant', ...basis, text: answer.reply, evidence: answer.evidence || [], supported: answer.supported, proseFallback: answer.proseFallback, mock: answer.mock }); }
    catch (e) { if (generation === privacyGeneration.current) add({ role: 'assistant', ...basis, text: e.message, error: true }); } finally { if (generation === privacyGeneration.current) setPendingChat(null); }
  }
  function sendChat(event) { event.preventDefault(); askQuestion(chatInput); }
  function clearConversation() { setConversations(all => { const next = { ...all }; delete next[selectedPeriod]; return next; }); }
  async function changeCategory(transaction, category, message) {
    const result = await mutate(() => request(`/api/transactions/${transaction.id}`, 'PATCH', { category, expectedAnalysisRevision: data.analysisRevision }), message);
    if (!result) return;
    try {
      const similar = await request(`/api/transactions/${transaction.id}/similar`);
      const matches = similar.matches.filter(item => item.category !== category);
      const offer = similar.merchantKey && similar.analysisRevision === result.analysisRevision && (matches.length > 0 || similar.savedRule !== category);
      setSimilarPrompt(offer ? { ...similar, matches, category, description: transaction.description } : null);
    } catch { setSimilarPrompt(null); }
  }
  async function applySimilar(ids, remember) {
    const prompt = similarPrompt;
    try {
      setBusy(true);
      if (remember) setRules((await request('/api/category-rules', 'PUT', { description: prompt.description, category: prompt.category })).rules);
      if (ids.length) { setData(await request('/api/transactions', 'PATCH', { ids, category: prompt.category, expectedAnalysisRevision: data.analysisRevision })); setPeriodAnalysis(null); }
      setSimilarPrompt(null);
      show(ids.length ? `Changed ${plural(ids.length, 'transaction')} to ${prompt.category}.${remember ? ' Future imports will use it too.' : ''}` : `Future imports that look like this will use ${prompt.category}.`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function deleteImport(item) {
    if (!window.confirm(`Delete ${item.filename}? Its ${plural(item.rowCount, 'transaction')} will be removed from every month, along with any category changes you made to them. This cannot be undone.`)) return;
    const result = await mutate(() => request(`/api/imports/${item.id}`, 'DELETE'));
    if (!result) return;
    show(`Deleted ${result.deletedImport.filename}. ${plural(result.deletedImport.removedCount, 'transaction')} removed.`);
    if (!result.periods.length) { setSelectedPeriod(''); localStorage.removeItem('anix-period'); }
  }
  async function deleteRule(rule) {
    try { setBusy(true); setRules((await request(`/api/category-rules/${rule.id}`, 'DELETE')).rules); show('Rule removed. Transactions you already added keep their categories.'); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  if (!data) return <div className="loading">Loading Anix…{notice && <p className="error">{notice}</p>}</div>;
  const hasData = !!data.consent && !!analysis?.period;
  // Sources can only be opened at the current analysis revision, and goal answers also go stale when the goal changes.
  const isOutdated = message => message.role === 'assistant' && !message.error && (message.analysisRevision !== data.analysisRevision || (message.goalRevision !== data.goalRevision && message.evidence?.some(item => item.id === 'goal')));
  const [themeIcon, themeLabel, nextTheme] = THEMES[theme];
  const analysisLoading = !!data.consent && !!selectedPeriod && !!data.periods?.length && !analysis;
  const retryAnalysis = () => { setAnalysisError(''); request(`/api/analysis?period=${selectedPeriod}`).then(setPeriodAnalysis).catch(e => setAnalysisError(e.message || 'Could not load this month.')); };
  const goal = data.goal;
  const progress = Math.min(100, Math.round(Number(goal.saved) / Number(goal.target) * 100) || 0);
  const topCategory = analysis?.categories?.[0];
  const needsCategoryReview = analysis?.transactions?.filter(t => t.needs_review) || [];
  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><span className="brand-mark">a</span><div><strong>Anix</strong><small>Make sense of your money</small></div></div><nav aria-label="Main navigation">{NAV.map(([key, label]) => <button key={key} className={`nav-link ${tab === key ? 'active' : ''}`} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>{label}</button>)}</nav><div className="sidebar-foot"><span className="eyebrow">YOUR DATA</span><p>Stored on this computer</p><button className="text-button" onClick={() => setPrivacyOpen(true)}>Privacy settings ↗</button></div></aside>
    <div className="app-main"><header className="topbar"><div className="mobile-brand"><span className="brand-mark">a</span><strong>Anix</strong></div><span className="topbar-label">A clearer view, one month at a time</span><div className="topbar-actions"><button className="text-button theme-toggle" onClick={() => setTheme(nextTheme)} aria-label={`Color theme: ${themeLabel}. Switch to ${THEMES[nextTheme][1]}.`} title={`Color theme: ${themeLabel}${theme === 'auto' ? ', following your system' : ''}`}><span aria-hidden="true">{themeIcon}</span><span className="theme-label">{themeLabel}</span></button><button className="text-button" onClick={() => setPrivacyOpen(true)}>Privacy</button><Button variant="secondary" onClick={openImport}>Add statement</Button></div></header><nav className="mobile-nav" aria-label="Main navigation">{NAV.map(([key, label]) => <button key={key} className={tab === key ? 'active' : ''} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>{label}</button>)}</nav>
    <main className="content">
      {data.periods?.length > 0 && <div className="period-row"><label htmlFor="month-select">Viewing</label><select id="month-select" value={selectedPeriod} onChange={e => { setPeriodAnalysis(null); setSelectedPeriod(e.target.value); }}>{data.periods.map(p => <option key={p} value={p}>{month(p)}</option>)}</select><span>Based on imported transactions</span></div>}
      {tab === 'home' && <><PageTitle eyebrow="YOUR MONTH" title={hasData ? `${month(selectedPeriod)}, made clearer` : 'Understand your money, one month at a time'} description={hasData ? 'A simple look at the transactions you added.' : 'Add a statement to see where money came in, where it went, and what to check next.'} />{analysisLoading ? <Card><p role="status">{analysisError || "Loading your monthly picture…"}</p>{analysisError && <Button onClick={retryAnalysis}>Try again</Button>}</Card> : !hasData ? <Card className="welcome"><div className="welcome-art" aria-hidden="true"><span>↗</span><span>●</span><span>▥</span></div><div><span className="eyebrow">START HERE</span><h2>See your month in three steps</h2><ol><li>Add a CSV statement or try sample data.</li><li>Review your monthly picture.</li><li>Check anything that looks unfamiliar.</li></ol><div className="actions"><Button onClick={openImport}>Add a statement</Button><Button variant="secondary" onClick={chooseSample}>Explore sample data</Button></div><p className="fine-print">This is a local classroom demo. Sample data is best for trying it out.</p></div></Card> : <><Coverage coverage={analysis.coverage} goActivity={() => setTab('activity')} /><div className="summary-grid"><Card className="summary-main"><span className="eyebrow">MONEY IN AND OUT</span><div className="summary-pair"><div><span>Money in</span><strong>{money(analysis.income)}</strong></div><div><span>Money out</span><strong>{money(analysis.spending)}</strong></div></div><div className="net-line"><div><span>Recorded difference</span><strong className={Number(analysis.net) < 0 ? 'negative' : ''}>{money(analysis.net)}</strong></div><p>Money in minus spending, plus recorded refunds. This is not your account balance or verified savings.</p></div></Card><Card className="next-card"><span className="eyebrow">CURIOUS ABOUT YOUR MONTH?</span><h2>Understand what stands out</h2><p>See simple observations about your records and ask a question when you want more detail.</p><Button variant="secondary" onClick={() => setTab('insights')}>Explore insights ↗</Button></Card></div><div className="home-grid"><Card><div className="section-top"><div><span className="eyebrow">SPENDING</span><h2>Where it went</h2></div><button className="text-button" onClick={() => setTab('activity')}>See activity ↗</button></div>{analysis.categories.length ? analysis.categories.slice(0, 5).map(c => <div className="category-row" key={c.name}><div><span>{c.name}</span><strong>{money(c.amount)}</strong></div><div className="bar"><span style={{ width: `${Number(c.amount) / Number(topCategory.amount) * 100}%` }} /></div></div>) : <p className="muted">No spending categories in this month.</p>}</Card><Card><span className="eyebrow">YOUR GOAL</span><h2>{goal.name}</h2><p className="goal-large">{money(goal.saved)} <span>of {money(goal.target)}</span></p><div className="bar goal-bar"><span style={{ width: `${progress}%` }} /></div><p className="muted">You enter this saved amount yourself. It is separate from the monthly difference above.</p><button className="text-button" onClick={() => setTab('goals')}>View your goal ↗</button></Card></div><Card className="details-card"><details><summary>More about this month's figures</summary><div className="details-grid"><div><strong>{analysis.count}</strong><span>Transactions</span></div><div><strong>{money(analysis.transfers)}</strong><span>Transfers excluded from totals</span></div><div><strong>{money(analysis.refunds)}</strong><span>Recorded refunds</span></div></div>{analysis.comparison?.status !== 'unavailable' && <p>Compared with {month(analysis.comparison.period)}, recorded spending changed by {money(analysis.comparison.change)}. Check both months' coverage before drawing conclusions.</p>}{analysis.comparison?.status === 'unavailable' && <p>A previous calendar month was not imported, so a month-to-month comparison is unavailable.</p>}</details></Card></>}</>}
      {tab === 'activity' && <><PageTitle eyebrow="YOUR RECORDS" title="Activity" description="Find a transaction, check its category, and see what makes up your monthly totals." />{analysisLoading ? <Card><p role="status">{analysisError || "Loading activity…"}</p>{analysisError && <Button onClick={retryAnalysis}>Try again</Button>}</Card> : hasData ? <><Card><div className="activity-tools"><label>Search transactions<input value={search} onChange={e => setSearch(e.target.value)} placeholder="Try a store or category" /></label><label>Category<select value={filter} onChange={e => setFilter(e.target.value)}><option value="">All categories</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label></div>{similarPrompt && <SimilarPrompt key={`${similarPrompt.transactionId}-${similarPrompt.category}-${similarPrompt.analysisRevision}`} prompt={similarPrompt} busy={busy} onApply={applySimilar} onDismiss={() => setSimilarPrompt(null)} />}<div className="section-top"><h2>{filtered.length} transaction{filtered.length === 1 ? '' : 's'}</h2></div>{filtered.length ? filtered.map(t => <div className={`transaction ${t.needs_review ? 'needs-review' : ''}`} key={t.id}><div className="tx-symbol" aria-hidden="true">{t.category[0]}</div><div className="tx-info"><strong>{t.description}</strong><span>{date(t.posted)} · {t.category}{t.needs_review ? ' · Check category' : ''}</span><details><summary>Transaction details</summary><p>Imported in statement #{t.importId} · Source {t.sourceId}{t.original_category !== t.category ? ` · Originally ${t.original_category}` : ''}</p></details></div><div className="tx-right"><strong className={Number(t.amount) > 0 ? 'positive' : ''}>{Number(t.amount) > 0 ? '+' : ''}{money(t.amount)}</strong><label className="sr-only" htmlFor={`category-${t.id}`}>Category for {t.description}</label><select id={`category-${t.id}`} value={t.category} disabled={busy} onChange={e => changeCategory(t, e.target.value, 'Category updated. Monthly totals refreshed.')}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>{t.suggested_category && <button className="text-button" disabled={busy} onClick={() => changeCategory(t, t.suggested_category, 'Suggested category saved.')}>Use suggestion: {t.suggested_category}</button>}</div></div>) : <p className="muted">No transactions match. Try another search or category.</p>}</Card><details className="import-history"><summary>Imported statements · {imports.length}</summary>{imports.map(i => <div className="history-row" key={i.id}><div><strong>{i.filename}</strong><p>{i.rowCount} transactions · {i.observedStart} to {i.observedEnd} · Added {fullDate(i.importedAt)}{i.ignoredColumns.length ? ` · Ignored columns: ${i.ignoredColumns.join(', ')}` : ''}</p></div><button className="text-button danger-text" disabled={busy} onClick={() => deleteImport(i)} aria-label={`Delete ${i.filename}`}>Delete</button></div>)}</details><details className="import-history"><summary>Saved category rules · {rules.length}</summary><p className="fine-print">Rules give new imports a category. They match descriptions that are the same once numbers and punctuation are ignored, and never override a category column in the file.</p>{rules.length ? rules.map(rule => <div className="history-row" key={rule.id}><div><strong>“{rule.merchantKey}” → {rule.category}</strong><p>Saved {fullDate(rule.savedAt)}</p></div><button className="text-button danger-text" disabled={busy} onClick={() => deleteRule(rule)} aria-label={`Remove the rule for ${rule.merchantKey}`}>Remove</button></div>) : <p className="muted">No rules yet. After you change a category, Anix offers to remember it.</p>}</details></> : <Card className="empty-card"><h2>No activity yet</h2><p>Add a statement or explore the sample to see transactions here.</p><div className="actions"><Button onClick={openImport}>Add a statement</Button><Button variant="secondary" onClick={chooseSample}>Use sample data</Button></div></Card>}</>}
      {tab === 'goals' && <><PageTitle eyebrow="SMALL STEPS" title="Your goal" description="Track an amount you have set aside toward something that matters to you." /><div className="goal-grid"><Card className="goal-card"><span className="eyebrow">CURRENT GOAL</span><h2>{goal.name}</h2><p className="goal-large">{money(goal.saved)} <span>of {money(goal.target)}</span></p><div className="bar goal-bar"><span style={{ width: `${progress}%` }} /></div><p>{progress}% of your target recorded</p><p className="fine-print">This saved amount is entered by you. Anix does not calculate it from your statements.</p></Card><Card><h2>Update your goal</h2><p>Enter what you want to save and how much you have already set aside.</p><form className="goal-form" onSubmit={e => { e.preventDefault(); mutate(() => request('/api/goal', 'PUT', { name: goalName, target: Number(goalTarget), saved: Number(goalSaved) }), 'Goal saved.'); }}><label>What are you saving for?<input value={goalName} onChange={e => setGoalName(e.target.value)} maxLength={60} required /></label><label>Target amount<input type="number" min="0.01" max="1000000" step="0.01" value={goalTarget} onChange={e => setGoalTarget(e.target.value)} required /></label><label>Amount already saved<input type="number" min="0" max="1000000" step="0.01" value={goalSaved} onChange={e => setGoalSaved(e.target.value)} required /></label><Button type="submit" disabled={busy}>Save goal</Button></form></Card></div></>}
      {tab === 'insights' && <>
        <PageTitle eyebrow="ASK ANIX" title="Explore your money with Anix" description={hasData ? `Ask about ${month(selectedPeriod)} using the transactions you added.` : 'Add a statement to ask questions about your records.'} />
        {analysisLoading ? <Card><p role="status">{analysisError || 'Loading your records…'}</p>{analysisError && <Button onClick={retryAnalysis}>Try again</Button>}</Card> : hasData ? <>
          <Card className="chat-hero">
            <div className="chat-hero-head"><div><span className="eyebrow">YOUR LOCAL MONEY ASSISTANT</span><h2>Ask Anix</h2><p>Get a clear answer about your recorded spending, with the sources behind it.</p></div><span className={`ai-status ${aiStatus === 'READY' ? 'ready' : ''}`} role="status">{aiStatus === 'READY' ? aiMock ? '● Demo assistant ready' : '● Local AI ready' : aiStatus === 'MODEL_MISSING' ? '● Model not installed' : aiStatus === 'OFFLINE' ? '● Local AI offline' : '● Checking AI…'}</span></div>
            {messages.length === 0 && <div className="chat-empty"><span className="chat-orb" aria-hidden="true">✦</span><h3>What would you like to know?</h3><p>Choose a question or write your own below.</p><div className="starter-questions">{STARTER_QUESTIONS.map(question => <button key={question} type="button" disabled={aiStatus !== 'READY' || !!pendingChat} onClick={() => askQuestion(question)}>{question} <span aria-hidden="true">↗</span></button>)}</div></div>}
            {messages.length > 0 && <div className="chat-tools"><span>Your questions about {month(selectedPeriod)}</span><button type="button" className="text-button" disabled={chatPending} onClick={clearConversation}>Clear conversation</button></div>}
            {messages.length > 0 && <div className="messages chat-messages" ref={messagesView} role="log" aria-label="Conversation with Anix" aria-live="polite">{messages.map((message, index) => { const outdated = isOutdated(message); return <div className={`chat-turn ${message.role}${outdated ? ' outdated' : ''}`} key={index}><div className="chat-turn-label">{message.role === 'user' ? 'You' : 'Anix'}</div><div className={`chat-bubble ${message.error ? 'chat-error' : ''}`}>{message.role === 'assistant' && !message.error && <span className={`answer-state ${outdated ? 'outdated' : message.supported ? 'supported' : ''}`}>{outdated ? 'Based on older data' : message.mock ? 'Demo response' : message.supported ? '✓ Linked to your records' : 'No verified answer'}</span>}<p>{message.text}</p>{message.role === 'assistant' && !message.error && <>{message.evidence?.length > 0 ? <div className="answer-sources"><strong>Sources used · {message.evidence.length}</strong>{message.evidence.map(item => <div className="answer-source" key={item.id}><p>{item.text}</p>{!outdated && <Evidence item={item} period={selectedPeriod} revision={data.analysisRevision} />}</div>)}</div> : <p className="answer-note">Anix cannot verify this from your imported records.</p>}{message.proseFallback && <p className="answer-note">The model's wording did not pass the figure check, so Anix used a safer summary.</p>}{outdated && <p className="answer-note">Your records changed after this answer, so its figures may be out of date and its sources can no longer be opened. <button type="button" className="text-button" disabled={!!pendingChat || aiStatus !== 'READY'} onClick={() => askQuestion(message.question)}>Ask again</button></p>}</>}</div></div>; })}{chatPending && <div className="chat-turn assistant" role="status"><div className="chat-turn-label">Anix</div><div className="chat-bubble"><p>Checking your records…</p></div></div>}</div>}
            {aiStatus !== 'READY' && <div className="ai-unavailable" role="status"><strong>{aiStatus === 'MODEL_MISSING' ? 'The local model is not installed.' : aiStatus === 'OFFLINE' ? 'The local model is not running.' : 'Checking the local model.'}</strong><p>{aiStatus === 'MODEL_MISSING' || aiStatus === 'OFFLINE' ? 'You can still explore the record based insights below. To use chat, start Ollama and run the local setup script.' : 'Questions will be available in a moment.'}</p></div>}
            <form className="chat-form chat-composer" onSubmit={sendChat}><label className="sr-only" htmlFor="chat-question">Ask Anix a question</label><input id="chat-question" placeholder="Ask about your spending…" disabled={aiStatus !== 'READY'} value={chatInput} onChange={e => setChatInput(e.target.value)} maxLength={500} /><Button type="submit" disabled={!!pendingChat || !chatInput.trim() || aiStatus !== 'READY'}>{pendingChat ? 'Checking…' : 'Ask Anix'}</Button></form>{pendingChat && !chatPending && <p className="chat-footnote" role="status">Anix is still answering your question about {month(pendingChat.period)}. You can ask here once it finishes.</p>}<p className="chat-footnote">{aiMock ? 'Mock mode uses deterministic demo responses, not a language model. ' : 'Answers use your imported records and a local model. '}Statements may be incomplete. Open the sources before acting.</p>
          </Card>
          <div className="section-heading"><span className="eyebrow">MORE TO EXPLORE</span><h2>Other ways Anix can help</h2><p>Start these only when they are useful to you.</p></div>
          <div className="ai-options"><details className="ai-option"><summary><span className="option-icon" aria-hidden="true">▤</span><span><strong>Get a guided review</strong><small>A short explanation of your month, spending, or goal.</small></span><span className="option-arrow" aria-hidden="true">⌄</span></summary><div className="ai-option-body"><Review data={data} period={selectedPeriod} /></div></details><div className="ai-option"><div className="ai-option-static"><span className="option-icon" aria-hidden="true">✦</span><div><strong>Check transaction categories</strong><small>{needsCategoryReview.length ? `${needsCategoryReview.length} transaction${needsCategoryReview.length === 1 ? '' : 's'} may need a category check.` : 'Your transactions have no categories awaiting review.'}</small></div></div>{needsCategoryReview.length > 0 && <div className="ai-option-actions"><Button variant="secondary" onClick={() => { setFilter('Other'); setTab('activity'); }}>Review in Activity</Button>{needsCategoryReview.some(t => !t.suggested_category) && <Button variant="quiet" disabled={busy || aiStatus !== 'READY'} onClick={async () => { try { setBusy(true); const result = await request('/api/labels/suggest', 'POST', {}); setData(result.state); setPeriodAnalysis(await request(`/api/analysis?period=${selectedPeriod}`)); show(result.suggested ? `${result.suggested} category suggestions are ready to review in Activity.` : 'No new suggestions found.'); } catch (e) { fail(e); } finally { setBusy(false); } }}>{aiMock ? 'Try demo suggestions' : 'Suggest with AI'}</Button>}</div>}</div></div>
          <div className="section-heading"><span className="eyebrow">FROM YOUR RECORDS</span><h2>Quick insights</h2><p>These observations come from your imported transactions.</p></div>
          <div className="insight-list">{analysis.insights?.map(item => <article className="insight-item" key={item.title}><h3>{item.title}</h3><p>{item.body}</p><details><summary>How we know</summary>{item.evidenceIds?.map(id => <Evidence key={id} item={{ id }} period={selectedPeriod} revision={data.analysisRevision} />)}{item.assumptions?.map(note => <p className="fine-print" key={note}>{note}</p>)}</details></article>)}</div>
          {reminders.length > 0 && <details className="pattern-details"><summary>Possible repeated charges · {reminders.length}</summary><p>Similar charges appeared in more than one month. This does not confirm a subscription or future due date.</p>{reminders.map(item => <div className="reminder-text" key={item.id}><p>{item.text}</p>{item.evidence && <Evidence item={item.evidence} period={selectedPeriod} revision={data.analysisRevision} />}</div>)}<button className="text-button" onClick={() => setTab('activity')}>Check Activity ↗</button></details>}
          <details className="how-it-works"><summary>How Anix finds and checks answers</summary><div className="work-steps"><div><span>1 · RAG</span><h3>Finds relevant context</h3><p>Anix gathers figures, transactions, and guidance for the selected month. Transaction matching can use local embeddings, with keyword matching as a fallback.</p></div><div><span>2 · LOCAL LLM</span><h3>Writes an answer here</h3><p>A model running on this computer uses that context to draft an answer. Imported descriptions are treated as untrusted data.</p></div><div><span>3 · CHECKS & EVALS</span><h3>Checks the result</h3><p>The app checks cited source IDs and monetary figures before showing an answer. Separate synthetic evaluations test retrieval, citations, and when Anix should decline to answer.</p></div></div><p className="fine-print">These checks do not prove every answer is correct. Educational guidance is a classroom draft pending human review.</p></details>
        </> : <Card className="empty-card"><h2>Start with a statement</h2><p>Add transactions to ask Anix questions about your month.</p><div className="actions"><Button onClick={openImport}>Add a statement</Button><Button variant="secondary" onClick={chooseSample}>Explore sample data</Button></div></Card>}
      </>}
    </main></div>{privacyOpen && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setPrivacyOpen(false); }}><div className="modal privacy-modal" role="dialog" aria-modal="true" aria-labelledby="privacy-title"><button className="modal-close" aria-label="Close privacy settings" onClick={() => setPrivacyOpen(false)}>×</button><span className="eyebrow">YOUR DATA</span><h2 id="privacy-title">Privacy settings</h2><p>Imported transactions are stored on this computer. The original CSV file is not kept. This classroom demo has one local profile and no account sign-in or encryption at rest.</p><div className="privacy-actions"><div><strong>{data.consent ? 'Analysis is on' : 'Analysis is off'}</strong><p>Turn off analysis to hide your imported records and stop new insights until you turn it on again.</p><Button variant="secondary" disabled={busy} onClick={() => mutate(() => request('/api/consent', 'POST', { consent: !data.consent }), data.consent ? 'Analysis turned off.' : 'Analysis turned on.')}>{data.consent ? 'Turn off analysis' : 'Turn on analysis'}</Button></div><div><strong>Delete local demo data</strong><p>Remove imported transactions, saved category rules, goal, feedback, and guided reviews from this installation.</p><Button variant="danger" disabled={busy} onClick={async () => { if (window.confirm('Delete all local demo data? This cannot be undone.')) { const result = await mutate(() => request('/api/data', 'DELETE'), 'Local demo data deleted.'); if (result) { setTab('home'); setSelectedPeriod(''); setPrivacyOpen(false); localStorage.removeItem('anix-period'); } } }}>Delete demo data</Button></div></div></div></div>}{notice && <div className="toast" role="status">{notice}</div>}{importOpen && <ImportDialog seed={importSeed} consentOn={!!data.consent} busy={busy} result={importResult} onFile={chooseFile} onSample={chooseSample} onCommit={commitImport} onClose={() => setImportOpen(false)} onDone={() => { setImportOpen(false); setTab('home'); }} />}{dragging && <div className="drop-overlay" aria-hidden="true"><div><strong>Drop the CSV file to add it</strong><span>Anix checks it before anything is saved.</span></div></div>}</div>;
}

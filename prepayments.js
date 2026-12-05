// ============================================================
// 供應商預付款(貨還沒到先付的錢)
//  · 會計 →「預付款」子分頁:登記 / 修改 / 刪除預付款(可連結一份進貨預估紀錄),看已抵扣與餘額
//  · 進貨單的付款記錄視窗:可用同一個供應商的預付款抵扣(會同時新增一筆付款,方式 Prepayment)
//  · 會計報表:資產負債表項目「Prepayments」= 截至某日還沒抵扣的預付款
// 預付款不算進貨、不算費用、不影響應付帳款;抵扣進貨單之後才變成那張進貨單的付款。GST 依進貨單日期計算,預付款本身不計 GST。
// 資料表:sql/supplier_prepayments.sql。只有 admin / accountant 讀得到;倉管員看不到任何預付款資訊。
// ============================================================
Object.assign(I18N.zh, {
  ppAutoConfirm: '這張進貨單載入的預估紀錄已預付 {amount}(共 {n} 筆預付款)。要現在自動抵扣這張進貨單的應付金額嗎?(會記一筆付款,方式 Prepayment)', ppAutoFailed: '進貨單已建立,但預付款自動抵扣失敗:{err}。請到會計 → Purchase List → 付款記錄手動抵扣。',
  subtabAccPrepay: '預付款', ppTitle: '供應商預付款', ppAdd: '＋ 登記預付款', ppEmpty: '還沒有預付款紀錄。',
  ppSumBalance: '未抵扣餘額', ppSumPaid: '預付總額', ppSumApplied: '已抵扣',
  ppSumPaidFy: '預付', ppSumAppliedFy: '抵扣', ppFltFrom: '從', ppFltTo: '到', ppFltAll: '全部', ppFltOpen: '有餘額', ppFltUsed: '已用完', ppFltClear: '清除篩選', ppEmptyFiltered: '沒有符合篩選的預付款。', ppColDate: '付款日期', ppColSupplier: '進貨方', ppColForecast: '預估紀錄', ppColAmount: '金額', ppColApplied: '已抵扣', ppColBalance: '餘額', ppColNote: '方式 / 備註',
  ppFormAdd: '登記預付款', ppFormEdit: '修改預付款', ppFSupplier: '進貨方', ppFForecast: '連結進貨預估紀錄(選填)', ppFNone: '不連結', ppFDate: '付款日期', ppFAmount: '金額', ppFMethod: '付款方式', ppFNote: '備註',
  ppFRefund: '這是供應商退回預付款(取消訂單)', ppFPickSupplier: '請選擇進貨方', ppFBadAmount: '金額必須大於 0', ppFBadDate: '請填付款日期',
  ppRefundTag: '退回', ppAppliedTo: '抵扣', ppViewForecast: '查看預估紀錄', ppForecastGone: '預估紀錄已不存在(名稱:{n})', ppForecastGoneOpt: '{n}(已刪除)',
  ppDeleteConfirm: '確定刪除這筆預付款?', ppErrInUse: '這筆預付款已經抵扣過進貨單,不能刪除或把金額改得比已抵扣的少。請先到進貨單的付款記錄刪除抵扣的那一筆。',
  ppErrExceeds: '退回金額超過這個進貨方目前的預付款餘額。', ppNeedSql: '請先在 Supabase 執行 sql/supplier_prepayments.sql 才能使用預付款。', ppSaveFailed: '儲存失敗,請再試一次。',
  ppApplyTitle: '用預付款抵扣', ppApplyPick: '選擇預付款', ppApplyAmount: '抵扣金額', ppApplyBtn: '抵扣', ppApplyBad: '抵扣金額必須大於 0,不能超過預付款餘額,也不能超過這張進貨單的未付金額。',
  ppApplyLinked: '(連結這張進貨單的預估紀錄)', ppApplyAvail: '可用餘額', ppApplyRemain: '餘額', ppApplyHint: '⚠ 此進貨方還有預付款餘額 {total}(共 {n} 筆),記得抵扣',
  ppBtnRegister: '預付款', ppPaidTag: '已預付 {a}', ppForecastPaid: '預付款',
  arpStBalPrepay: 'Prepayments 供應商預付款(尚未抵扣)'
});
Object.assign(I18N.en, {
  ppAutoConfirm: 'The forecast loaded into this purchase has {amount} prepaid ({n} prepayment(s)). Apply it to this purchase now? (A payment with method Prepayment will be recorded.)', ppAutoFailed: 'The purchase was created, but applying the prepayment failed: {err}. Apply it manually in Accounting → Purchase List → Payments.',
  subtabAccPrepay: 'Prepayments', ppTitle: 'Supplier prepayments', ppAdd: '＋ Add prepayment', ppEmpty: 'No prepayments yet.',
  ppSumBalance: 'Unapplied balance', ppSumPaid: 'Total prepaid', ppSumApplied: 'Applied',
  ppSumPaidFy: 'prepaid', ppSumAppliedFy: 'applied', ppFltFrom: 'From', ppFltTo: 'To', ppFltAll: 'All', ppFltOpen: 'With balance', ppFltUsed: 'Fully applied', ppFltClear: 'Clear filters', ppEmptyFiltered: 'No prepayments match the filters.', ppColDate: 'Paid on', ppColSupplier: 'Supplier', ppColForecast: 'Forecast record', ppColAmount: 'Amount', ppColApplied: 'Applied', ppColBalance: 'Balance', ppColNote: 'Method / note',
  ppFormAdd: 'Add prepayment', ppFormEdit: 'Edit prepayment', ppFSupplier: 'Supplier', ppFForecast: 'Linked purchase forecast record (optional)', ppFNone: 'None', ppFDate: 'Paid on', ppFAmount: 'Amount', ppFMethod: 'Method', ppFNote: 'Note',
  ppFRefund: 'Supplier refunded a prepayment (order cancelled)', ppFPickSupplier: 'Please choose a supplier', ppFBadAmount: 'Amount must be above 0', ppFBadDate: 'Please enter the payment date',
  ppRefundTag: 'Refund', ppAppliedTo: 'Applied to', ppViewForecast: 'View forecast record', ppForecastGone: 'Forecast record no longer exists (name: {n})', ppForecastGoneOpt: '{n} (deleted)',
  ppDeleteConfirm: 'Delete this prepayment?', ppErrInUse: 'This prepayment has already been applied to a purchase, so it cannot be deleted or reduced below the applied amount. Delete the applied payment on the purchase first.',
  ppErrExceeds: 'The refund is more than this supplier\'s current prepayment balance.', ppNeedSql: 'Run sql/supplier_prepayments.sql in Supabase first to use prepayments.', ppSaveFailed: 'Save failed, please try again.',
  ppApplyTitle: 'Apply a prepayment', ppApplyPick: 'Prepayment', ppApplyAmount: 'Amount to apply', ppApplyBtn: 'Apply', ppApplyBad: 'The amount must be above 0, not more than the prepayment balance, and not more than this purchase\'s unpaid amount.',
  ppApplyLinked: '(forecast record linked to this purchase)', ppApplyAvail: 'available', ppApplyRemain: 'balance', ppApplyHint: '⚠ This supplier has {total} of unused prepayment ({n}). Remember to apply it.',
  ppBtnRegister: 'Prepayment', ppPaidTag: 'Prepaid {a}', ppForecastPaid: 'Prepayments',
  arpStBalPrepay: 'Prepayments to suppliers (not yet applied)'
});

let ppRows = [], ppApps = [], ppErr = '', ppLoaded = false;
function ppOn(){ return typeof isInvoiceRole === 'function' && isInvoiceRole() && typeof paOn === 'function' && paOn(); }
function ppEsc(s){ return (typeof paEsc === 'function') ? paEsc(s) : String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function ppR2(n){ return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
function ppM(n){ return ppR2(n).toFixed(2); }

async function ppLoad(){
  ppErr = '';
  if(!ppOn()){ ppRows = []; ppApps = []; return; }
  try{
    const a = await sb.from('supplier_prepayments').select('*').order('pay_date', { ascending: true }).order('created_at', { ascending: true }).limit(20000);
    if(a.error) throw a.error;
    const b = await sb.from('prepayment_applications').select('*').order('apply_date', { ascending: true }).limit(20000);
    if(b.error) throw b.error;
    ppRows = a.data || []; ppApps = b.data || []; ppLoaded = true;
  }catch(e){
    ppRows = []; ppApps = [];
    ppErr = (e && (e.code === '42P01' || /supplier_prepayments|prepayment_applications/.test(e.message || ''))) ? 'sql' : 'error';
    if(ppErr === 'error') console.error('讀取預付款失敗', e);
  }
}
function ppAppliedOf(id){ return ppR2(ppApps.filter(a => a.prepayment_id === id).reduce((s, a) => s + Number(a.amount), 0)); }
function ppBalanceOf(r){ return ppR2(Number(r.amount) - ppAppliedOf(r.id)); }
// 截至某日(含)還沒抵扣的預付款合計(付款日期 ≤ 該日的預付款 / 退回,減去抵扣日期 ≤ 該日的抵扣)
function ppBalanceAsOf(D){
  const paid = ppRows.filter(r => r.pay_date && r.pay_date <= D).reduce((s, r) => s + Number(r.amount), 0);
  const used = ppApps.filter(a => a.apply_date && a.apply_date <= D).reduce((s, a) => s + Number(a.amount), 0);
  return ppR2(paid - used);
}
// 連結的預估紀錄已被刪除?(預估紀錄載入完成之後才判斷,避免還沒載入就全部標成已刪除)
let ppFcLoaded = false;
function ppForecastGone(fid){ return !!fid && ppFcLoaded && !(typeof forecastRecords !== 'undefined' ? forecastRecords : []).some(x => x.id === fid); }
function ppForecastLabel(r){ return r.forecast_name ? (ppForecastGone(r.forecast_id) ? tf('ppForecastGoneOpt', { n: r.forecast_name }) : r.forecast_name) : ''; }
function ppForRecord(forecastId){ return ppRows.filter(r => r.forecast_id === forecastId); }
function ppPaidForRecord(forecastId){ return ppR2(ppForRecord(forecastId).reduce((s, r) => s + Number(r.amount), 0)); }
function ppErrMsg(e){
  const m = (e && e.message) || '';
  if(/prepayment_in_use/.test(m)) return t('ppErrInUse');
  if(/prepayment_exceeds/.test(m)) return t('ppErrExceeds');
  if(e && (e.code === 'PGRST202' || /prepayment_(save|apply|delete)/.test(m) && /function/.test(m))) return t('ppNeedSql');
  return t('ppSaveFailed');
}

// ---- 子分頁 ----
let ppEdit = null;
async function ppOpenPage(){
  const root = document.getElementById('prepaymentRoot'); if(!root) return;
  if(!ppOn()){ root.innerHTML = ''; return; }
  root.innerHTML = `<div class="empty-note">${t('batchLoading')}</div>`;
  try{ if(typeof ensurePurchasesLoaded === 'function') await ensurePurchasesLoaded(); }catch(e){}
  try{ if(typeof loadForecastRecords === 'function'){ await loadForecastRecords(); ppFcLoaded = true; } }catch(e){}
  await ppLoad();
  ppRender();
}
let ppOpenApps = new Set();
function ppToggleApp(id){ if(ppOpenApps.has(id)) ppOpenApps.delete(id); else ppOpenApps.add(id); ppRender(); }
let ppFilter = { from: '', to: '', sup: '', bal: 'open' };
function ppSetFilter(k, v){ ppFilter[k] = v; ppRender(); }
function ppClearFilter(){ ppFilter = { from: '', to: '', sup: '', bal: 'open' }; ppRender(); }
function ppFyInfo(){
  const y = (typeof arpCurrentFyStart === 'function') ? arpCurrentFyStart() : (new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1);
  return { label: (typeof arpFyLabel === 'function') ? arpFyLabel(y) : ('FY' + y), from: y + '-07-01', to: (y + 1) + '-06-30' };
}
function ppFiltered(){
  const F = ppFilter;
  return ppRows.filter(r => {
    if(F.from && (r.pay_date || '') < F.from) return false;
    if(F.to && (r.pay_date || '') > F.to) return false;
    if(F.sup && r.party_name !== F.sup) return false;
    const refund = Number(r.amount) < 0, bal = ppBalanceOf(r);
    if(F.bal === 'open') return !refund && bal > 0.004;
    if(F.bal === 'used') return !refund && bal <= 0.004;
    return true;
  });
}
function ppExportXlsx(){
  const aoa = [['Date', 'Supplier', 'Forecast', 'Amount', 'Applied', 'Balance', 'Method', 'Note', 'Created by']]
    .concat(ppFiltered().slice().sort((a, b) => (b.pay_date || '').localeCompare(a.pay_date || '')).map(r => {
      const refund = Number(r.amount) < 0, used = ppAppliedOf(r.id);
      return [r.pay_date || '', r.party_name || '', ppForecastLabel(r), Number(r.amount), refund ? '' : used, refund ? '' : ppR2(Number(r.amount) - used), r.method || '', r.note || '', r.created_by || ''];
    }));
  accExportXlsx(aoa, 'Prepayments', 'prepayments', [12, 28, 24, 12, 12, 12, 14, 30, 16]);
}
function ppRender(){
  const root = document.getElementById('prepaymentRoot'); if(!root) return;
  if(ppErr === 'sql'){ root.innerHTML = `<div class="msg error">${t('ppNeedSql')}</div>`; return; }
  if(ppErr){ root.innerHTML = `<div class="msg error">${t('ppSaveFailed')}</div>`; return; }
  // 上面三個數字:未抵扣餘額(目前全部),加上「本財年」的預付與抵扣——不會隨年份一路累積
  const fy = ppFyInfo(), inFy = d => !!d && d >= fy.from && d <= fy.to;
  const balNow = ppR2(ppRows.reduce((s, r) => s + Number(r.amount), 0) - ppApps.reduce((s, a) => s + Number(a.amount), 0));
  const paidFy = ppR2(ppRows.filter(r => inFy(r.pay_date)).reduce((s, r) => s + Number(r.amount), 0));
  const usedFy = ppR2(ppApps.filter(a => inFy(a.apply_date)).reduce((s, a) => s + Number(a.amount), 0));
  const box = (label, v) => `<div style="flex:1 1 140px;border:1px solid var(--line);border-radius:8px;padding:6px 10px;"><div style="font-size:11px;color:var(--ink-soft);">${label}</div><b>${v}</b></div>`;
  const purName = id => { const p = (typeof purchases !== 'undefined' ? purchases : []).find(x => x.id === id); return p ? [paDmy(p.date), p.invoiceNo ? '#' + p.invoiceNo : ''].filter(Boolean).join(' ') : ''; };
  const F = ppFilter;
  const list = ppFiltered();
  const sups = Array.from(new Set(ppRows.map(r => r.party_name))).sort((a, b) => a.localeCompare(b));
  const rows = list.slice().sort((a, b) => (b.pay_date || '').localeCompare(a.pay_date || '')).map(r => {
    const used = ppAppliedOf(r.id), bal = ppR2(Number(r.amount) - used), refund = Number(r.amount) < 0;
    const apps = ppApps.filter(a => a.prepayment_id === r.id).map(a => {
      const open = ppOpenApps.has(a.id);
      return `<div style="cursor:pointer;" onclick="ppToggleApp('${ppEsc(a.id)}')">${open ? '▾' : '▸'} ${ppEsc(paDmy(a.apply_date))} · ${ppM(a.amount)}</div>` + (open ? `<div style="color:var(--ink);padding-left:12px;">${t('ppAppliedTo')} ${ppEsc(purName(a.purchase_id) || '?')}</div>` : '');
    }).join('');
    const fr = r.forecast_id ? `<span class="del-link" style="color:var(--ink);" onclick="ppViewForecast('${ppEsc(r.forecast_id)}','${ppEsc(r.forecast_name || '')}')">${ppEsc(ppForecastLabel(r) || '–')}</span>` : '–';
    return `<tr>
      <td style="white-space:nowrap;">${ppEsc(paDmy(r.pay_date))}</td><td>${ppEsc(r.party_name)}${refund ? ` <span style="font-size:11px;color:#6b3fa0;font-weight:700;">${t('ppRefundTag')}</span>` : ''}</td><td>${fr}</td>
      <td class="num">${ppM(r.amount)}</td><td class="num">${refund ? '–' : ppM(used)}${apps ? `<div style="font-size:10.5px;color:var(--ink-soft);text-align:right;">${apps}</div>` : ''}</td><td class="num"><b>${refund ? '–' : ppM(bal)}</b></td>
      <td>${ppEsc(r.method || '')}${r.note ? ' · ' + ppEsc(r.note) : ''}<div style="font-size:10.5px;color:var(--ink-soft);">${ppEsc(r.created_by || '')}</div></td>
      <td style="white-space:nowrap;text-align:right;"><span class="del-link" onclick="ppOpenForm('${ppEsc(r.id)}')" style="margin-right:6px;">${t('btnEdit')}</span><span class="del-link" onclick="ppDelete('${ppEsc(r.id)}')">${t('btnDelete')}</span></td></tr>`;
  }).join('');
  const filterBar = `<div class="filter-row" style="margin-bottom:10px;">
      <div class="field"><label>${t('ppFltFrom')}</label><input type="date" value="${ppEsc(F.from)}" onchange="ppSetFilter('from', this.value)" /></div>
      <div class="field"><label>${t('ppFltTo')}</label><input type="date" value="${ppEsc(F.to)}" onchange="ppSetFilter('to', this.value)" /></div>
      <div class="field"><label>${t('ppColSupplier')}</label><select onchange="ppSetFilter('sup', this.value)"><option value="">${t('ppFltAll')}</option>${sups.map(n => `<option value="${ppEsc(n)}" ${n === F.sup ? 'selected' : ''}>${ppEsc(n)}</option>`).join('')}</select></div>
      <div class="field"><label>${t('ppColBalance')}</label><select onchange="ppSetFilter('bal', this.value)"><option value="open" ${F.bal === 'open' ? 'selected' : ''}>${t('ppFltOpen')}</option><option value="used" ${F.bal === 'used' ? 'selected' : ''}>${t('ppFltUsed')}</option><option value="all" ${F.bal === 'all' ? 'selected' : ''}>${t('ppFltAll')}</option></select></div>
      <button class="btn ghost" onclick="ppClearFilter()" style="align-self:flex-end;">${t('ppFltClear')}</button>
      <button class="btn ghost exp-btn" onclick="ppExportXlsx()" style="align-self:flex-end;">${t('accExportXlsx')}</button></div>`;
  root.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">${box(t('ppSumBalance'), ppM(balNow))}${box(fy.label + ' ' + t('ppSumPaidFy'), ppM(paidFy))}${box(fy.label + ' ' + t('ppSumAppliedFy'), ppM(usedFy))}</div>
    ${filterBar}
    ${ppRows.length === 0 ? `<div class="empty-note">${t('ppEmpty')}</div>` : (list.length === 0 ? `<div class="empty-note">${t('ppEmptyFiltered')}</div>` : `<div style="overflow-x:auto;"><table class="stock-table"><thead><tr><th>${t('ppColDate')}</th><th>${t('ppColSupplier')}</th><th>${t('ppColForecast')}</th><th class="num">${t('ppColAmount')}</th><th class="num">${t('ppColApplied')}</th><th class="num">${t('ppColBalance')}</th><th>${t('ppColNote')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`)}`;
}

// ---- 預估紀錄明細(從預付款列表點進去) ----
function ppViewForecast(id, name){
  const r = (typeof forecastRecords !== 'undefined' ? forecastRecords : []).find(x => x.id === id);
  if(!r){ showInfoModal(tf('ppForecastGone', { n: name || '' })); return; }
  let ov = document.getElementById('ppForecastOverlay');
  if(!ov){ ov = document.createElement('div'); ov.id = 'ppForecastOverlay'; ov.className = 'modal-overlay'; ov.style.display = 'flex'; ov.style.zIndex = '1260'; ov.onclick = e => { if(e.target === ov) ov.remove(); }; document.body.appendChild(ov); }
  ov.innerHTML = `<div class="modal-box" style="max-width:min(560px,96vw);max-height:90vh;overflow:auto;"><div class="section-title" style="margin-top:0;">${ppEsc(r.name)}</div>${forecastRecordDetailHtml(r)}<div class="modal-actions"><button class="btn ghost" onclick="document.getElementById('ppForecastOverlay').remove()">${t('btnClose')}</button></div></div>`;
}

// ---- 登記 / 修改 ----
// 可連結的預估紀錄:還沒轉成進貨單的;選了進貨方的話,只列「同一個進貨方」或「沒指定進貨方」的預估單
// (已經連結的那一張一律保留在清單裡,避免編輯舊資料時選項憑空消失)。
function ppForecastChoices(supName, keepId){
  return (typeof forecastRecords !== 'undefined' ? forecastRecords : [])
    .filter(r => r.id === keepId || (!r.converted && (!supName || !r.supplierName || r.supplierName === supName)))
    .sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
}
async function ppOpenForm(id, forecastId){
  if(!ppOn()) return;
  if(!ppLoaded) await ppLoad();
  try{ if(typeof loadForecastRecords === 'function' && !(typeof forecastRecords !== 'undefined' && forecastRecords.length)) await loadForecastRecords(); }catch(e){}
  const ed = id ? ppRows.find(x => x.id === id) : null;
  ppEdit = { id: id || '', forecastId: ed ? (ed.forecast_id || '') : (forecastId || '') };
  const sups = (typeof purchaseSuppliers !== 'undefined' ? purchaseSuppliers : []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const recSup = rid => { const r = (typeof forecastRecords !== 'undefined' ? forecastRecords : []).find(x => x.id === rid); return r && r.supplierName ? r.supplierName : ''; };
  const supV = ed ? ed.party_name : (recSup(ppEdit.forecastId) || '');
  const recs = ppForecastChoices(supV, ppEdit.forecastId);
  const refund = ed && Number(ed.amount) < 0;
  const methodV = ed ? (ed.method || 'Bank Transfer') : 'Bank Transfer';
  const methods = (typeof PA_METHODS !== 'undefined' ? PA_METHODS : ['Bank Transfer']).concat(methodV && !(typeof PA_METHODS !== 'undefined' ? PA_METHODS : []).includes(methodV) ? [methodV] : []);
  let ov = document.getElementById('ppFormOverlay');
  if(!ov){ ov = document.createElement('div'); ov.id = 'ppFormOverlay'; ov.className = 'modal-overlay'; ov.style.display = 'flex'; ov.style.zIndex = '1250'; ov.onclick = e => { if(e.target === ov) ppCloseForm(); }; document.body.appendChild(ov); }
  ov.innerHTML = `<div class="modal-box" style="max-width:min(520px,96vw);max-height:92vh;overflow:auto;">
    <div class="section-title" style="margin-top:0;">${ed ? t('ppFormEdit') : t('ppFormAdd')}</div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:8px;">
      <div class="field" style="grid-column:1/3;"><label>${t('ppFSupplier')}</label><select id="ppFSup" onchange="ppOnSupChange(this)" ${(!ed && recSup(ppEdit.forecastId)) ? 'disabled' : ''}><option value="">${t('ppFPickSupplier')}</option><option value="__new__">${t('optAddNewSupplier')}</option>${sups.map(s => `<option value="${ppEsc(s.name)}" data-id="${ppEsc(s.id)}" ${s.name === supV ? 'selected' : ''}>${ppEsc(s.name)}</option>`).join('')}</select></div>
      <div class="field" style="grid-column:1/3;"><label>${t('ppFForecast')}</label><select id="ppFForecast" onchange="ppOnForecastPick(this.value)"><option value="">${t('ppFNone')}</option>${recs.map(r => `<option value="${ppEsc(r.id)}" ${r.id === ppEdit.forecastId ? 'selected' : ''}>${ppEsc(r.name)}</option>`).join('')}${(ppEdit.forecastId && !recs.some(r => r.id === ppEdit.forecastId)) ? `<option value="${ppEsc(ppEdit.forecastId)}" selected>${ppEsc(tf('ppForecastGoneOpt', { n: (ed && ed.forecast_name) || '' }))}</option>` : ''}</select></div>
      <div class="field"><label>${t('ppFDate')}</label><input type="date" id="ppFDate" value="${ppEsc(ed ? ed.pay_date : paToday())}" /></div>
      <div class="field"><label>${t('ppFAmount')}</label><input type="number" id="ppFAmount" step="0.01" min="0" value="${ed ? ppM(Math.abs(ed.amount)) : ''}" placeholder="0.00" /></div>
      <div class="field"><label>${t('ppFMethod')}</label><select id="ppFMethod">${methods.map(m => `<option value="${ppEsc(m)}" ${m === methodV ? 'selected' : ''}>${ppEsc(m)}</option>`).join('')}</select></div>
      <div class="field"><label>${t('ppFNote')}</label><input type="text" id="ppFNote" value="${ppEsc(ed ? (ed.note || '') : '')}" /></div>
      <label style="grid-column:1/3;display:flex;align-items:center;gap:6px;font-weight:400;"><input type="checkbox" id="ppFRefund" ${refund ? 'checked' : ''} /> ${t('ppFRefund')}</label>
    </div>
    <div id="ppFMsg" class="msg"></div>
    <div class="modal-actions"><button class="btn ghost" onclick="ppCloseForm()">${t('btnCancel')}</button><button class="btn" onclick="ppSave()">${t('btnSave')}</button></div>
  </div>`;
}
// 選了預估紀錄:紀錄有指定進貨方就自動帶入並鎖住;沒有就保持可手動選
function ppOnForecastPick(rid){
  const sel = document.getElementById('ppFSup'); if(!sel) return;
  const r = (typeof forecastRecords !== 'undefined' ? forecastRecords : []).find(x => x.id === rid);
  if(r && r.supplierName){ sel.value = r.supplierName; sel.disabled = true; } else { sel.disabled = false; }
}
// 登記進貨時載入了進貨預估、而且那份預估有預付款 → 進貨單存好後問是否自動抵扣(金額 = 預付款餘額與進貨單未付金額較小者)
async function ppAutoApplyForForecast(purchase, fids){
  if(!ppOn() || !fids || !fids.length || purchase.inAccounting === false) return;
  try{ if(!ppLoaded) await ppLoad(); if(typeof paLoadPayments === 'function') await paLoadPayments(); }catch(e){ return; }
  if(ppErr) return;
  const rows = ppRows.filter(r => fids.includes(r.forecast_id) && Number(r.amount) > 0 && ppBalanceOf(r) > 0.004);
  if(!rows.length) return;
  let room = ppR2(paInfo(purchase).balance);
  if(!(room > 0.004)) return;
  const plan = [];
  rows.forEach(r => { const a = ppR2(Math.min(ppBalanceOf(r), room)); if(a > 0){ plan.push({ r, a }); room = ppR2(room - a); } });
  if(!plan.length) return;
  const total = ppR2(plan.reduce((x, p) => x + p.a, 0));
  const ok = await new Promise(res => showConfirmModal(tf('ppAutoConfirm', { amount: ppM(total), n: plan.length }), () => res(true), () => res(false)));
  if(!ok) return;
  try{
    for(const p of plan){
      const { error } = await sb.rpc('prepayment_apply', { p_prepayment_id: p.r.id, p_purchase_id: purchase.id, p_date: purchase.date, p_amount: p.a });
      if(error) throw error;
    }
  }catch(e){ console.error('預付款自動抵扣失敗', e); showInfoModal(tf('ppAutoFailed', { err: ppErrMsg(e) })); }
  try{ await paLoadPayments(); await ppLoad(); }catch(e){}
}
// 選「+ 新增進貨方」:先把下拉還原成原本的選擇,開進貨方新增視窗;存好後把新進貨方加進下拉並選起來
function ppOnSupChange(sel){
  if(sel.value !== '__new__'){
    sel.dataset.prev = sel.value;
    // 進貨方換了:預估紀錄清單只留這個進貨方的;原本選的如果不是這個進貨方的就改回「不連結」
    const fs = document.getElementById('ppFForecast');
    if(fs){
      const cur = fs.value;
      const recs = ppForecastChoices(sel.value, '');
      fs.innerHTML = `<option value="">${t('ppFNone')}</option>` + recs.map(r => `<option value="${ppEsc(r.id)}">${ppEsc(r.name)}</option>`).join('');
      fs.value = recs.some(r => r.id === cur) ? cur : '';
    }
    return;
  }
  sel.value = sel.dataset.prev || '';
  if(typeof openSupplierEditModal !== 'function') return;
  openSupplierEditModal(null, '');
  const ov = document.getElementById('supplierEditModalOverlay'); if(ov) ov.style.zIndex = '1300';   // 要蓋在預付款視窗(1250)上面
  supplierEditOnSaved = sup => {
    const el = document.getElementById('ppFSup'); if(!el) return;
    const o = document.createElement('option');
    o.value = sup.name; o.setAttribute('data-id', sup.id); o.textContent = sup.name;
    const anchor = el.querySelector('option[value="__new__"]');
    el.insertBefore(o, anchor ? anchor.nextSibling : null);
    el.value = sup.name; el.dataset.prev = sup.name;
  };
}
function ppCloseForm(){ const o = document.getElementById('ppFormOverlay'); if(o) o.remove(); ppEdit = null; }
async function ppSave(){
  if(!ppEdit) return;
  const msg = document.getElementById('ppFMsg');
  const fail = k => { msg.className = 'msg error'; msg.textContent = '⚠ ' + t(k); };
  const sel = document.getElementById('ppFSup'); const name = sel.value;
  if(!name){ fail('ppFPickSupplier'); return; }
  const partyId = (sel.options[sel.selectedIndex] || {}).getAttribute ? (sel.options[sel.selectedIndex].getAttribute('data-id') || '') : '';
  const date = document.getElementById('ppFDate').value; if(!date){ fail('ppFBadDate'); return; }
  let amt = ppR2(parseFloat(document.getElementById('ppFAmount').value));
  if(!Number.isFinite(amt) || amt <= 0){ fail('ppFBadAmount'); return; }
  if(document.getElementById('ppFRefund').checked) amt = -amt;
  const fid = document.getElementById('ppFForecast').value;
  const rec = fid ? (forecastRecords || []).find(r => r.id === fid) : null;
  const prev = ppEdit.id ? ppRows.find(x => x.id === ppEdit.id) : null;
  msg.className = 'msg'; msg.textContent = t('savingMsg');
  try{
    const { error } = await sb.rpc('prepayment_save', { p_id: ppEdit.id || null, p_party_id: partyId, p_party_name: name, p_date: date, p_amount: amt,
      p_method: document.getElementById('ppFMethod').value, p_note: document.getElementById('ppFNote').value.trim(),
      p_forecast_id: fid, p_forecast_name: rec ? rec.name : (prev && prev.forecast_id === fid ? (prev.forecast_name || '') : '') });
    if(error) throw error;
    ppCloseForm();
    await ppLoad(); ppRender();
    if(typeof renderForecastRecords === 'function') renderForecastRecords();
  }catch(e){ console.error('儲存預付款失敗', e); msg.className = 'msg error'; msg.textContent = '⚠ ' + ppErrMsg(e); }
}
function ppDelete(id){
  showConfirmModal(t('ppDeleteConfirm'), async () => {
    try{
      const { error } = await sb.rpc('prepayment_delete', { p_id: id });
      if(error) throw error;
      await ppLoad(); ppRender();
      if(typeof renderForecastRecords === 'function') renderForecastRecords();
    }catch(e){ console.error(e); showInfoModal(ppErrMsg(e)); }
  });
}

// ---- 進貨單付款視窗:用預付款抵扣 ----
// 同一個進貨方、還有餘額的預付款;連結這張進貨單的預估紀錄(紀錄匯入進貨時記下的 purchaseId)排前面
function ppCandidates(p){
  const sup = (typeof paSupplierOf === 'function' && paSupplierOf(p)) || null;
  const name = sup ? sup.name : (p.partyName || '');
  const recs = (typeof forecastRecords !== 'undefined' ? forecastRecords : []);
  const linked = r => !!r.forecast_id && recs.some(f => f.id === r.forecast_id && f.purchaseId === p.id);
  return ppRows.filter(r => Number(r.amount) > 0 && r.party_name === name && ppBalanceOf(r) > 0.004)
    .map(r => ({ r, bal: ppBalanceOf(r), linked: linked(r) }))
    .sort((a, b) => (b.linked ? 1 : 0) - (a.linked ? 1 : 0) || (a.r.pay_date || '').localeCompare(b.r.pay_date || ''));
}
function ppApplyHtml(p, tg){
  if(!ppOn() || ppErr || tg.exp || p._sa) return '';
  const c = ppCandidates(p); if(!c.length) return '';
  const first = c[0], def = Math.min(first.bal, Math.max(0, tg.info.balance));
  return `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--line);">
    <div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">${t('ppApplyTitle')}</div>
    <div style="font-size:12.5px;color:#b45309;background:#fef3c7;border-radius:6px;padding:6px 10px;margin-bottom:8px;">${tf('ppApplyHint', { total: ppM(c.reduce((a, x) => a + x.bal, 0)), n: c.length })}</div>
    <div class="form-grid" style="grid-template-columns:2fr 1fr 1fr auto;gap:8px;align-items:end;">
      <div class="field"><label>${t('ppApplyPick')}</label><select id="ppApplySel" onchange="ppApplySelChange()">${c.map(x => `<option value="${ppEsc(x.r.id)}" data-bal="${ppM(x.bal)}">${ppEsc(paDmy(x.r.pay_date))} · ${ppEsc(x.r.forecast_name || x.r.note || 'Prepayment')} · ${t('ppApplyRemain')} ${ppM(x.bal)}${x.linked ? ' ' + t('ppApplyLinked') : ''}</option>`).join('')}</select></div>
      <div class="field"><label>${t('paPayDate')}</label><input type="date" id="ppApplyDate" value="${ppEsc(paToday())}" /></div>
      <div class="field"><label>${t('ppApplyAmount')} <span id="ppApplyAvail" style="font-weight:400;color:var(--ink-soft);">(${t('ppApplyAvail')} ${ppM(first.bal)})</span></label><input type="number" id="ppApplyAmt" step="0.01" value="${def > 0 ? ppM(def) : ''}" /></div>
      <button class="btn" onclick="ppApply()">${t('ppApplyBtn')}</button>
    </div><div id="ppApplyMsg" class="msg"></div></div>`;
}
function ppApplySelChange(){
  const s = document.getElementById('ppApplySel'), a = document.getElementById('ppApplyAmt'); if(!s || !a || typeof paPay === 'undefined' || !paPay) return;
  const p = paPayPurchase(); if(!p) return;
  const bal = Number((s.options[s.selectedIndex] || {}).getAttribute('data-bal')) || 0;
  a.value = ppM(Math.min(bal, Math.max(0, paPayTarget(p).info.balance)));
  const av = document.getElementById('ppApplyAvail'); if(av) av.textContent = '(' + t('ppApplyAvail') + ' ' + ppM(bal) + ')';
}
async function ppApply(){
  if(typeof paPay === 'undefined' || !paPay) return;
  const p = paPayPurchase(); if(!p) return;
  const msg = document.getElementById('ppApplyMsg');
  const id = (document.getElementById('ppApplySel') || {}).value, date = (document.getElementById('ppApplyDate') || {}).value;
  const amt = ppR2(parseFloat((document.getElementById('ppApplyAmt') || {}).value));
  const row = ppRows.find(x => x.id === id), tg = paPayTarget(p);
  if(!row || !date || !Number.isFinite(amt) || amt <= 0 || amt > ppBalanceOf(row) + 0.004 || amt > tg.info.balance + 0.004){ msg.className = 'msg error'; msg.textContent = '⚠ ' + t('ppApplyBad'); return; }
  msg.className = 'msg'; msg.textContent = t('savingMsg');
  try{
    const { error } = await sb.rpc('prepayment_apply', { p_prepayment_id: id, p_purchase_id: tg.key, p_date: date, p_amount: amt });
    if(error) throw error;
    await paLoadPayments(); await ppLoad();
    paRenderPayments();
  }catch(e){ console.error('預付款抵扣失敗', e); msg.className = 'msg error'; msg.textContent = '⚠ ' + ppErrMsg(e); }
}


// ----- 完整資料備份 / 還原(跟進貨付款、其他支出一起,由 invoice.js 的備份流程呼叫)-----
async function ppBackupExport(){
  try{
    const a = await sb.from('supplier_prepayments').select('*').limit(50000);
    if(a.error) return null;   // 還沒執行 SQL
    const b = await sb.from('prepayment_applications').select('*').limit(100000);
    if(b.error) return null;
    return { prepayments: a.data || [], applications: b.data || [] };
  }catch(e){ return null; }
}
async function ppBackupRestore(d){
  if(!d || !Array.isArray(d.prepayments)) return;
  const { error } = await sb.rpc('prepayments_restore_all', { p_prepayments: d.prepayments, p_applications: Array.isArray(d.applications) ? d.applications : [] });
  if(error) throw error;
}
async function ppBackupClear(){
  // 還沒執行 SQL(函式不存在)= 沒有這張表,不用清;其他錯誤要丟出去,讓呼叫的地方顯示警告
  const _r = await sb.rpc('prepayments_clear_all'); if(_r && _r.error && !(typeof invIsMissingFn === 'function' && invIsMissingFn(_r.error))) throw _r.error;
}

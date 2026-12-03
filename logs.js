// ============================================================
// 歷史紀錄——進出貨紀錄(Stock In/Out Log)、Delivery Note 紀錄、
// 後台紀錄(Inventory Log,系統裡每個操作的稽核軌跡),三個子分頁
// 各自的篩選/渲染/清除篩選,以及交易紀錄補充備註的功能。
// ============================================================
// 歷史紀錄/已完成訂單預設只顯示最近 N 個月(N = 系統設置的 historyRangeMonths,預設 3);使用者把「從」改到更早的日期(或清空)才去補載入更早的資料。
// 庫存調整 / 非銷售出庫單的備註是「當時語言」的文字存起來的(例如 中文介面建立的「庫存調整 - 耗損 - 過期」)。
// 顯示時把已知的固定字樣換成目前語言,英文版就不會看到中文(使用者自己打的附註不動)。
function txNoteDisplay(tx){
  let n = (tx && tx.note) || '';
  if(!n || typeof I18N === 'undefined') return n;
  const cur = I18N[lang] ? lang : 'zh';
  const others = Object.keys(I18N).filter(k => k !== cur);
  const swap = (key, onlyAtStart) => {
    const to = (I18N[cur] && I18N[cur][key]) || (I18N.zh && I18N.zh[key]);
    if(!to) return;
    others.forEach(k => {
      const from = I18N[k] && I18N[k][key];
      if(!from || from === to) return;
      if(onlyAtStart){ if(n.startsWith(from)) n = to + n.slice(from.length); }
      else if(n.includes(from)) n = n.replace(from, to);
    });
  };
  swap('adjustmentNotePrefix', true);
  Object.keys(I18N.zh || {}).filter(k => /^adjReason_/.test(k)).forEach(k => swap(k, false));
  swap('nsNotePrefix', false);
  return n;
}

function defaultHistoryFromDate(){ return monthsAgoDateStr(historyRangeMonths); }
function initHistoryDateDefaults(){
  const a = document.getElementById('logDateFrom');
  if(a && !a.value) a.value = defaultHistoryFromDate();
  const b = document.getElementById('completedOrderDateFrom');
  if(b && !b.value) b.value = defaultHistoryFromDate();
}
async function onLogDateFromChange(){
  const v = document.getElementById('logDateFrom').value;
  await ensureTransactionsLoadedFrom(v || '');
  renderLog();
}
async function onCompletedOrderDateFromChange(){
  const v = document.getElementById('completedOrderDateFrom').value;
  await ensureOrdersLoadedFrom(v || '');
  renderOrders();
}
function clearCompletedOrderFilters(){
  document.getElementById('completedOrderPartyFilter').value = '';
  { const q = document.getElementById('completedOrderNoSearch'); if(q) q.value = ''; }
  ['completedOrderStatusFilter'].forEach(id => { const e = document.getElementById(id); if(e) e.value = ''; });
  document.getElementById('completedOrderDateFrom').value = defaultHistoryFromDate();
  document.getElementById('completedOrderDateTo').value = '';
  renderOrders();
}

function clearLogFilters(){
  document.getElementById('logFilter').value = '';
  document.getElementById('logTypeFilter').value = '';
  document.getElementById('logPartyFilter').value = '';
  document.getElementById('logDateFrom').value = defaultHistoryFromDate();
  document.getElementById('logDateTo').value = '';
  document.getElementById('logShowAllCatalog').checked = false;
  renderLog();
}

// 分類篩選改變時,先清掉目前選的商品(不同分類下商品清單會不一樣,舊的選擇不一定還有效),
// 再重新渲染整個進出貨紀錄。
function onLogCategoryFilterChange(){
  document.getElementById('logFilter').value = '';
  renderLog();
}

function renderLog(){
  const container = document.getElementById('logTable');
  const productMap = Object.fromEntries(products.map(p => [p.id, p]));

  // 依分類篩選商品:先把分類下拉選單填好,再依選取的分類縮小「商品」下拉選單的範圍。
  syncCategoryOrder();
  const catSel = document.getElementById('logCategoryFilter');
  const prevCat = catSel.value;
  const usedCats = categoryOrder.filter(c => products.some(p => (p.category || '未分類') === c));
  catSel.innerHTML = `<option value="">${t('catFilterAll')}</option>` +
    usedCats.map(c => `<option value="${c.replace(/"/g,'&quot;')}">${catLabel(c)}</option>`).join('');
  if(usedCats.includes(prevCat)) catSel.value = prevCat;
  const catFilterVal = catSel.value;

  const logFilterSel = document.getElementById('logFilter');
  const prevProduct = logFilterSel.value;
  const showAllCatalog = document.getElementById('logShowAllCatalog').checked;
  let productsForLog = catFilterVal ? products.filter(p => (p.category || '未分類') === catFilterVal) : products;
  if(!showAllCatalog) productsForLog = productsForLog.filter(p => !p.hidden);
  logFilterSel.innerHTML = `<option value="">${t('logFilterAll')}</option>` +
    productsForLog.map(p => `<option value="${p.id}">${p.parentId ? '⧉ ' : ''}${p.name}</option>`).join('');
  if(productsForLog.some(p => p.id === prevProduct)) logFilterSel.value = prevProduct;
  makeSelectSearchable('logFilter');

  const filterId = logFilterSel.value;
  const typeFilter = document.getElementById('logTypeFilter').value;
  const partyFilter = document.getElementById('logPartyFilter').value;
  const dateFrom = document.getElementById('logDateFrom').value;
  const dateTo = document.getElementById('logDateTo').value;

  const partySel = document.getElementById('logPartyFilter');
  const prevParty = partySel.value;
  const outParties = [...new Set(transactions.filter(t => t.type === 'out' && t.party).map(t => t.party))].sort();
  const inParties = [...new Set(transactions.filter(t => t.type === 'in' && t.party).map(t => t.party))].sort();
  const restockParties = [...new Set(transactions.filter(t => t.type === 'restock' && t.party).map(t => t.party))].sort();
  const optHtml = p => `<option value="${p.replace(/"/g,'&quot;')}">${p}</option>`;
  partySel.innerHTML = `<option value="">${t('logPartyAll')}</option>` +
    (outParties.length ? `<optgroup label="${t('typeOut')}">${outParties.map(optHtml).join('')}</optgroup>` : '') +
    (inParties.length ? `<optgroup label="${t('typeIn')}">${inParties.map(optHtml).join('')}</optgroup>` : '') +
    (restockParties.length ? `<optgroup label="${t('typeRestock')}">${restockParties.map(optHtml).join('')}</optgroup>` : '');
  const distinctParties = [...new Set([...outParties, ...inParties, ...restockParties])];
  if(distinctParties.includes(prevParty)) partySel.value = prevParty;

  const showSystem = document.getElementById('showSystemTx') && document.getElementById('showSystemTx').checked;
  let rows = transactions.filter(t => !filterId || t.productId === filterId);
  if(catFilterVal && !filterId){
    // 只選了分類、還沒選特定商品:整個分類底下的紀錄都顯示
    rows = rows.filter(t => {
      const p = productMap[t.productId];
      return p && (p.category || '未分類') === catFilterVal;
    });
  }
  if(!showSystem) rows = rows.filter(t => !t.system || t.orderId);
  if(typeFilter) rows = rows.filter(t => t.type === typeFilter);
  if(partyFilter) rows = rows.filter(t => t.party === partyFilter);
  if(dateFrom) rows = rows.filter(t => t.date >= dateFrom);
  if(dateTo) rows = rows.filter(t => t.date <= dateTo);
  // 同一天的紀錄,依照真正輸入系統的先後順序排(id 裡帶有建立時間戳),而不是單靠 date 這個
  // (可被使用者調整的)業務日期本身去判斷順序,避免像「已完成訂單後來又調整數量」這種同一天內
  // 產生的多筆紀錄,重新整理頁面後排列順序跑掉。
  rows = rows.slice().sort((a,b) => {
    const dateDiff = new Date(b.date) - new Date(a.date);
    if(dateDiff !== 0) return dateDiff;
    return (b.id || '').localeCompare(a.id || '');
  });

  const hiddenCount = transactions.filter(t => t.system && !t.orderId && (!filterId || t.productId === filterId)).length;

  if(rows.length === 0){
    container.innerHTML = `<div class="empty-note">沒有符合篩選條件的紀錄${hiddenCount > 0 && !showSystem ? `(另有 ${hiddenCount} 筆系統匯入紀錄被隱藏)` : ''}</div>`;
    return;
  }

  container.innerHTML = `
    <table class="log tx-log-table">
      <thead><tr>
        <th style="width:92px;">${t('colDate')}</th><th>${t('colProduct')}</th><th>${t('colType')}</th><th>${t('colQty')}</th><th>${t('colParty')}</th><th>${t('colNote')}</th><th></th>
      </tr></thead>
      <tbody>
        ${rows.map(tx => {
          const p = productMap[tx.productId];
          if(appendingNoteTxId === tx.id){
            return `<tr class="editing-row">
              <td class="col-date">${tx.date}</td>
              <td class="col-product">${p ? p.name : '(已刪除商品)'}</td>
              <td class="col-type"><span class="type-pill ${tx.type}">${tx.type === 'in' ? t('typeIn') : (tx.type === 'restock' ? t('typeRestock') : t('typeOut'))}</span></td>
              <td class="col-qty">${tx.qty}${p ? ' ' + p.unit : ''}</td>
              <td class="col-party">${tx.party || '—'}</td>
              <td colspan="2">
                ${tx.invoiceNo ? `<div style="color:var(--ink-soft);font-size:11.5px;">${tf('invoiceNoInline', {no: tx.invoiceNo.replace(/</g,'&lt;')})}</div>` : ''}
                ${tx.note ? `<div style="color:var(--ink-soft);font-size:11.5px;white-space:pre-wrap;margin-bottom:4px;">${txNoteDisplay(tx).replace(/</g,'&lt;')}</div>` : ''}
                <input type="text" id="appendNoteInput" placeholder="${t('appendNotePlaceholder')}" style="width:100%;" />
                <span class="del-link" onclick="saveAppendNoteToTx('${tx.id}')" style="color:var(--safe);margin-right:8px;">${t('btnSave')}</span>
                <span class="del-link" onclick="cancelAppendNoteToTx()">${t('btnCancel')}</span>
              </td>
            </tr>`;
          }
          const createdAt = idCreatedTime(tx.id);
          // 日期是業務日期(送貨日期);下面的時間是「實際登記進系統」的時間。兩者不同天時連日期一起標出來,
          // 避免看起來像是送貨日期當天的 9:34。
          const createdDay = createdAt ? `${createdAt.getFullYear()}-${String(createdAt.getMonth() + 1).padStart(2, '0')}-${String(createdAt.getDate()).padStart(2, '0')}` : '';
          const timeHtml = createdAt ? `<div class="tx-time" title="${t('txEntryTimeTip')}">${createdDay !== tx.date ? t('txEntryPrefix') + ' ' + createdDay.slice(5) + ' ' : ''}${formatHHMM(createdAt)}</div>` : '';
          return `<tr>
            <td class="col-date">${tx.date}${timeHtml}</td>
            <td class="col-product">${p ? p.name : '(已刪除商品)'}</td>
            <td class="col-type"><span class="type-pill ${tx.type}">${tx.type === 'in' ? t('typeIn') : (tx.type === 'restock' ? t('typeRestock') : t('typeOut'))}</span></td>
            <td class="col-qty">${tx.qty}${p ? ' ' + p.unit : ''}</td>
            <td class="col-party">${tx.party || '—'}</td>
            <td class="col-note">${tx.invoiceNo ? `<span style="color:var(--ink-soft);">${tf('invoiceNoInline', {no: tx.invoiceNo.replace(/</g,'&lt;')})}</span>${tx.note ? ' ' : ''}` : ''}${tx.note
              ? `<span class="tx-note-text" onclick="toggleTxNoteDisplay(this)" title="${t('btnViewNoteTitle')}">${txNoteDisplay(tx).replace(/</g,'&lt;')}</span>`
              : (tx.invoiceNo ? '' : '—')}${(typeof batchTxTagPlaceholder === 'function') ? (() => { const ph = batchTxTagPlaceholder(tx); return ph ? '<div>' + ph + '</div>' : ''; })() : ''}</td>
            <td class="col-actions" style="white-space:nowrap;">
              <span class="del-link action-text-edit" onclick="startAppendNoteToTx('${tx.id}')">${t('btnAddNote')}</span>
              <span class="del-link action-icon-edit" onclick="startAppendNoteToTx('${tx.id}')" title="${t('btnAddNote')}">➕</span>
              ${txCanDeleteAdjustment(tx) ? `<span class="del-link" style="color:var(--crit);margin-left:8px;" onclick="deleteAdjustmentTx('${tx.id}')">${t('btnDelete')}</span>` : ''}
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;
  if(typeof batchFillTxTags === 'function') batchFillTxTags(container); // 批次追蹤:補上每筆的批次標籤
}

// action_type(存在 inventory_log 資料表裡的英文代碼)→ 顯示用翻譯 key 的對照表。
const INVENTORY_LOG_ACTION_LABEL_KEY = {
  order_place: 'logActionOrderPlace',
  tx_in: 'logActionTxIn',
  tx_out: 'logActionTxOut',
  tx_restock: 'logActionTxRestock',
  order_edit: 'logActionOrderEdit',
  order_delete: 'logActionOrderDelete',
  order_remark: 'logActionOrderRemark',
  order_verify: 'logActionOrderVerify',
  tx_note_append: 'logActionTxNoteAppend',
  conversion_undo: 'logActionConversionUndo',
  tx_delete: 'logActionTxDelete'
};
function inventoryLogActionLabel(actionType){
  const key = INVENTORY_LOG_ACTION_LABEL_KEY[actionType];
  return key ? t(key) : actionType;
}

function clearInventoryLogFilters(){
  document.getElementById('invLogDateFrom').value = '';
  document.getElementById('invLogDateTo').value = '';
  document.getElementById('invLogSearchFilter').value = '';
  renderInventoryLog();
}

async function refreshInventoryLog(){
  await loadInventoryLog();
  renderInventoryLog();
}

function clearDeliveryLogFilters(){
  document.getElementById('deliveryLogDateFrom').value = '';
  document.getElementById('deliveryLogDateTo').value = '';
  document.getElementById('deliveryLogPartyFilter').value = '';
  renderDeliveryNoteLog();
}

// Delivery Note紀錄:列出所有 Delivery Note(不分狀態),依日期排序(最新在最上面)。
// 已經列印過(status:'completed')的顯示「已完成」,還沒列印的顯示「待處理」——沿用訂單那邊
// 現成的狀態小標籤樣式(order-status-pill),不用另外做一套。支援日期區間跟出貨方篩選。
function renderDeliveryNoteLog(){
  const container = document.getElementById('deliveryNoteLogTable');
  if(!container) return;
  if(!deliveryNotesLoaded){ ensureDeliveryNotesLoaded().then(renderDeliveryNoteLog); return; }

  // 出貨方下拉選單:從目前所有 Delivery Note 實際出現過的出貨方名稱整理出來,選項會隨著
  // 資料變動;重新整理選項的時候保留使用者原本選的值(如果那個值還在新的選項清單裡)。
  const partySelect = document.getElementById('deliveryLogPartyFilter');
  if(partySelect){
    const prevVal = partySelect.value;
    const parties = [...new Set(deliveryNotes.map(n => n.partyName).filter(Boolean))].sort();
    partySelect.innerHTML = `<option value="">${t('logPartyAll')}</option>` +
      parties.map(p => `<option value="${p.replace(/"/g,'&quot;')}">${p.replace(/</g,'&lt;')}</option>`).join('');
    if(parties.includes(prevVal)) partySelect.value = prevVal;
  }

  const dateFrom = document.getElementById('deliveryLogDateFrom') ? document.getElementById('deliveryLogDateFrom').value : '';
  const dateTo = document.getElementById('deliveryLogDateTo') ? document.getElementById('deliveryLogDateTo').value : '';
  const partyFilter = partySelect ? partySelect.value : '';

  let list = deliveryNotes.slice();
  if(dateFrom) list = list.filter(n => n.date >= dateFrom);
  if(dateTo) list = list.filter(n => n.date <= dateTo);
  if(partyFilter) list = list.filter(n => n.partyName === partyFilter);

  if(list.length === 0){
    container.innerHTML = `<div class="empty-note">${t('noRecordsYet')}</div>`;
    return;
  }
  const sorted = list.sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  container.innerHTML = `<table class="stock-table">
      <thead><tr>
        <th>${t('dnNoLabel')}</th>
        <th>${t('lblPartyGeneric')}</th>
        <th>${t('colDnRef')}</th>
        <th>${t('colItemNote')}</th>
        <th>${t('lblProduct')}</th>
        <th></th>
        <th></th>
      </tr></thead>
      <tbody>
        ${sorted.map(n => {
          const isCompleted = n.status === 'completed';
          const itemsSummary = (n.items || []).map(it => `${it.name} ${it.qty} ${it.unit}`).join(', ');
          return `
          <tr>
            <td style="white-space:nowrap;" title="${escapeHtmlForPrint(n.date || '')}">${escapeHtmlForPrint(n.no || n.date || '')}</td>
            <td>${n.partyName ? n.partyName.replace(/</g,'&lt;') : t('partyUnspecified')}</td>
            <td style="white-space:nowrap;">${n.ref && n.ref.no ? `${n.ref.type === 'order' && orders.some(o => o.id === n.ref.id) ? `<span class="batch-link" onclick="invGotoOrder('${n.ref.id}')">${escapeHtmlForPrint(n.ref.no)}</span>` : escapeHtmlForPrint(n.ref.no)}<div style="font-size:11px;color:var(--ink-soft);">${dnRefTypeLabel(n.ref.type)}</div>` : '-'}</td>
            <td>${(n.note || '').replace(/</g,'&lt;')}</td>
            <td style="width:100%;max-width:0;"><div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${itemsSummary.replace(/</g,'&lt;').replace(/"/g,'&quot;')}">${itemsSummary.replace(/</g,'&lt;')}</div></td>
            <td style="white-space:nowrap;"><span class="order-status-pill ${isCompleted ? 'confirmed' : 'pending'}" style="white-space:nowrap;">${isCompleted ? t('statusCompleted') : t('statusPending')}</span></td>
            <td style="white-space:nowrap;text-align:right;"><button class="btn ghost" onclick="dnLogView('${n.id}')">${t('dnLogView')}</button>${isCompleted ? '' : ` <button class="btn ghost" onclick="dnDeletePending('${n.id}')">${t('btnDelete')}</button>`}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>`;
}
function dnLogView(id){
  const n = deliveryNotes.find(x => x.id === id); if(!n) return;
  const esc = escapeHtmlForPrint;
  const old = document.getElementById('dnLogViewOverlay'); if(old) old.remove();
  const rows = (n.items || []).map(it => `<tr><td>${esc(it.sku || '')}</td><td>${esc(it.name)}</td><td class="num">${it.qty}</td><td>${esc(it.unit || '')}</td></tr>`).join('')
    + (n.nonStockItems || []).map(x => `<tr><td></td><td>${esc(x.name)} <span style="color:var(--ink-soft);font-size:11px;">(${t('pcNonStockBadge')})</span></td><td class="num">${x.qty}</td><td>${esc(x.unit || '')}</td></tr>`).join('');
  const ov = document.createElement('div');
  ov.id = 'dnLogViewOverlay'; ov.className = 'modal-overlay'; ov.style.display = 'flex'; ov.style.zIndex = '1200';
  ov.innerHTML = `<div class="modal-box" style="max-width:min(640px,96vw);max-height:92vh;overflow:auto;">
    <div class="section-title" style="margin-top:0;">${t('dnLogViewTitle')}${n.no ? ' · ' + esc(n.no) : ''}</div>
    <div style="font-size:13px;line-height:1.7;margin-bottom:8px;">${esc(n.date || '')} · ${n.partyName ? esc(n.partyName) : t('partyUnspecified')}${n.ref && n.ref.no ? ` · ${esc(n.ref.no)}` : ''}${n.note ? `<br>${esc(n.note)}` : ''}</div>
    <div style="overflow-x:auto;"><table class="stock-table"><thead><tr><th>SKU</th><th>${t('lblProduct')}</th><th class="num">${t('colQty') || 'Qty'}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="modal-actions">${n.status === 'completed' ? '' : `<button class="btn ghost" onclick="document.getElementById('dnLogViewOverlay').remove();dnLogEdit('${n.id}')">${t('dnLogEdit')}</button>`}<button class="btn ${n.status === 'completed' ? 'ghost' : ''}" onclick="dnLogPrint('${n.id}')">${n.status === 'completed' ? t('dnLogPrint') : t('dnConfirmPrint')}</button><button class="btn ghost" onclick="document.getElementById('dnLogViewOverlay').remove()">${t('btnClose') || 'Close'}</button></div>
  </div>`;
  document.body.appendChild(ov);
}
async function dnLogPrint(id){
  const n = deliveryNotes.find(x => x.id === id); if(!n) return;
  if(n.status === 'completed'){ dnOpenPrintWindow(dnPrintHtml(n)); return; }   // 已完成:單純再印一次
  // 待處理:確認並列印 = 檢查數量 → 列印 → 標記已完成
  const err = dnPrintQtyCheck(n, n.id);
  if(err){ showInfoModal(err); return; }
  if(!dnOpenPrintWindow(dnPrintHtml(n))) return;
  const prev = { ...n };
  n.status = 'completed'; n.completedAt = new Date().toISOString();
  try{
    await upsertDeliveryNotes([n]);
    logInventoryAction('delivery_note', `Printed Delivery Note ${n.no || ''} (${n.date}, ${n.note}) - marked as completed`, null);
  }catch(e){
    console.error('標記 Delivery Note 完成失敗', e);
    Object.assign(n, prev);
    showInfoModal(t('errDeliveryNotePrintedButNotRemoved'));
  }
  const ov = document.getElementById('dnLogViewOverlay'); if(ov) ov.remove();
  renderDeliveryNoteLog();
}
async function dnLogEdit(id){
  await ensureDeliveryNotesLoaded();
  const n = deliveryNotes.find(x => x.id === id);
  if(!n || n.status === 'completed') return;
  switchTab('tab-warehouse-ops');
  switchWarehouseOpsSubTab('subtab-tx-register');
  setTxType('delivery');
  const flowSel = document.getElementById('txDeliveryFlowType');
  if(flowSel) flowSel.value = 'load';
  setTxDeliveryFlowType('load');
  const sel = document.getElementById('txDeliveryNoteSelect');
  if(sel) sel.value = id;
  loadDeliveryNoteIntoRegisterFlow(id);
}

function renderInventoryLog(){
  const container = document.getElementById('inventoryLogTable');
  const dateFrom = document.getElementById('invLogDateFrom').value;
  const dateTo = document.getElementById('invLogDateTo').value;
  const searchFilter = (document.getElementById('invLogSearchFilter').value || '').trim().toLowerCase();

  // created_at 存的是 UTC 時間戳,但畫面上顯示的日期(toLocaleDateString)是轉成瀏覽器本地時區
  // 之後的日期——這兩個如果不一致就會出現「篩選 8/22,畫面卻跑出 8/23」的狀況(對本地時區比
  // UTC 早的地區來說,本地時間已經是隔天,但 UTC 日期字串還停在前一天,反過來也會有同樣的錯位)。
  // 篩選比對一定要用轉換過的本地日期,不能直接切 ISO 字串前 10 碼(那是 UTC 日期)。
  function toLocalDateStr(iso){
    const d = new Date(iso);
    if(isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  let rows = inventoryLogs.slice();
  if(dateFrom) rows = rows.filter(r => r.created_at && toLocalDateStr(r.created_at) >= dateFrom);
  if(dateTo) rows = rows.filter(r => r.created_at && toLocalDateStr(r.created_at) <= dateTo);
  if(searchFilter) rows = rows.filter(r =>
    (r.actor || '').toLowerCase().includes(searchFilter) ||
    (r.description || '').toLowerCase().includes(searchFilter) ||
    (r.order_no || '').toLowerCase().includes(searchFilter)
  );
  // 已經照 created_at 由資料庫端 desc 排序載入,這裡再排一次以防篩選/重新整理後順序跑掉。
  rows = rows.slice().sort((a,b) => (b.created_at || '').localeCompare(a.created_at || ''));

  if(rows.length === 0){
    container.innerHTML = `<div class="empty-note">${t('noInventoryLogs')}</div>`;
    return;
  }

  container.innerHTML = `
    <table class="log">
      <thead><tr>
        <th style="width:130px;">${t('colLogTime')}</th>
        <th style="width:100px;">${t('colLogAction')}</th>
        <th style="width:120px;">${t('colLogUser')}</th>
        <th>${t('colLogDesc')}</th>
        <th style="width:100px;">${t('colLogOrderNo')}</th>
      </tr></thead>
      <tbody>
        ${rows.map(r => {
          const d = r.created_at ? new Date(r.created_at) : null;
          const dateStr = d ? d.toLocaleDateString('zh-TW', { year:'numeric', month:'2-digit', day:'2-digit' }) : '—';
          const timeStr = d ? formatHHMM(d) : '';
          return `<tr>
            <td class="col-date">${dateStr}${timeStr ? `<div class="tx-time">${timeStr}</div>` : ''}</td>
            <td><span class="type-pill">${inventoryLogActionLabel(r.action_type)}</span></td>
            <td><span class="td-mobile-label">${t('colLogUser')}</span>${r.actor || t('unknownUser')}</td>
            <td>${r.description || ''}</td>
            <td>${r.order_no ? `<span class="td-mobile-label">${t('colLogOrderNo')}</span>${r.order_no}` : '—'}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;
}

// 已簽收訂單相關的進出貨紀錄:內容鎖住不能改,只能疊加新增附註(不會覆蓋掉原本的備註內容,
// 是接在後面),讓使用者還是有地方可以補充說明,但改不動原始紀錄本身。這是「進出貨紀錄」
// 現在唯一的編輯入口——整個紀錄表已經不能整列編輯或刪除了。
function startAppendNoteToTx(id){
  appendingNoteTxId = id;
  renderLog();
}

function cancelAppendNoteToTx(){
  appendingNoteTxId = null;
  renderLog();
}

async function saveAppendNoteToTx(id){
  const tx = transactions.find(t => t.id === id);
  if(!tx) return;
  const input = document.getElementById('appendNoteInput');
  const addition = input ? input.value.trim() : '';
  if(!addition) return;
  const oldTx = { ...tx };
  const stamp = formatOrderDateTime(new Date().toISOString());
  tx.note = tx.note ? `${tx.note}\n[${stamp}] ${addition}` : `[${stamp}] ${addition}`;
  try{ await updateTransaction(oldTx, tx); }
  catch(e){
    Object.assign(tx, oldTx);
    showInfoModal('新增附註失敗,請重新整理頁面再試一次。');
    return;
  }
  const p = products.find(x => x.id === tx.productId);
  const linkedOrder = tx.orderId ? orders.find(o => o.id === tx.orderId) : null;
  logInventoryAction('tx_note_append', `Appended note to ${p ? p.name : tx.productId} record (${tx.date}): "${addition}"`, linkedOrder ? linkedOrder.orderNo : null);
  appendingNoteTxId = null;
  renderAll();
}


// ===== 日期區間防呆:結束日期不能早於開始日期 =====
// 凡是成對的「從/到」日期欄位(id 以 DateFrom/DateTo 或 FromInput/ToInput 結尾)一律套用:
// 選了開始日期後,結束日期的 min 鎖在開始日期;選了結束日期後,開始日期的 max 鎖在結束日期。
// 用 capture 階段的監聽,比欄位自己的 onchange 先執行,所以如果手動輸入出一個顛倒的區間,
// 會先被修正過再進行篩選。focusin 時也會重新套用一次,涵蓋「清除篩選」等程式直接改欄位值的情況。
function getDateRangePartner(el){
  if(!el || el.type !== 'date' || !el.id) return null;
  let m = el.id.match(/^(.*)(From|To)(Input)?$/);
  if(!m) return null;
  const partnerId = m[1] + (m[2] === 'From' ? 'To' : 'From') + (m[3] || '');
  const partner = document.getElementById(partnerId);
  if(!partner || partner.type !== 'date') return null;
  return { isFrom: m[2] === 'From', partner };
}
function syncDateRangePair(el, clamp){
  const info = getDateRangePartner(el);
  if(!info) return;
  const fromEl = info.isFrom ? el : info.partner;
  const toEl = info.isFrom ? info.partner : el;
  if(clamp && fromEl.value && toEl.value && toEl.value < fromEl.value){
    // 剛改的那一欄為準,另一欄跟著對齊
    if(info.isFrom) toEl.value = fromEl.value; else fromEl.value = toEl.value;
  }
  toEl.min = fromEl.value || '';
  fromEl.max = toEl.value || '';
}
document.addEventListener('change', e => syncDateRangePair(e.target, true), true);
document.addEventListener('focusin', e => syncDateRangePair(e.target, false), true);


// ===== 刪除「庫存調整」紀錄(只有管理員,且商品沒有批次追蹤) =====
// 庫存調整常常是成對的(A 出貨 + B 入庫,同一個時間、同一個備註、同樣數量),刪的時候會一起處理。
// 刪除會把這筆對庫存的影響還原(deleteTransactions)。有批次追蹤的商品不能刪,
// 因為批次剩餘量跟位置數量不會跟著還原。
function txCanDeleteAdjustment(tx){
  if(!currentUser || currentUser.role !== 'admin') return false;
  if(typeof isStockAdjustmentTx !== 'function' || !isStockAdjustmentTx(tx)) return false;
  if(tx.orderId || tx.purchaseId) return false;
  if(typeof batchIsTracked === 'function' && batchIsTracked(tx.productId)) return false;
  return true;
}
function txAdjustmentPartners(tx){
  const mins = String(tx.id || '').slice(0, 11); // id 前段帶建立時間戳,同一次登記的紀錄會落在同一段
  return transactions.filter(o => o.id !== tx.id && o.date === tx.date && o.note === tx.note
    && o.type !== tx.type && o.qty === tx.qty && String(o.id || '').slice(0, 11) === mins && txCanDeleteAdjustment(o));
}
function deleteAdjustmentTx(txId){
  const tx = transactions.find(x => x.id === txId);
  if(!tx || !txCanDeleteAdjustment(tx)) return;
  const partners = txAdjustmentPartners(tx);
  const list = [tx, ...partners];
  const typeLbl = x => x.type === 'in' ? t('typeIn') : (x.type === 'restock' ? t('typeRestock') : t('typeOut'));
  const lines = list.map(x => { const p = products.find(pp => pp.id === x.productId); return `  ${p ? p.name : ''}: ${typeLbl(x)} ${x.qty} ${p ? p.unit : ''}`; }).join('\n');
  showConfirmModal(tf('confirmDeleteAdjustment', { n: list.length, lines }), async () => {
    try{
      await deleteTransactions(list);
    }catch(e){
      showInfoModal('⚠ ' + t('errDeleteAdjustmentFailed'));
      return;
    }
    const ids = new Set(list.map(x => x.id));
    transactions = transactions.filter(x => !ids.has(x.id));
    logInventoryAction('tx_delete', `Deleted stock adjustment record(s): ${list.map(x => { const p = products.find(pp => pp.id === x.productId); return `${p ? p.name : x.productId} ${x.type} ${x.qty}`; }).join('; ')} — ${tx.note || ''}`, null);
    renderAll();
  });
}

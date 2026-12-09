// ============================================================
// 交易對象管理——出貨方(訂貨頁面的客戶對象,shippingParties)跟
// 進貨方(登記進出貨→進貨選的供應商,purchaseSuppliers)兩份名單,
// 概念上都是「管理一份交易對象」的簡單 CRUD 後台,合併放在一起。
// 另外也放了「倉庫後台管理→進貨預估」(Purchase Forecast)——這個
// 純粹試算用的功能,邏輯上跟出貨方的平均用量算法緊密相關,一併
// 放這裡。
//
// 出貨方管理:新增/編輯/刪除、每個出貨方可訂購商品的個別設定
// (隱藏特定商品、批次設定)。
// 進貨方管理:新增/編輯/刪除。
// ============================================================

// ===== 出貨方(供應商)管理 =====

function populatePartySelect(){
  const sel = document.getElementById('orderParty');
  if(sel){
    const prev = sel.value;
    const restrictedIds = (currentUser && Array.isArray(currentUser.assignedPartyIds)) ? currentUser.assignedPartyIds : [];
    if(restrictedIds.length > 0){
      // 這個帳號被限定只能訂特定一或多個廠商:下拉只給那幾個選項。
      const allowedParties = shippingParties.filter(sp => restrictedIds.includes(sp.id));
      sel.innerHTML = allowedParties.length
        ? allowedParties.map(sp => `<option value="${sp.id}">${sp.name.replace(/"/g,'&quot;')}</option>`).join('')
        : `<option value="">${t('optUnspecified')}</option>`;
      if(allowedParties.some(sp => sp.id === prev)){
        sel.value = prev;
      } else if(allowedParties.length > 0){
        sel.value = allowedParties[0].id;
      }
      // 只限定一家廠商時直接鎖住不能改;限定多家時讓使用者在這幾家裡面挑。
      sel.disabled = allowedParties.length === 1;
    } else {
      sel.disabled = false;
      sel.innerHTML = `<option value="">${t('optUnspecified')}</option>` +
        shippingParties.map(sp => `<option value="${sp.id}">${partyOptionLabel(sp).replace(/"/g,'&quot;')}</option>`).join('');
      if(shippingParties.some(sp => sp.id === prev)) sel.value = prev;
    }
    // 「幫既有訂單新增商品」模式中,不管上面跑哪個分支,出貨方一律鎖定成那張訂單本身的出貨方,
    // 不能被使用者、也不能被背景自動同步(silentBackgroundRefresh 也會呼叫到這裡)悄悄解鎖掉。
    if(addingItemsToOrderId){
      const targetOrder = orders.find(o => o.id === addingItemsToOrderId);
      if(targetOrder){
        sel.value = targetOrder.partyId || '';
        sel.disabled = true;
      }
    }
  }
  populateTxPartySelect();
  populateCompletedOrderPartyFilter();
  populatePendingOrderPartyFilter();
}

// ----- 編號(ID):出貨方 C001…、進貨方 S001…;建立後固定不變,名稱可以重複(用編號區分)-----
function nextEntityCode(prefix, list){
  let max = 0;
  const re = new RegExp('^' + prefix + '(\\d+)$');
  (list || []).forEach(x => { const m = re.exec(x.code || ''); if(m) max = Math.max(max, parseInt(m[1], 10)); });
  return prefix + String(max + 1).padStart(3, '0');
}
// 給還沒有編號的出貨方補編號(依名稱排序);有補回傳 true(呼叫端要存檔)
function ensurePartyCodes(){
  const todo = shippingParties.filter(sp => !sp.code).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  todo.forEach(sp => { sp.code = nextEntityCode('C', shippingParties); });
  return todo.length > 0;
}
// 給還沒有編號的進貨方補編號;回傳被補了編號的那幾筆(呼叫端要存檔)
function ensureSupplierCodes(){
  const todo = purchaseSuppliers.filter(s => !s.code).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  todo.forEach(s => { s.code = nextEntityCode('S', purchaseSuppliers); });
  return todo;
}
// 下拉選單的選項文字:名稱重複的才加上編號,不重複的維持原本只有名稱
function entityOptionLabel(entity, list){
  const name = entity.name || '';
  const dup = (list || []).some(x => x.id !== entity.id && (x.name || '').trim().toLowerCase() === name.trim().toLowerCase());
  return dup && entity.code ? `${name} (${entity.code})` : name;
}
function partyOptionLabel(sp){ return entityOptionLabel(sp, shippingParties); }
function supplierOptionLabel(s){ return entityOptionLabel(s, purchaseSuppliers); }

// ----- 出貨方:搜尋 + 獨立編輯視窗 -----
let partySearchQuery = '';
function onPartySearchInput(v){ partySearchQuery = v || ''; renderPartiesTable(); }

// Payment type 選 COD 時,Payment term 不能設定
function onPartyPaymentTypeChange(){
  const cod = document.getElementById('partyPaymentTypeSelect').value === 'cod';
  const term = document.getElementById('partyPaymentTermSelect');
  term.disabled = cod;
}
async function partyRepriceManualOrders(partyId, oldPct, newPct){
  // 舊 Discount 是 100%(價錢被歸零)時無法用差額換算:改用「沒套 Discount 的原價」直接 × (1 − 新%)
  const ratio = oldPct < 100 ? (100 - newPct) / (100 - oldPct) : null;
  const changed = [];
  orders.forEach(o => {
    if(o.partyId !== partyId || o.deleted || !isPreVerificationStatus(o)) return;
    let hit = false;
    (o.items || []).forEach(it => {
      if(it.deleted || it.sellFrozen || !it.sellPriceManual || !Number.isFinite(Number(it.sellPrice))) return;
      if(ratio !== null){ it.sellPrice = Math.round(Number(it.sellPrice) * ratio * 100) / 100; hit = true; }
      else {
        let base = null;
        try{ const c = spPriceCalc(it.productId, it.qty, it.batchPicks, 0); base = c && c.unit !== null && c.unit !== undefined ? Number(c.unit) : null; }catch(e){}
        if(Number.isFinite(base)){ it.sellPrice = Math.round(base * (100 - newPct) / 100 * 100) / 100; hit = true; }
      }
    });
    if(hit) changed.push(o);
  });
  if(changed.length) await upsertOrders(changed);
  return changed.length;
}
// 設定的 Discount(不管有沒有過期)
function partyDiscountRaw(sp){
  const n = sp ? Number(sp.discount) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}
// Discount 到期日(含當天;空白 = 長期);過了到期日就視為沒有 Discount
function partyDiscountExpired(sp){
  return !!(sp && sp.discountUntil && partyDiscountRaw(sp) > 0 && sp.discountUntil < todayISO());
}
// 目前有效的 Discount %(訂單價錢、Invoice 都用這個)
function partyDiscountOf(sp){
  return partyDiscountExpired(sp) ? 0 : partyDiscountRaw(sp);
}
function partyDiscountDmy(iso){ try{ return (typeof invIsoToDmy === 'function') ? invIsoToDmy(iso) : iso; }catch(e){ return iso; } }
// 標籤文字:Discount 20% / Discount 20% until 30/11/2026 / (過期)Discount 20% expired 30/11/2026
function partyDiscountBadgeHtml(sp){
  if(!sp || !(typeof canViewPrice === 'function' && canViewPrice())) return '';
  const d = partyDiscountRaw(sp); if(!(d > 0)) return '';
  const expired = partyDiscountExpired(sp);
  const label = expired ? tf('partyDiscExpired', { d, date: partyDiscountDmy(sp.discountUntil) })
    : (sp.discountUntil ? tf('partyDiscUntil', { d, date: partyDiscountDmy(sp.discountUntil) }) : `Discount ${d}%`);
  const style = expired ? 'background:#eee;color:#777;' : 'background:#fff1d6;color:#9a5b00;';
  return ` <span title="${t('orderDiscountTip')}" style="margin-left:6px;padding:1px 7px;border-radius:10px;${style}font-size:11.5px;font-weight:600;white-space:nowrap;">${label}</span>`;
}

// Discount 已過期時,出貨方列表的名稱旁多「延長 / 清除」:延長 = 開編輯視窗並定位到到期日;清除 = 移除這筆已過期的 Discount。
function partyDiscountExpiredActionsHtml(sp){
  if(!partyDiscountExpired(sp) || !(typeof canViewPrice === 'function' && canViewPrice())) return '';
  return ` <span class="del-link" style="margin-left:6px;font-size:11.5px;" onclick="partyExtendDiscount('${sp.id}')">${t('partyDiscExtend')}</span>`
    + `<span class="del-link" style="margin-left:6px;font-size:11.5px;" onclick="partyClearDiscount('${sp.id}')">${t('partyDiscClear')}</span>`;
}
// 記一筆 Discount 設定變更:{ pct, until, at(設定時間), by(誰設定) };pct 0 = 清除。
function partyDiscountLog(sp, oldPct, oldUntil, newPct, newUntil){
  if(!Array.isArray(sp.discountHistory)) sp.discountHistory = [];
  if(sp.discountHistory.length === 0 && oldPct > 0) sp.discountHistory.push({ pct: oldPct, until: oldUntil || '', at: '', by: '' });
  let by = ''; try{ by = (typeof currentUser !== 'undefined' && currentUser) ? userDisplayName(currentUser) : ''; }catch(e){}
  sp.discountHistory.push({ pct: newPct, until: newUntil || '', at: new Date().toISOString(), by });
}
// 看這個出貨方的 Discount 歷史(新的在上面)
function partyShowDiscountHistory(){
  const sp = editingPartyId && editingPartyId !== '__new__' ? shippingParties.find(x => x.id === editingPartyId) : null;
  const list = sp && Array.isArray(sp.discountHistory) ? sp.discountHistory.slice().reverse() : [];
  if(!list.length){ showInfoModal(t('partyDiscHistoryNone')); return; }
  const lines = list.map(h => {
    const when = h.at ? formatOrderDateTime(h.at) : t('partyDiscHistoryUnknownTime');
    const what = h.pct > 0 ? `${h.pct}%` + (h.until ? ' → ' + partyDiscountDmy(h.until) : ' (' + t('partyDiscHistoryNoExpiry') + ')') : t('partyDiscHistoryCleared');
    return `${when}  ${what}${h.by ? '  · ' + h.by : ''}`;
  });
  showInfoModal(t('partyDiscHistoryTitle') + '\n\n' + lines.join('\n'));
  const el = document.getElementById('confirmModalText'); if(el) el.style.whiteSpace = 'pre-line';
}
function partyExtendDiscount(id){
  openPartyEditModal(id);
  setTimeout(() => { const el = document.getElementById('partyDiscountUntilInput'); if(el){ el.focus(); try{ el.showPicker && el.showPicker(); }catch(e){} } }, 50);
}
async function partyClearDiscount(id){
  const sp = shippingParties.find(x => x.id === id); if(!sp) return;
  if(!confirm(tf('partyDiscClearConfirm', { name: sp.name }))) return;
  partyDiscountLog(sp, partyDiscountRaw(sp), sp.discountUntil || '', 0, '');
  sp.discount = 0; sp.discountUntil = '';   // 已過期的 Discount 本來就不生效,清除不影響任何訂單價錢
  await saveShippingParties();
  renderPartiesTable();
  try{ populatePartySelect(); }catch(e){}
  try{ if(typeof txPartyPickerOnSaved === 'function') txPartyPickerOnSaved(null); }catch(e){}
}

// 出貨方名稱預設跟著公司名稱走;使用者手動輸入過名稱就以手動輸入為準(名稱清空後又會恢復跟著公司名稱)
let partyNameManual = false;
function onPartyNameInput(){ partyNameManual = document.getElementById('partyNameInput').value.trim() !== ''; }
function onPartyCompanyInput(){
  if(partyNameManual) return;
  document.getElementById('partyNameInput').value = document.getElementById('partyCompanyInput').value;
}
function openPartyEditModal(id){
  if(!hasCapability('cap-manage-parties')) return;
  const sp = id ? shippingParties.find(x => x.id === id) : null;
  if(id && !sp) return;
  editingPartyId = id || '__new__';
  document.getElementById('partyEditModalTitle').textContent = sp ? t('modalEditPartyTitle') : t('modalAddPartyTitle');
  document.getElementById('partyCodeText').textContent = sp ? (sp.code || '') : t('codeAutoAssigned');
  document.getElementById('partyNameInput').value = sp ? sp.name : '';
  document.getElementById('partyContactPersonInput').value = sp ? (sp.contactPerson || '') : '';
  // 舊資料的「聯絡方式」是一格自由文字(電話 / Line / Email),第一次開啟編輯時帶進「聯繫電話」,存檔後就改用新欄位
  document.getElementById('partyPhoneInput').value = sp ? (sp.phone !== undefined ? sp.phone : (sp.contact || '')) : '';
  // 舊的「送貨住址」改成 Ship To 地址(沒填過 Ship To 就先帶入舊的住址)
  document.getElementById('partyCompanyInput').value = sp ? (sp.companyName || '') : '';
  document.getElementById('partyEmailInput').value = sp ? (sp.email || '') : '';
  // 已存在的出貨方:名稱跟公司名稱不一樣就視為手動輸入;名稱等於公司名稱或新增時,名稱跟著公司名稱走
  partyNameManual = !!(sp && sp.name && sp.name !== (sp.companyName || ''));
  document.getElementById('partyBillToInput').value = sp ? (sp.billTo || '') : '';
  document.getElementById('partyShipToInput').value = sp ? (sp.shipTo !== undefined ? sp.shipTo : (sp.address || '')) : '';
  document.getElementById('partyAbnInput').value = sp ? (sp.abn || '') : '';
  document.getElementById('partyMyobInput').value = sp ? (myobCards['c:' + sp.id] || '') : '';
  document.getElementById('partyPaymentTypeSelect').value = (sp && sp.paymentType === 'cod') ? 'cod' : 'bank';
  document.getElementById('partyPaymentTermSelect').value = String((sp && Number(sp.paymentTerm) > 0) ? Number(sp.paymentTerm) : 7);
  onPartyPaymentTypeChange();
  document.getElementById('partyNoteInput').value = sp ? (sp.note || '') : '';
  { const days = (sp && Array.isArray(sp.deliveryDays)) ? sp.deliveryDays.map(Number) : []; document.querySelectorAll('#partyDeliveryDays input').forEach(cb => { cb.checked = days.includes(Number(cb.value)); }); }
  const d = partyDiscountRaw(sp);
  document.getElementById('partyDiscountInput').value = d ? String(d) : '';
  document.getElementById('partyDiscountUntilInput').value = (sp && sp.discountUntil) || '';
  { const blk = document.getElementById('partyDiscountBlock'); if(blk) blk.style.display = (typeof canViewPrice === 'function' && canViewPrice()) ? '' : 'none'; }   // 沒有「訂單顯示價錢」權限的人(例如倉庫管理員)看不到 Discount;儲存時保留原值
  document.getElementById('partyEditModalMsg').textContent = '';
  document.getElementById('partyEditModalMsg').className = 'msg';
  document.getElementById('partyDeleteBtn').style.display = sp ? '' : 'none';
  document.getElementById('partyEditModalOverlay').style.display = 'flex';
}
// 從訂單卡片點出貨方名稱:先確認,再開出貨方編輯視窗;儲存/取消後留在原本的訂單畫面(視窗是疊在訂單上面,不會離開訂單頁)
function partyEditFromOrder(partyId){
  if(!hasCapability('cap-manage-parties')) return;
  const sp = shippingParties.find(x => x.id === partyId);
  if(!sp) return;
  showConfirmModal(tf('confirmGoEditParty', { name: sp.name }), () => { openPartyEditModal(partyId); });
}
function closePartyEditModal(){
  editingPartyId = null;
  document.getElementById('partyEditModalOverlay').style.display = 'none';
}
async function savePartyEdit(){
  if(!hasCapability('cap-manage-parties')) return;
  const msg = document.getElementById('partyEditModalMsg');
  const isNew = editingPartyId === '__new__';
  const sp = isNew ? { id: genId(), hiddenProductIds: [] } : shippingParties.find(x => x.id === editingPartyId);
  if(!sp) return;
  const name = document.getElementById('partyNameInput').value.trim();
  if(!name){ msg.className = 'msg error'; msg.textContent = t('errPartyNameEmpty'); return; }
  if(!document.getElementById('partyBillToInput').value.trim()){ msg.className = 'msg error'; msg.textContent = t('errPartyBillToEmpty'); document.getElementById('partyBillToInput').focus(); return; }
  const discRaw = document.getElementById('partyDiscountInput').value.trim();
  let discount = 0;
  if(discRaw !== ''){
    discount = Number(discRaw);
    if(!Number.isFinite(discount) || discount < 0 || discount > 100){ msg.className = 'msg error'; msg.textContent = t('errPartyDiscountInvalid'); return; }
  }
  const oldName = sp.name;
  const oldDiscount = isNew ? 0 : partyDiscountOf(sp);
  sp.name = name;
  sp.contactPerson = document.getElementById('partyContactPersonInput').value.trim();
  sp.phone = document.getElementById('partyPhoneInput').value.trim();
  sp.companyName = document.getElementById('partyCompanyInput').value.trim();
  sp.email = document.getElementById('partyEmailInput').value.trim();
  sp.billTo = document.getElementById('partyBillToInput').value.trim();
  sp.shipTo = document.getElementById('partyShipToInput').value.trim();
  sp.abn = document.getElementById('partyAbnInput').value.trim();
  sp.paymentType = document.getElementById('partyPaymentTypeSelect').value === 'cod' ? 'cod' : 'bank';
  sp.paymentTerm = sp.paymentType === 'cod' ? 0 : (parseInt(document.getElementById('partyPaymentTermSelect').value, 10) || 7);   // COD 沒有 Payment term
  delete sp.address;   // 舊的聯繫地址取消,改用 Bill To / Ship To
  sp.note = document.getElementById('partyNoteInput').value.trim();
  { const days = Array.from(document.querySelectorAll('#partyDeliveryDays input:checked')).map(cb => Number(cb.value)); if(days.length) sp.deliveryDays = days; else delete sp.deliveryDays; }   // 配送日:都沒勾 = 不限制
  delete sp.orderFrequency;   // 出貨頻率欄位已移除(沒有任何功能用到)
  // Discount 歷史:設定值(% 或到期日)有變就記一筆(含清除);第一次有歷史前,先把舊的設定補成一筆(時間不明)
  {
    const newUntil = (discount > 0 && document.getElementById('partyDiscountUntilInput').value) ? document.getElementById('partyDiscountUntilInput').value : '';
    const oldPct = isNew ? 0 : partyDiscountRaw(sp), oldUntil = isNew ? '' : (sp.discountUntil || '');
    if(oldPct !== discount || oldUntil !== newUntil) partyDiscountLog(sp, oldPct, oldUntil, discount, newUntil);
  }
  sp.discount = discount;
  sp.discountUntil = (discount > 0 && document.getElementById('partyDiscountUntilInput').value) ? document.getElementById('partyDiscountUntilInput').value : '';
  const newEffDiscount = partyDiscountOf(sp);
  delete sp.contact;   // 舊的「聯絡方式」欄位已拆成 聯繫人 / 聯繫電話,內容在上面已帶進 phone
  if(isNew){ sp.code = nextEntityCode('C', shippingParties); shippingParties.push(sp); }
  const myobName = document.getElementById('partyMyobInput').value.trim();
  if(!(await myobCardSet('c:' + sp.id, myobName))) showInfoModal(t('rcSaveFail'));
  editingPartyId = null;
  document.getElementById('partyEditModalOverlay').style.display = 'none';
  await saveShippingParties();
  // Discount 改了:這個出貨方「待處理訂單」裡手動輸入的價錢,依新舊 Discount 的差額一起調整
  // (新價 = 舊價 × (1 − 新%) ÷ (1 − 舊%));自動帶入的價錢本來就是用目前 Discount 即時計算,會自動跟著變。
  if(!isNew && newEffDiscount !== oldDiscount){
    try{ await partyRepriceManualOrders(sp.id, oldDiscount, newEffDiscount); }catch(e){ console.error('調整訂單價錢失敗', e); showInfoModal('⚠ Discount 已儲存,但調整待處理訂單的手動價錢失敗,請重新整理後檢查。'); }
  }
  renderPartiesTable();
  populatePartySelect();
  renderOrders(); // 已建立的訂單卡片上顯示的出貨方名稱也一併更新
  try{ if(typeof renderPendingOrders === 'function') renderPendingOrders(); }catch(e){}
  try{ if(typeof renderTxExistingItems === 'function') renderTxExistingItems(); if(typeof renderTxBatchList === 'function') renderTxBatchList(); }catch(e){}   // 折扣改了,登記進出貨頁的售價也立即更新
  try{ if(typeof icOnPartiesChanged === 'function') icOnPartiesChanged(isNew ? sp.id : null); }catch(e){}
  try{ if(typeof txPartyPickerOnSaved === 'function') txPartyPickerOnSaved(isNew ? sp.id : null); }catch(e){}
  const pm = document.getElementById('partyMsg');
  if(pm){ pm.className = 'msg ok'; pm.textContent = isNew ? tf('partyAddedMsg', { name }) : ''; }
}

// ----- 出貨方 → 其他畫面的捷徑 -----
function partyTabAllowed(tabId){
  const allowed = (typeof getCurrentUserTabPermissions === 'function') ? getCurrentUserTabPermissions() : [];
  if(allowed.includes(tabId)) return true;
  showInfoModal(t('errNoTabPermission'));
  return false;
}
// 「新增訂單」:跳到 倉庫作業台 → 登記進出貨 → 出貨 → 新增訂單,出貨方自動選好
function partyGoNewOrder(partyId){
  if(!partyTabAllowed('tab-warehouse-ops')) return;
  switchTab('tab-warehouse-ops');
  switchWarehouseOpsSubTab('subtab-tx-register');
  setTxType('out');
  const ps = document.getElementById('txPartySelect');
  if(ps) ps.value = partyId;
  const ft = document.getElementById('txOutFlowType');
  if(ft) ft.value = 'new-order';
  setTxOutFlowType('new-order');
  if(ps) ps.value = partyId;
  if(typeof txPartyPickerRender === 'function') txPartyPickerRender();
}
// 「新增訂單/收據」:看得到 Invoice 的人先選要新增訂單還是收據(Invoice);其他人直接新增訂單
function partyNewEntry(partyId){
  if(!(typeof canCreateInvoice === 'function' && canCreateInvoice())){ partyGoNewOrder(partyId); return; }
  const old = document.getElementById('partyNewEntryOverlay'); if(old) old.remove();
  const sp = shippingParties.find(x => x.id === partyId);
  const ov = document.createElement('div');
  ov.id = 'partyNewEntryOverlay'; ov.className = 'modal-overlay'; ov.style.display = 'flex'; ov.style.zIndex = '1150';
  ov.onclick = e => { if(e.target === ov) ov.remove(); };
  const esc = x => String(x == null ? '' : x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  ov.innerHTML = `<div class="modal-box" style="max-width:min(420px,92vw);">
    <div class="section-title" style="margin-top:0;">${esc(sp ? sp.name : '')} · ${t('btnPartyNewOrderInv')}</div>
    <div style="display:flex;flex-direction:column;gap:10px;margin-top:6px;">
      <button class="btn" onclick="document.getElementById('partyNewEntryOverlay').remove();partyGoNewOrder('${esc(partyId)}')">${t('partyNewEntryOrder')}</button>
      <button class="btn" onclick="document.getElementById('partyNewEntryOverlay').remove();partyGoNewInvoice('${esc(partyId)}')">${t('partyNewEntryInvoice')}</button>
    </div>
    <div class="modal-actions"><button class="btn ghost" onclick="document.getElementById('partyNewEntryOverlay').remove()">${t('btnCancel')}</button></div>
  </div>`;
  document.body.appendChild(ov);
}
// 收據:跳到 會計 → 開立發票 → New Invoice,出貨方自動帶入
function partyGoNewInvoice(partyId){
  if(!partyTabAllowed('tab-accounting')) return;
  if(typeof icState !== 'undefined'){ icState.mode = 'new'; icState.partyId = partyId; icState.partySearch = ''; }
  switchTab('tab-accounting');
  switchAccountingSubTab('subtab-acc-create-invoice');
}
// 「訂購紀錄」:先選 By Invoice(跳到 歷史紀錄 → 已完成訂單)或 By Item(跳到 歷史紀錄 → 進出貨紀錄),
// 兩邊都自動篩選這個出貨方
function partyGoOrderHistory(partyId){
  if(!partyTabAllowed('tab-log')) return;
  const old = document.getElementById('partyHistoryChoiceOverlay'); if(old) old.remove();
  const sp = shippingParties.find(x => x.id === partyId);
  const ov = document.createElement('div');
  ov.id = 'partyHistoryChoiceOverlay'; ov.className = 'modal-overlay'; ov.style.display = 'flex'; ov.style.zIndex = '1150';
  ov.onclick = e => { if(e.target === ov) ov.remove(); };
  const esc = x => String(x == null ? '' : x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  ov.innerHTML = `<div class="modal-box" style="max-width:min(420px,92vw);">
    <div class="section-title" style="margin-top:0;">${esc(sp ? sp.name : '')} · ${t('btnPartyOrderHistory')}</div>
    <div style="display:flex;flex-direction:column;gap:10px;margin-top:6px;">
      <button class="btn" onclick="document.getElementById('partyHistoryChoiceOverlay').remove();partyGoOrderHistoryInvoice('${esc(partyId)}')">By Order</button>
      <div style="font-size:11.5px;color:var(--ink-soft);margin:-4px 0 4px;">${t('partyHistoryInvoiceHint')}</div>
      <button class="btn" onclick="document.getElementById('partyHistoryChoiceOverlay').remove();partyGoOrderHistoryItem('${esc(partyId)}')">By Item</button>
      <div style="font-size:11.5px;color:var(--ink-soft);margin:-4px 0 0;">${t('partyHistoryItemHint')}</div>
      ${(typeof canCreateInvoice === 'function' && canCreateInvoice()) ? `<button class="btn" onclick="document.getElementById('partyHistoryChoiceOverlay').remove();invOpenPartyRecords('${esc(partyId)}')">Invoice Records</button>
      <div style="font-size:11.5px;color:var(--ink-soft);margin:-4px 0 0;">${t('partyHistoryInvRecHint')}</div>` : ''}
    </div>
    <div class="modal-actions"><button class="btn ghost" onclick="document.getElementById('partyHistoryChoiceOverlay').remove()">${t('btnCancel')}</button></div>
  </div>`;
  document.body.appendChild(ov);
}
// By Invoice:歷史紀錄 → 已完成訂單,篩選這個出貨方
function partyGoOrderHistoryInvoice(partyId){
  if(!partyTabAllowed('tab-log')) return;
  switchTab('tab-log');
  switchLogSubTab('subtab-log-completed');
  orderPartySet('completedOrderPartyFilter', partyId);
  ['completedOrderStatusFilter'].forEach(id => { const e = document.getElementById(id); if(e) e.value = ''; });
  const from = document.getElementById('completedOrderDateFrom'), to = document.getElementById('completedOrderDateTo');
  if(from) from.value = ''; if(to) to.value = '';
  renderOrders();
}
// By Item:歷史紀錄 → 進出貨紀錄,對象篩選這個出貨方(日期範圍清空,載入全部紀錄)
async function partyGoOrderHistoryItem(partyId){
  if(!partyTabAllowed('tab-log')) return;
  const sp = shippingParties.find(x => x.id === partyId);
  if(!sp) return;
  switchTab('tab-log');
  switchLogSubTab('subtab-log-tx');
  const set = (id, v) => { const el = document.getElementById(id); if(el) el.value = v; };
  set('logFilter', ''); set('logCategoryFilter', ''); set('logTypeFilter', ''); set('logDateFrom', ''); set('logDateTo', '');
  try{ await ensureTransactionsLoadedFrom(''); }catch(e){}
  renderLog();                                   // 先重畫一次,對象下拉選單才有這個出貨方的選項
  const sel = document.getElementById('logPartyFilter');
  const name = (sp.name || '').trim();
  const has = sel && Array.from(sel.options).some(o => o.value === name);
  if(!has){ showInfoModal(t('partyNoItemRecords')); return; }
  sel.value = name;
  renderLog();
}

function deleteParty(id){
  if(!hasCapability('cap-manage-parties')) return;
  const sp = shippingParties.find(x => x.id === id);
  if(!sp) return;
  const inUse = orders.some(o => o.partyId === id);
  const warnText = inUse
    ? `「${sp.name}」已經被用在某些訂單裡,刪除後那些訂單仍會保留原本記錄的出貨方名稱文字,但不會再連動。確定要刪除嗎?`
    : `確定要刪除出貨方「${sp.name}」嗎?`;
  showConfirmModal(warnText, async () => {
    closePartyEditModal();
    shippingParties = shippingParties.filter(x => x.id !== id);
    await saveShippingParties();
    renderPartiesTable();
    populatePartySelect();
  });
}

function renderPartiesTable(){
  try{ if(typeof acctReqRefreshBadge === 'function') acctReqRefreshBadge(false); }catch(e){}
  const container = document.getElementById('partiesTable');
  if(!container) return;
  if(shippingParties.length === 0){
    container.innerHTML = `<div class="empty-note">${t('noPartiesYet')}</div>`;
    return;
  }
  const q = partySearchQuery.trim().toLowerCase();
  const list = q ? shippingParties.filter(sp => (sp.name || '').toLowerCase().includes(q) || (sp.code || '').toLowerCase().includes(q)) : shippingParties;
  if(list.length === 0){
    container.innerHTML = `<div class="empty-note">${t('noPartiesMatchSearch')}</div>`;
    return;
  }
  const esc = escapeHtmlForPrint;
  const rows = list.map(sp => {
    return `
      <tr>
        <td class="row-code" style="white-space:nowrap;color:var(--ink-soft);font-family:'IBM Plex Mono',monospace;font-size:12px;">${esc(sp.code || '')}</td>
        <td class="row-name"><span class="del-link" style="font-weight:600;" onclick="openPartyEditModal('${sp.id}')">${esc(sp.name)}</span>${partyDiscountBadgeHtml(sp)}${partyDiscountExpiredActionsHtml(sp)}</td>
        <td><span class="mini-label">${t('fieldPartyPhone')}</span>${esc(sp.phone !== undefined ? sp.phone : (sp.contact || '')) || '—'}</td>
        <td class="row-note"><span class="mini-label">${t('colNote')}</span>${esc(sp.note || '') || '—'}</td>
        <td class="row-action" style="white-space:nowrap;text-align:right;">
          <span class="del-link" onclick="openPartyEditModal('${sp.id}')" style="margin-right:6px;">${t('btnEdit')}</span>
          <span class="del-link" onclick="partyNewEntry('${sp.id}')" style="margin-right:6px;">${(typeof canCreateInvoice === 'function' && canCreateInvoice()) ? t('btnPartyNewOrderInv') : t('btnPartyNewOrder')}</span>
          <span class="del-link" onclick="partyGoOrderHistory('${sp.id}')" style="margin-right:6px;">${t('btnPartyOrderHistory')}</span>
          <span class="del-link" onclick="togglePartyProductPanel('${sp.id}')">${openPartyProductPanelId === sp.id ? t('btnCollapseProductList') : t('btnSetOrderableProducts')}</span>
        </td>
      </tr>
      ${openPartyProductPanelId === sp.id ? `<tr><td colspan="5">${renderPartyProductPanelHtml(sp)}</td></tr>` : ''}
    `;
  }).join('');
  container.innerHTML = `
    <table class="stock-table">
      <thead><tr><th>${t('colCode')}</th><th>${t('fieldPartyName')}</th><th>${t('fieldPartyPhone')}</th><th>${t('colNote')}</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
  if(openPartyProductPanelId){ filterPartyProductRows(openPartyProductPanelId); }
}

// 這個出貨方在「訂貨」分頁預設可以看到所有標記為可訂貨、且沒被全域隱藏的商品;
// 這裡讓你針對這個出貨方再個別隱藏特定商品(例如某些品項只給特定對象訂購)。
function renderPartyProductPanelHtml(party){
  const candidates = products.filter(p => p.orderable && !p.hidden).sort(compareProductsBySortMode);
  if(candidates.length === 0){
    return `<div class="empty-note" style="margin:10px 0;">${t('noOrderableProductsForPanel')}</div>`;
  }
  const hiddenSet = new Set(Array.isArray(party.hiddenProductIds) ? party.hiddenProductIds : []);
  const usedCats = categoryOrder.filter(c => candidates.some(p => (p.category || '未分類') === c));

  const rows = candidates.map(p => {
    const isHiddenForParty = hiddenSet.has(p.id);
    const cat = p.category || '未分類';
    const searchKey = `${p.name} ${p.sku || ''}`.toLowerCase().replace(/"/g,'&quot;');
    return `
      <tr class="party-product-row ${isHiddenForParty ? 'hidden-product-row' : ''}" data-search="${searchKey}" data-category="${cat.replace(/"/g,'&quot;')}">
        <td style="width:30px;"><input type="checkbox" onchange="togglePartyProductBulkSelect('${p.id}', this.checked)" ${partyProductBulkSelected.has(p.id) ? 'checked' : ''} /></td>
        <td class="row-name">${p.sku ? `<span class="sku-badge">${p.sku}</span>` : ''}${p.name}${isHiddenForParty ? `<span class="hidden-badge">${t('hiddenForPartyBadge')}</span>` : ''}</td>
        <td>${catLabel(cat)}</td>
        <td class="row-action" style="white-space:nowrap;"><span class="del-link" onclick="togglePartyProductHidden('${party.id}','${p.id}')">${isHiddenForParty ? t('unhideAction') : t('hideForPartyLink')}</span></td>
      </tr>
    `;
  }).join('');
  return `
    <div style="background:var(--bg);border:1px solid var(--line);padding:12px;margin:6px 0 10px;">
      <div style="font-size:12px;color:var(--ink-soft);margin-bottom:8px;">
        ${tf('partyProductPanelDesc', {name: party.name})}
      </div>
      <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <input type="text" id="partyProductSearch_${party.id}" placeholder="${t('searchProductPlaceholder')}"
          value="${partyProductSearchTerm.replace(/"/g,'&quot;')}"
          oninput="onPartyProductSearchInput('${party.id}', this.value)"
          style="flex:1;min-width:180px;font-family:'IBM Plex Mono',monospace;font-size:12.5px;border:1px solid var(--line);border-radius:2px;padding:6px 8px;background:#fff;" />
        <select id="partyProductCategoryFilter_${party.id}" onchange="onPartyProductCategoryFilterChange('${party.id}', this.value)"
          style="font-size:12.5px;border:1px solid var(--line);border-radius:2px;padding:6px 8px;background:#fff;">
          <option value="">${t('catFilterAll')}</option>
          ${usedCats.map(c => `<option value="${c.replace(/"/g,'&quot;')}" ${partyProductCategoryFilter === c ? 'selected' : ''}>${catLabel(c)}</option>`).join('')}
        </select>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
        <button class="btn ghost" onclick="partyProductBulkSetHidden('${party.id}', true)">${t('btnHideSelected')}</button>
        <button class="btn ghost" onclick="partyProductBulkSetHidden('${party.id}', false)">${t('btnUnhideSelected')}</button>
      </div>
      <table class="stock-table">
        <thead><tr><th></th><th>${t('colProduct')}</th><th>${t('fieldCategory')}</th><th></th></tr></thead>
        <tbody id="partyProductRows_${party.id}">${rows}</tbody>
      </table>
      <div id="partyProductNoMatch_${party.id}" class="empty-note" style="display:none;margin-top:8px;">${t('noMatchingProducts')}</div>
    </div>
  `;
}

function onPartyProductSearchInput(partyId, value){
  partyProductSearchTerm = value;
  filterPartyProductRows(partyId);
}

function onPartyProductCategoryFilterChange(partyId, value){
  partyProductCategoryFilter = value;
  filterPartyProductRows(partyId);
}

// 直接切換列的顯示/隱藏,不重新產生整個面板,這樣搜尋框打字時才不會一直失去焦點。
function filterPartyProductRows(partyId){
  const tbody = document.getElementById(`partyProductRows_${partyId}`);
  if(!tbody) return;
  const term = partyProductSearchTerm.trim().toLowerCase();
  const cat = partyProductCategoryFilter;
  let visibleCount = 0;
  tbody.querySelectorAll('tr.party-product-row').forEach(tr => {
    const matchesSearch = !term || (tr.getAttribute('data-search') || '').includes(term);
    const matchesCat = !cat || tr.getAttribute('data-category') === cat;
    const show = matchesSearch && matchesCat;
    tr.style.display = show ? '' : 'none';
    if(show) visibleCount++;
  });
  const noMatchEl = document.getElementById(`partyProductNoMatch_${partyId}`);
  if(noMatchEl) noMatchEl.style.display = visibleCount === 0 ? 'block' : 'none';
}

function togglePartyProductPanel(partyId){
  openPartyProductPanelId = (openPartyProductPanelId === partyId) ? null : partyId;
  partyProductBulkSelected = new Set();
  partyProductSearchTerm = '';
  partyProductCategoryFilter = '';
  renderPartiesTable();
}

function togglePartyProductBulkSelect(productId, checked){
  if(checked) partyProductBulkSelected.add(productId);
  else partyProductBulkSelected.delete(productId);
}

async function togglePartyProductHidden(partyId, productId){
  const party = shippingParties.find(sp => sp.id === partyId);
  if(!party) return;
  if(!Array.isArray(party.hiddenProductIds)) party.hiddenProductIds = [];
  const idx = party.hiddenProductIds.indexOf(productId);
  if(idx >= 0) party.hiddenProductIds.splice(idx, 1);
  else party.hiddenProductIds.push(productId);
  await saveShippingParties();
  renderPartiesTable();
  renderOrderItemsTable();
}

async function partyProductBulkSetHidden(partyId, hidden){
  const party = shippingParties.find(sp => sp.id === partyId);
  if(!party || partyProductBulkSelected.size === 0) return;
  if(!Array.isArray(party.hiddenProductIds)) party.hiddenProductIds = [];
  const hiddenSet = new Set(party.hiddenProductIds);
  partyProductBulkSelected.forEach(pid => {
    if(hidden) hiddenSet.add(pid); else hiddenSet.delete(pid);
  });
  party.hiddenProductIds = [...hiddenSet];
  await saveShippingParties();
  renderPartiesTable();
  renderOrderItemsTable();
}

// ===== 進貨方管理 =====
function renderSupplierManagementTable(){
  const container = document.getElementById('supplierManagementTable');
  if(!container) return;
  // 還沒有編號的進貨方(例如之前「從進貨單匯入進貨方」建立的)現在補上編號並存檔
  ensureSupplierCodes().forEach(sup => { upsertPurchaseSupplier(sup).catch(e => console.error('補進貨方編號失敗', e)); });
  if(purchaseSuppliers.length === 0){
    container.innerHTML = `<div class="empty-note">${t('noSuppliersYet')}</div>`;
    return;
  }
  const sorted = purchaseSuppliers.slice().sort((a, b) => a.name.localeCompare(b.name));
  container.innerHTML = `<table class="stock-table">
    <thead><tr><th>${t('colCode')}</th><th>${t('fieldSupplierName')}</th><th>${t('fieldSupplierContact')}</th><th>${t('fieldSupplierPhone')}</th><th>${t('fieldSupplierAddress')}</th><th>${t('fieldSupplierTerms')}</th><th>${t('fieldSupplierNote')}</th><th></th></tr></thead>
    <tbody>
      ${sorted.map(s => `
        <tr>
          <td style="white-space:nowrap;color:var(--ink-soft);font-family:'IBM Plex Mono',monospace;font-size:12px;">${escapeHtmlForPrint(s.code || '')}</td>
          <td><span class="del-link" style="font-weight:600;" onclick="openSupplierEditModal('${s.id}')">${escapeHtmlForPrint(s.name)}</span></td>
          <td>${escapeHtmlForPrint(s.contact || '')}</td>
          <td>${escapeHtmlForPrint(s.phone || '')}</td>
          <td>${escapeHtmlForPrint(s.address || '')}</td>
          <td>${(s.paymentTerms === null || s.paymentTerms === undefined) ? '' : escapeHtmlForPrint(tf('supplierTermsDays', { n: s.paymentTerms }))}</td>
          <td>${escapeHtmlForPrint(s.note || '')}</td>
          <td style="white-space:nowrap;text-align:right;">
            <span class="del-link" onclick="openSupplierEditModal('${s.id}')" style="margin-right:6px;">${t('btnEdit')}</span>
            <span class="del-link" onclick="supplierGoPurchaseHistory('${s.id}')">${t('btnSupplierPurchaseHistory')}</span>
          </td>
        </tr>
      `).join('')}
    </tbody>
  </table>`;
}

// 「進貨紀錄」:跳到 歷史紀錄 → 進貨單,自動篩選這個進貨方
function supplierGoPurchaseHistory(supplierId){
  const sup = purchaseSuppliers.find(x => x.id === supplierId);
  if(!sup) return;
  if(!partyTabAllowed('tab-log')) return;
  switchTab('tab-log');
  switchLogSubTab('subtab-log-purchases');
  const from = document.getElementById('purchaseLogDateFrom'), to = document.getElementById('purchaseLogDateTo');
  if(from) from.value = ''; if(to) to.value = '';
  const sel = document.getElementById('purchaseLogPartyFilter');
  if(sel){
    // 用進貨方 id 精準篩選(這個進貨方還沒有任何進貨單時,結果就是空的);搜索欄顯示名稱
    purchaseLogPartyKey = 'id:' + sup.id;
    sel.value = supplierOptionLabel(sup);
  }
  renderPurchaseLog();
}

// 登記進貨時用了「進貨方管理」清單裡還沒有的進貨方 → 問要不要加入;要的話開出跟進貨方管理一樣的編輯視窗(名稱已帶入)
function askAddSupplierToManagement(name){
  if(!name) return;
  if(purchaseSuppliers.some(x => (x.name || '').toLowerCase() === name.toLowerCase())) return;
  showConfirmModal(tf('confirmAddSupplierToMgmt', { name }), () => { openSupplierEditModal(null, name); });
}
// 把「進貨單紀錄裡出現過、但進貨方管理清單裡還沒有」的進貨方一次補進清單(只建名稱,電話/住址之後再編輯)
async function importSuppliersFromPurchases(){
  try{ if(typeof ensurePurchasesLoaded === 'function') await ensurePurchasesLoaded(); }catch(e){}
  const known = new Set(purchaseSuppliers.map(x => (x.name || '').toLowerCase()));
  const names = [...new Set((purchases || []).map(p => (p.partyName || '').trim()).filter(Boolean))]
    .filter(n => !known.has(n.toLowerCase())).sort((a, b) => a.localeCompare(b));
  if(names.length === 0){ showInfoModal(t('importSuppliersNone')); return; }
  const shown = names.slice(0, 15).join('、') + (names.length > 15 ? '…' : '');
  showConfirmModal(tf('importSuppliersConfirm', { n: names.length, names: shown }), async () => {
    let failed = 0;
    for(const n of names){
      const sup = { id: genId(), code: nextEntityCode('S', purchaseSuppliers), name: n, contact: '', phone: '', address: '', note: '' };
      try{ await upsertPurchaseSupplier(sup); purchaseSuppliers.push(sup); }
      catch(e){ failed++; console.error('匯入進貨方失敗', n, e); }
    }
    renderSupplierManagementTable();
    populateTxPartyHistorySelect();
    showInfoModal(failed ? tf('importSuppliersPartial', { ok: names.length - failed, failed }) : tf('importSuppliersDone', { n: names.length }));
  });
}

// MYOB 卡片名稱(出貨方 c:<id> / 進貨方 s:<id>)——存在 app_data 的 myobCards,不動資料表
let myobCards = {};
async function myobCardsLoad(){
  try{ const r = await dbGet('myobCards'); if(r && r.value){ const o = JSON.parse(r.value); if(o && typeof o === 'object' && !Array.isArray(o)) myobCards = o; } }catch(e){}
}
async function myobCardSet(key, name){
  const prev = myobCards[key];
  if(name) myobCards[key] = name; else delete myobCards[key];
  try{ await dbSet('myobCards', JSON.stringify(myobCards)); return true; }
  catch(e){ console.error('儲存 MYOB 卡片名稱失敗', e); if(prev === undefined) delete myobCards[key]; else myobCards[key] = prev; return false; }
}
let editingSupplierId = null;
let supplierEditOnSaved = null;   // 從別的視窗(例如儲存預估表)開啟新增進貨方時,存好後要做的事
function openSupplierEditModal(supplierId, prefillName){
  editingSupplierId = supplierId;
  const s = supplierId ? purchaseSuppliers.find(x => x.id === supplierId) : null;
  document.getElementById('supplierEditModalTitle').textContent = s ? t('modalEditSupplierTitle') : t('modalAddSupplierTitle');
  document.getElementById('supplierCodeText').textContent = s ? (s.code || '') : t('codeAutoAssigned');
  document.getElementById('supplierNameInput').value = s ? s.name : (prefillName || '');
  document.getElementById('supplierCompanyInput').value = s ? s.companyName || '' : '';
  document.getElementById('supplierContactInput').value = s ? s.contact || '' : '';
  document.getElementById('supplierPhoneInput').value = s ? s.phone || '' : '';
  document.getElementById('supplierEmailInput').value = s ? s.email || '' : '';
  document.getElementById('supplierAddressInput').value = s ? s.address || '' : '';
  document.getElementById('supplierNoteInput').value = s ? s.note || '' : '';
  document.getElementById('supplierMyobInput').value = s ? (myobCards['s:' + s.id] || '') : '';
  document.getElementById('supplierTermsInput').value = (s && s.paymentTerms !== null && s.paymentTerms !== undefined) ? s.paymentTerms : '';
  document.getElementById('supplierEditModalMsg').textContent = '';
  document.getElementById('supplierDeleteBtn').style.display = s ? '' : 'none';
  document.getElementById('supplierEditModalOverlay').style.display = 'flex';
}
function closeSupplierEditModal(){
  editingSupplierId = null; supplierEditOnSaved = null;
  document.getElementById('supplierEditModalOverlay').style.display = 'none';
}
async function saveSupplierEdit(){
  const msgEl = document.getElementById('supplierEditModalMsg');
  const name = document.getElementById('supplierNameInput').value.trim();
  const companyName = document.getElementById('supplierCompanyInput').value.trim();
  const email = document.getElementById('supplierEmailInput').value.trim();
  const contact = document.getElementById('supplierContactInput').value.trim();
  const phone = document.getElementById('supplierPhoneInput').value.trim();
  const address = document.getElementById('supplierAddressInput').value.trim();
  const note = document.getElementById('supplierNoteInput').value.trim();
  const termsRaw = document.getElementById('supplierTermsInput').value.trim();
  const terms = termsRaw === '' ? null : Math.round(Number(termsRaw));
  if(termsRaw !== '' && (!isFinite(terms) || terms < 0 || terms > 730)){ msgEl.className = 'msg error'; msgEl.textContent = t('errSupplierTerms'); return; }
  if(!name){ msgEl.className = 'msg error'; msgEl.textContent = t('errEnterSupplierName'); return; }
  // 名稱不能跟其他供應商重複(資料庫本身也有唯一索引擋著,這裡先在前端擋一次,錯誤訊息比較
  // 好懂,不用等資料庫回傳一串技術性的錯誤)——編輯自己的話,名稱沒變不算重複。

  msgEl.className = 'msg'; msgEl.textContent = t('savingMsg');
  const s = editingSupplierId ? purchaseSuppliers.find(x => x.id === editingSupplierId) : { id: genId(), code: nextEntityCode('S', purchaseSuppliers) };
  const oldName = s.name;
  s.name = name; s.contact = contact; s.phone = phone; s.address = address; s.note = note;
  s.companyName = companyName; s.email = email;
  s.termsCleared = (terms === null && s.paymentTerms !== null && s.paymentTerms !== undefined);
  s.paymentTerms = terms;
  try{
    await upsertPurchaseSupplier(s);
    if(!(await myobCardSet('s:' + s.id, document.getElementById('supplierMyobInput').value.trim()))) showInfoModal(t('rcSaveFail'));
    if(!editingSupplierId) purchaseSuppliers.push(s);
    // 改了名稱的話,之前收據辨識記憶對照表裡用舊名稱記錄的那些筆,一併同步改成新名稱,
    // 不然改名之後那些記憶會變成對照不到任何供應商、之後掃描還是會重新問一次。
    if(oldName && oldName !== name){
      const affected = receiptLineMappings.filter(m => m.partyId === oldName);
      for(const m of affected){
        m.partyId = name;
        try{ await sb.from('receipt_line_mappings').upsert(receiptMappingToRow(m)); }
        catch(e){ console.error('同步更新收據記憶的供應商名稱失敗', e); }
      }
    }
    renderSupplierManagementTable();
    populateTxPartyHistorySelect();
    const onSaved = supplierEditOnSaved;
    closeSupplierEditModal();
    if(onSaved){ try{ onSaved(s); }catch(e){ console.error(e); } }
  } catch(e){
    console.error('儲存供應商失敗', e);
    msgEl.className = 'msg error';
    msgEl.textContent = '⚠ 儲存失敗,請重新整理頁面再試一次。';
  }
}
function deleteSupplier(supplierId){
  const s = purchaseSuppliers.find(x => x.id === supplierId);
  if(!s) return;
  showConfirmModal(tf('confirmDeleteSupplier', { name: s.name }), async () => {
    try{
      await deletePurchaseSupplierRow(supplierId);
      closeSupplierEditModal();
      purchaseSuppliers = purchaseSuppliers.filter(x => x.id !== supplierId);
      renderSupplierManagementTable();
      populateTxPartyHistorySelect();
    } catch(e){
      console.error('刪除供應商失敗', e);
      showInfoModal('⚠ 刪除失敗,請重新整理頁面再試一次。');
    }
  });
}

// ===== 倉庫後台管理 → 進貨預估 =====
// 純粹試算用的畫面,不會真的異動庫存或建立任何紀錄:目前庫存可撐直接沿用庫存總覽同一套算法
// (computeTotalStock + getEffectiveAvg + daysRemaining),填了「預計進貨數量」之後即時算出
// (預計進貨數量 + 目前庫存量)÷ 平均用量,估計進貨之後大概還能撐多久。
//
// 每一列代表一個商品家族(主商品 + 底下的 multipack 商品),進貨數量用「這一列目前選的進貨單位」
// 填——單位按列尾的 ⇄ 圖示切換,選的是家族裡哪一個商品,就用那個商品的單位、名稱、箱子體積。
// 選擇會存起來,下次打開還是同一個,直到使用者再改。(以前是「庫存總覽顯示哪個代表商品,這裡就跟著用
// 哪個單位」,現在這個對應關係取消了,完全以這裡選的為主。)
let forecastQtyDraft = {}; // anchorId -> 使用者輸入的預計進貨數量(字串,留著畫面切換/重畫時不會歸零)
let forecastVolumeUnit = 'cbm'; // 'cbm'(cubic meter,預設) 或 'cft'(cubic feet,cm³ ÷ 28,317)
let forecastUnitChoice = {};    // anchorId -> 進貨單位對應的商品 id(會存進資料庫)
let forecastBoxBasis = {};      // anchorId -> 換算「總箱數」要用哪一個商品當一箱(會存進資料庫)
let forecastRemovedIds = new Set(); // 使用者在目前篩選結果裡手動刪掉的商品(只管目前這次篩選)
let forecastAddedIds = new Set();   // 使用者在目前篩選結果之外額外手動加進來的商品
let forecastOrderPlaced = false;     // 「已訂貨」勾選:存進記錄後狀態會是 Order Placed,沒勾就是 Draft
let forecastManualIds = new Set();   // 使用者手動改過數量的列(加鎖,「自動載入」不會覆蓋)
let forecastEta = '';                // 預計到貨日(YYYY-MM-DD,選填;存進預估表記錄,用來判斷到貨前會不會缺貨)
let forecastNote = '';              // 預估表附註(會存進預估表記錄、匯出 Excel)
let forecastLoadedRecordId = null;  // 目前畫面是從哪一筆預估表記錄載入的(儲存時會取代那一筆)

function toggleForecastDesc(){
  const el = document.getElementById('forecastDescText');
  if(el) el.style.display = el.style.display === 'none' ? 'block' : 'none';
}

async function loadForecastPrefs(){
  try{
    const r = await dbGet('forecastPrefs');
    if(r && r.value){
      const s = JSON.parse(r.value);
      forecastUnitChoice = (s && s.unitChoice) || {};
      forecastBoxBasis = (s && s.boxBasis) || {};
    }
  } catch(e){ /* 還沒存過,維持預設 */ }
}

async function saveForecastPrefs(){
  try{ await dbSet('forecastPrefs', JSON.stringify({ unitChoice: forecastUnitChoice, boxBasis: forecastBoxBasis })); }
  catch(e){ console.error('儲存進貨預估單位選擇失敗', e); }
}

// 商品箱子體積(cm³):要長寬高三個都有填才算得出來,缺一個就回傳 null(表示這個商品目前
// 沒辦法算體積,畫面上顯示「-」)。體積是看「進貨單位對應的那個商品」自己填的尺寸。
function computeBoxVolumeCm3(basis){
  if(basis.boxLengthCm == null || basis.boxWidthCm == null || basis.boxHeightCm == null) return null;
  if(isNaN(basis.boxLengthCm) || isNaN(basis.boxWidthCm) || isNaN(basis.boxHeightCm)) return null;
  return basis.boxLengthCm * basis.boxWidthCm * basis.boxHeightCm;
}

function formatForecastVolume(cm3){
  if(cm3 === null) return '-';
  if(forecastVolumeUnit === 'cft') return `${(cm3 / 28317).toLocaleString(undefined, {minimumFractionDigits:2, maximumFractionDigits:2})} CFT`;
  return `${(cm3 / 1000000).toLocaleString(undefined, {minimumFractionDigits:3, maximumFractionDigits:3})} CBM`;
}

// ----- 進貨單位 / 換算箱數 -----
function forecastFamilyMembers(anchor){
  return [anchor].concat(getChildProducts(anchor.id));
}

// 這一列目前選的進貨單位對應的商品;沒選過(或選的那個商品已被刪除)就用主商品自己。
function getForecastUnitProduct(anchor){
  const chosenId = forecastUnitChoice[anchor.id];
  if(chosenId && chosenId !== anchor.id){
    const chosen = getChildProducts(anchor.id).find(c => c.id === chosenId);
    if(chosen) return chosen;
  }
  return anchor;
}

function isCartonUnit(unit){
  return /^(ctn|ctns|carton|cartons|box|boxes|箱)$/i.test((unit || '').trim());
}

function hasValidChildWeight(c){
  return c.childWeight !== null && c.childWeight !== undefined && !isNaN(c.childWeight) && c.childWeight > 0;
}

// 「一箱」可以用家族裡哪些商品來當:優先找單位本身就是 CTN(箱)的成員(主商品或 multipack 都算);
// 家族裡沒有任何成員的單位是 CTN 的話,才退而求其次用 multipack 商品(有填加權數的子商品)。
function getForecastBoxCandidates(anchor){
  const members = forecastFamilyMembers(anchor).filter(m => m.id === anchor.id || hasValidChildWeight(m));
  const cartonMembers = members.filter(m => isCartonUnit(m.unit));
  if(cartonMembers.length > 0) return cartonMembers;
  return getChildProducts(anchor.id).filter(hasValidChildWeight);
}

// 決定換算總箱數要用哪一個商品當一箱;只有一個選項直接用,有多個選項又還沒選過就回傳 null(要請使用者選)。
function resolveForecastBoxProduct(anchor){
  const candidates = getForecastBoxCandidates(anchor);
  if(candidates.length === 0) return null;
  const stored = forecastBoxBasis[anchor.id];
  if(stored){
    const found = candidates.find(c => c.id === stored);
    if(found) return found;
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function forecastNeedsBoxChoice(anchor){
  return getForecastBoxCandidates(anchor).length > 1 && !resolveForecastBoxProduct(anchor);
}

// 把使用者填的數量(用這一列選的進貨單位)換算成「箱數」。回傳 { boxes: 數字或 null, needsChoice, noBasis }:
//  - 進貨單位本身就是 CTN → 填多少就是多少箱,不用換算。
//  - 不是 CTN → 先乘上這個商品的加權數換回主商品單位,再除以「一箱」商品的加權數(= 一箱裡有多少主商品單位)。
//  - 找不到可以當一箱的商品(沒有 multipack)→ boxes 為 null、noBasis 為 true,不計入總箱數。
//  - 有多個 multipack 又還沒選要用哪一個 → boxes 為 null、needsChoice 為 true。
function computeForecastBoxes(anchor, qty){
  const unitProd = getForecastUnitProduct(anchor);
  if(isCartonUnit(unitProd.unit)) return { boxes: qty, needsChoice: false, noBasis: false };
  const boxProd = resolveForecastBoxProduct(anchor);
  if(!boxProd){
    // 單位是 Can(罐)而且沒有任何可以當一箱的 multipack 商品(例如椰果):一罐就當一箱直接算進總箱數;
    // 如果有 multipack 可以換算(候選 > 0),還是照 multipack 的換算走,不會直接把罐數當箱數。
    if(getForecastBoxCandidates(anchor).length === 0 && /^(can|cans|罐)$/i.test((unitProd.unit || '').trim())){
      return { boxes: qty, needsChoice: false, noBasis: false };
    }
    return { boxes: null, needsChoice: getForecastBoxCandidates(anchor).length > 1, noBasis: getForecastBoxCandidates(anchor).length === 0 };
  }
  const anchorQty = qty * getBasisWeight(unitProd, anchor);
  return { boxes: anchorQty / getBasisWeight(boxProd, anchor), needsChoice: false, noBasis: false };
}

// ----- 篩選 / 顯示哪些商品 -----
function populateForecastPartyFilter(){
  const sel = document.getElementById('forecastPartyFilter');
  if(!sel) return;
  // 「進貨對象」不是出貨方那種固定清單,是從「進貨(type='in')」紀錄裡實際出現過的對象文字整理出來的
  // (登記進出貨時,類型選「進貨」填的那個「進貨方(供應商)」欄位)。
  const partySet = new Set();
  transactions.forEach(tItem => {
    if(tItem.type === 'in' && tItem.party && tItem.party.trim()) partySet.add(tItem.party.trim());
  });
  const parties = Array.from(partySet).sort((a,b) => a.localeCompare(b));
  const prev = sel.value;
  sel.innerHTML = `<option value="">${t('logPartyAll')}</option>` +
    parties.map(p => `<option value="${p.replace(/"/g,'&quot;')}">${p}</option>`).join('');
  if(parties.includes(prev)) sel.value = prev;
}

function populateForecastCategoryFilter(){
  const sel = document.getElementById('forecastCategoryFilter');
  if(!sel) return;
  syncCategoryOrder();
  const usedCats = categoryOrder.filter(c => products.some(p => (p.category || '未分類') === c && !p.parentId));
  const prev = sel.value;
  sel.innerHTML = `<option value="">${t('catFilterAll')}</option>` +
    usedCats.map(c => `<option value="${c.replace(/"/g,'&quot;')}">${catLabel(c)}</option>`).join('');
  if(usedCats.includes(prev)) sel.value = prev;
}

// 依三個篩選條件(進貨對象、快捷清單、分類,是「且」的關係)算出的商品清單,還沒套用使用者手動刪除/新增。
function getForecastBaseItems(){
  // 「篩選對象」下拉選了「依進貨對象」或「依快捷清單」,才會套用對應的那一個下拉;沒選就是全部商品。
  const modeEl = document.getElementById('forecastFilterMode');
  const mode = modeEl ? modeEl.value : '';
  const partyFilter = (mode === 'party' && document.getElementById('forecastPartyFilter')) ? document.getElementById('forecastPartyFilter').value : '';
  const catFilter = document.getElementById('forecastCategoryFilter') ? document.getElementById('forecastCategoryFilter').value : '';
  const quickListId = (mode === 'quicklist' && document.getElementById('forecastQuickListFilter')) ? document.getElementById('forecastQuickListFilter').value : '';

  // 顯示的商品跟庫存總覽預設看到的一樣:只看主商品(批量商品的量已經併進主商品的
  // computeTotalStock 裡,不用重複列出),而且不含被勾選「隱藏」的商品(庫存總覽預設也是這樣,
  // 「顯示隱藏商品」沒特別打開的話不會看到)。
  let items = products.filter(p => !p.parentId && !p.hidden);

  // 先依「進貨對象」篩選:只要這個商品有任何一筆「進貨(type='in')」紀錄的對象是選定的這個,
  // 不管商品現在是什麼分類都會顯示。
  if(partyFilter){
    const productIdsFromParty = new Set(
      transactions.filter(tItem => tItem.type === 'in' && (tItem.party || '').trim() === partyFilter).map(tItem => tItem.productId)
    );
    items = items.filter(p => productIdsFromParty.has(p.id));
  }
  if(quickListId){
    const qlSet = getQuickListAnchorIds(quickListId);
    items = items.filter(p => qlSet.has(p.id));
  }
  if(catFilter) items = items.filter(p => (p.category || '未分類') === catFilter);
  return items;
}

// 畫面上實際列出的商品 = 篩選結果,扣掉使用者手動刪掉的,再加上使用者手動新增的。
function getForecastDisplayItems(){
  const base = getForecastBaseItems();
  const baseIds = new Set(base.map(p => p.id));
  const items = base.filter(p => !forecastRemovedIds.has(p.id) && p.nonStock !== true);   // 非庫存商品不管庫存,不列入進貨預估
  forecastAddedIds.forEach(id => {
    if(baseIds.has(id)) return;
    const p = products.find(x => x.id === id && !x.parentId && !x.hidden && x.nonStock !== true);
    if(p) items.push(p);
  });
  return items.slice().sort(compareProductsBySortMode);
}

// 切換「篩選對象」(依進貨對象 / 依快捷清單):顯示對應的下拉選單,收起另一個(並清掉它的選擇),然後當作換了篩選條件。
function onForecastFilterModeChange(){
  const mode = document.getElementById('forecastFilterMode').value;
  const partySel = document.getElementById('forecastPartyFilter');
  const qlSel = document.getElementById('forecastQuickListFilter');
  partySel.style.display = mode === 'party' ? '' : 'none';
  qlSel.style.display = mode === 'quicklist' ? '' : 'none';
  if(mode !== 'party') partySel.value = '';
  if(mode !== 'quicklist') qlSel.value = '';
  onForecastFilterChange();
}

// 匯出進貨預估:依目前畫面列出的商品,把有填「預計進貨數量」的商品匯出成 Excel(商品名、進貨量、單位)。
function exportForecastSheet(){
  const msg = document.getElementById('forecastMsg');
  if(typeof XLSX === 'undefined'){ msg.className = 'msg error'; msg.textContent = 'Excel 套件載入失敗,請重新整理頁面再試一次'; return; }
  const rows = [];
  let totalCm3 = 0, totalKg = 0;
  getForecastDisplayItems().forEach(p => {
    const qty = parseFloat(forecastQtyDraft[p.id]);
    if(isNaN(qty) || qty <= 0) return;
    const unitProd = getForecastUnitProduct(p);
    const vol = computeBoxVolumeCm3(unitProd);
    const cm3 = vol !== null ? vol * qty : null;
    const kg = unitProd.weightKg > 0 ? unitProd.weightKg * qty : null;
    if(cm3 !== null) totalCm3 += cm3;
    if(kg !== null) totalKg += kg;
    const days = forecastAfterDays(p, forecastQtyDraft[p.id]);
    rows.push([unitProd.name, qty, unitProd.unit || '', cm3 !== null ? Math.round(cm3 / 1000) / 1000 : '', kg !== null ? Math.round(kg * 100) / 100 : '', isFinite(days) ? Math.round(days) : '']);
  });
  if(rows.length === 0){ msg.className = 'msg error'; msg.textContent = t('errForecastNothingToExport'); return; }
  const aoa = [[t('colProductName'), t('colForecastQtyExport'), t('colUnit'), t('colExportCbm'), t('colExportKg'), t('colExportAfterDays')], ...rows];
  aoa.push(['', '', t('lblExportTotal'), Math.round(totalCm3 / 1000) / 1000, Math.round(totalKg * 100) / 100, '']);
  const tgt = getForecastContainerTargetCbm();
  if(tgt > 0) aoa.push(['', '', t('lblExportContainerUsage'), `${Math.round(totalCm3 / (tgt * 1000000) * 100)}% (${tgt} CBM)`, '', '']);
  const mk = getForecastContainerMaxKg();
  if(mk > 0) aoa.push(['', '', t('lblExportWeightUsage'), `${Math.round(totalKg / mk * 100)}% (${mk} kg)`, '', '']);
  if((forecastNote || '').trim()){ aoa.push([]); aoa.push([t('fieldForecastNote'), forecastNote.trim()]); }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 40 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 12 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Stock In Forecast');
  const filename = `stock_in_forecast_${todayISO()}.xlsx`;
  XLSX.writeFile(wb, filename);
  msg.className = 'msg ok';
  msg.textContent = tf('msgForecastExported', { n: rows.length, file: filename });
}

// 換了任何一個篩選條件,視為重新開始看一份新的清單:之前手動刪掉/新增的調整只對「上一份」篩選結果有意義,清掉。
function onForecastFilterChange(){
  forecastRemovedIds = new Set();
  forecastAddedIds = new Set();
  renderForecastTable();
  if(document.getElementById('forecastAddPanel').style.display !== 'none') refreshProductPicker('fc');
}

function removeForecastRow(anchorId){
  forecastAddedIds.delete(anchorId);
  forecastRemovedIds.add(anchorId);
  renderForecastTable();
  if(document.getElementById('forecastAddPanel').style.display !== 'none') refreshProductPicker('fc');
}

function toggleForecastAddPanel(){
  const panel = document.getElementById('forecastAddPanel');
  if(!panel) return;
  if(panel.style.display === 'none'){
    panel.style.display = 'block';
    mountProductPicker('forecastAddPanel', 'fc', {
      getExcludedIds: () => getForecastDisplayItems().map(p => p.id),
      onAdd: (id, batch) => {
        forecastRemovedIds.delete(id);
        forecastAddedIds.add(id);
        if(!batch) renderForecastTable();
      },
      onAddBatchDone: () => renderForecastTable()
    });
  } else {
    panel.style.display = 'none';
    panel.innerHTML = '';
  }
}

function renderForecastTable(){
  const container = document.getElementById('forecastTableContainer');
  if(!container) return;
  populateForecastPartyFilter();
  populateForecastCategoryFilter();
  populateQuickListSelect('forecastQuickListFilter', 'quickListFilterAll');
  const now = new Date();
  // 「在途」要用已存的預估表記錄:第一次畫面出現時先載入,載完再重畫一次。
  if(!forecastRecordsLoadStarted){
    forecastRecordsLoadStarted = true;
    loadForecastRecords().then(() => renderForecastTable()).catch(() => {});
  }

  let items = getForecastDisplayItems();
  const sortSel = document.getElementById('forecastSortSel');
  if(sortSel && sortSel.value === 'cover'){
    const d = {}; items.forEach(p => { d[p.id] = forecastAfterDays(p, forecastQtyDraft[p.id]); });
    items = items.slice().sort((a, b) => d[a.id] - d[b.id]); // Infinity(沒出貨紀錄)排最後
  }

  // 篩選列右邊的「總箱數」「總體積」:交給共用的 updateForecastSummary() 算,避免這裡重複一份邏輯。
  updateForecastSummary();

  if(items.length === 0){
    container.innerHTML = `<div class="empty-note">${t('noProductsToShow')}</div>`;
    return;
  }

  container.innerHTML = `
    <table class="stock-table forecast-table">
      <colgroup>
        <col class="fc-col-name"><col class="fc-col-current"><col class="fc-col-qty"><col class="fc-col-after"><col class="fc-col-del">
      </colgroup>
      <thead>
        <tr>
          <th>${t('fieldName')}</th>
          <th class="num">${t('colCurrentRemain')}</th>
          <th class="qty-col-header">${t('colForecastQty')}</th>
          <th class="num">${t('colAfterRemain')}</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${items.map(p => forecastRowHtml(p, now)).join('')}
      </tbody>
    </table>
  `;
}

// 「庫存可撐」小視窗的內容:目前(或進貨後)總數、月平均銷量,單位跟著這一列選的進貨單位走。
// 「在途」= 其他已勾「已訂貨」、還沒轉成進貨單的預估表數量(換算成主商品單位);目前正在編輯的那筆不算。
function forecastPendingBase(anchor){
  try{ return (typeof getPendingForecastFor === 'function') ? getPendingForecastFor(anchor, forecastLoadedRecordId).total : 0; }
  catch(e){ return 0; }
}

// ----- 預計到貨日 / 到貨前缺貨判斷 -----
function forecastParseDate(str){
  if(!str || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  const d = new Date(str + 'T00:00:00');
  return isNaN(d.getTime()) ? null : d;
}
function forecastFmtDate(str){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}
// 這個商品「第一批」要到的貨:其他已訂貨預估單(有填到貨日、數量 > 0)加上目前這份預估表(有填到貨日、數量 > 0),取最早的到貨日。
// 沒填到貨日的預估單照樣算在途庫存,但不參與缺貨判斷(不知道什麼時候到)。
// 回傳 { gapDays, eta, daysOut } 表示「到貨前約缺貨 gapDays 天」;沒有缺貨或資料不足回傳 null。
function forecastShortage(p, qtyStr){
  try{
    const now = new Date();
    const { avg } = getEffectiveAvg(p, now);
    if(!(avg > 0)) return null;
    const net = computeTotalStock(p.id) - forecastReservedBase(p);
    const daysOut = Math.max(0, net / (avg / 30.44));
    let earliest = null;
    const consider = str => { const d = forecastParseDate(str); if(d && (!earliest || d < earliest.d)) earliest = { d, str }; };
    (forecastRecords || []).filter(r => !r.converted && r.orderPlaced && r.id !== forecastLoadedRecordId && r.eta).forEach(r => {
      if((r.items || []).some(it => it.anchorId === p.id && Number(it.qty) > 0)) consider(r.eta);
    });
    if(forecastEta && parseFloat(qtyStr) > 0) consider(forecastEta);
    if(!earliest) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const daysUntil = Math.max(0, Math.round((earliest.d - today) / 86400000));
    const gap = daysUntil - daysOut;
    if(gap < 1) return null;
    return { gapDays: Math.round(gap), eta: earliest.str, daysOut: Math.round(daysOut) };
  }catch(e){ return null; }
}
// 進貨後(含在途、扣掉待出貨訂單、加上這列填的數量)還能撐幾天;沒有出貨紀錄回傳 Infinity。
function forecastAfterDays(p, qtyStr){
  const unitProd = getForecastUnitProduct(p);
  const weight = getBasisWeight(unitProd, p);
  const qty = parseFloat(qtyStr);
  const add = isNaN(qty) ? 0 : qty * weight;
  const { avg } = getEffectiveAvg(p, new Date());
  if(!(avg > 0)) return Infinity;
  return daysRemaining(computeTotalStock(p.id) - forecastReservedBase(p) + forecastPendingBase(p) + add, avg);
}
// 缺貨警示 / 排序面板:預設收起、警示天數 0(關閉),點 ⚠ 圖示才展開。
function toggleForecastCheckPanel(){
  const el = document.getElementById('forecastCheckPanel');
  if(!el) return;
  el.style.display = (el.style.display === 'none') ? 'block' : 'none';
  updateForecastSummary();
}
function forecastLowCoverThreshold(){
  const v = parseFloat((document.getElementById('forecastLowDays') || {}).value);
  return v > 0 ? v : 0;
}

function forecastLockHtml(id){
  return `<span class="fc-lock" id="forecastLock_${id}" title="${escapeAttr(t('titleForecastLocked'))}" onclick="unlockForecastRow('${id}')" style="cursor:pointer;font-size:11px;margin-right:2px;">🔒</span>`;
}
function unlockForecastRow(id){
  forecastManualIds.delete(id);
  const el = document.getElementById('forecastLock_' + id); if(el) el.remove();
}
function forecastShortageTipLine(sh){
  return sh ? `\n${tf('tipForecastShortage', { eta: forecastFmtDate(sh.eta), d: sh.daysOut, gap: sh.gapDays })}` : '';
}

// 「待出貨」= 客人已訂、還沒核對出貨的訂單量(換算成主商品單位,含底下批量商品的訂單);庫存可撐會先扣掉。
function forecastReservedBase(anchor){
  try{
    let total = computePendingReserved(anchor.id);
    getChildProducts(anchor.id).forEach(c => { total += computePendingReserved(c.id) * getBasisWeight(c, anchor); });
    return total;
  }catch(e){ return 0; }
}

function forecastTipText(unitProd, weight, rawStockForTip, rawAvg, totalLabelKey, rawPending, rawReserved){
  const unit = unitProd.unit || '';
  const totalText = `${formatMultipackQty(rawStockForTip / weight)} ${unit}`;
  const avgText = rawAvg > 0 ? `${formatMultipackQty(rawAvg / weight)} ${unit}${t('avgSuffixMonth')}` : '—';
  const pendText = rawPending > 0 ? `\n${t('tipIncludesInTransit')}${formatMultipackQty(rawPending / weight)} ${unit}` : '';
  const resText = rawReserved > 0 ? `\n${t('tipDeductsReserved')}${formatMultipackQty(rawReserved / weight)} ${unit}` : '';
  return `${t(totalLabelKey)}${totalText}${pendText}${resText}\n${t('tipAvgMonthlySales')}${avgText}`;
}

// p 一律是「主商品」(family 的錨點,用來算加總庫存/平均出貨);這一列顯示的名稱/SKU/單位是使用者
// 選的進貨單位對應的商品(getForecastUnitProduct)。draft 數量用主商品的 id 存(family 的 key),
// 不會因為換了進貨單位就不見。
function forecastRowHtml(p, now){
  const unitProd = getForecastUnitProduct(p);
  const weight = getBasisWeight(unitProd, p);
  const rawReserved = forecastReservedBase(p);
  const rawStock = computeTotalStock(p.id) - rawReserved; // 已扣掉客人已訂未出貨的量
  const { avg: rawAvg } = getEffectiveAvg(p, now);
  const currentGauge = gaugeInfo(daysRemaining(rawStock, rawAvg));
  const draftVal = forecastQtyDraft[p.id] != null ? forecastQtyDraft[p.id] : '';
  const enteredQty = parseFloat(draftVal);
  // 使用者填的「預計進貨數量」是用這一列選的進貨單位填的(例如選了 x20 的箱子就是填箱數),
  // 要先乘上加權數換算回主商品自己的單位,才能跟原始庫存量、平均出貨量放在一起算天數。
  const rawAddition = isNaN(enteredQty) ? 0 : enteredQty * weight;
  const rawPending = forecastPendingBase(p);
  const afterGauge = gaugeInfo(daysRemaining(rawStock + rawPending + rawAddition, rawAvg));
  const shortage = forecastShortage(p, draftVal);
  const hasFamily = getChildProducts(p.id).length > 0;
  return `
    <tr id="forecastRow_${p.id}">
      <td class="row-name">${unitProd.sku ? `<span class="sku-badge">${escapeHtmlText(unitProd.sku)}</span>` : ''}${escapeHtmlText(unitProd.name)}</td>
      <td class="num fc-remain-tip" data-tip="${escapeAttr(forecastTipText(unitProd, weight, rawStock, rawAvg, 'tipTotalNow', 0, rawReserved))}"><span class="dot dot-${currentGauge.cls}" style="margin-right:5px;"></span>${currentGauge.label}</td>
      <td class="qty-col-data">
        <div class="fc-qty-cell-inner">
          ${forecastManualIds.has(p.id) ? forecastLockHtml(p.id) : ''}<input type="number" min="0" step="any" value="${draftVal}" class="fc-qty-input" id="forecastQtyInput_${p.id}"
            oninput="updateForecastRow('${p.id}')" onchange="onForecastQtyCommit('${p.id}')" /><span class="fc-unit-label" title="${escapeAttr(unitProd.unit || '')}">${escapeHtmlText(unitProd.unit || '')}</span>${hasFamily ? `<span class="fc-unit-switch" onclick="openForecastUnitMenu(event,'${p.id}')" title="${escapeAttr(t('titleSwitchForecastUnit'))}">⇄</span>` : ''}
        </div>
      </td>
      <td class="num fc-remain-tip" id="forecastAfterCell_${p.id}" data-tip="${escapeAttr(forecastTipText(unitProd, weight, rawStock + rawPending + rawAddition, rawAvg, 'tipTotalAfter', rawPending, rawReserved) + forecastShortageTipLine(shortage))}"><span class="dot dot-${afterGauge.cls}" style="margin-right:5px;"></span>${afterGauge.label}${shortage ? ' <span style="color:var(--crit);">⚠</span>' : ''}</td>
      <td><span class="fc-row-del" onclick="removeForecastRow('${p.id}')" title="${escapeAttr(t('titleRemoveForecastRow'))}">✕</span></td>
    </tr>
  `;
}

// 只更新「這一列」的預計進貨數量、體積、右邊的試算結果,不整個表格重畫——不然使用者打字打到一半,
// 表格被背景自動同步之類的機制重畫,輸入框會被打斷、游標位置也會跳掉。但因為總箱數/總體積這個
// 加總數字牽涉到「所有列」,單一列改動還是得重算一次加總,所以這裡額外呼叫 updateForecastSummary()
// 只重畫上面那條加總小字,不動整個表格。
function updateForecastRow(productId){
  const input = document.getElementById(`forecastQtyInput_${productId}`);
  if(!input) return;
  forecastQtyDraft[productId] = input.value;
  if(!forecastManualIds.has(productId)){
    forecastManualIds.add(productId);
    const inner = input.parentElement;
    if(inner) inner.insertAdjacentHTML('afterbegin', forecastLockHtml(productId));
  }
  const p = products.find(x => x.id === productId);
  if(!p) return;
  const unitProd = getForecastUnitProduct(p);
  const weight = getBasisWeight(unitProd, p);
  const rawReserved = forecastReservedBase(p);
  const rawStock = computeTotalStock(p.id) - rawReserved;
  const { avg: rawAvg } = getEffectiveAvg(p, new Date());
  const qty = parseFloat(input.value);
  const rawAddition = isNaN(qty) ? 0 : qty * weight;
  const rawPending = forecastPendingBase(p);
  const afterGauge = gaugeInfo(daysRemaining(rawStock + rawPending + rawAddition, rawAvg));
  const shortage = forecastShortage(p, input.value);
  const cell = document.getElementById(`forecastAfterCell_${productId}`);
  if(cell){
    cell.innerHTML = `<span class="dot dot-${afterGauge.cls}" style="margin-right:5px;"></span>${afterGauge.label}${shortage ? ' <span style="color:var(--crit);">⚠</span>' : ''}`;
    cell.setAttribute('data-tip', forecastTipText(unitProd, weight, rawStock + rawPending + rawAddition, rawAvg, 'tipTotalAfter', rawPending, rawReserved) + forecastShortageTipLine(shortage));
  }

  updateForecastSummary();
}

// 數量輸入完成(離開欄位/按 Enter)才檢查要不要請使用者選「換算總箱數用哪個 multipack」——不在打字
// 當下就跳視窗,不然使用者連一個數字都還沒打完就被打斷。
function onForecastQtyCommit(productId){
  const p = products.find(x => x.id === productId);
  if(!p) return;
  const qty = parseFloat(forecastQtyDraft[productId]);
  if(isNaN(qty) || qty <= 0) return;
  if(isCartonUnit(getForecastUnitProduct(p).unit)) return; // 單位本身就是 CTN,不用換算
  if(forecastNeedsBoxChoice(p)) openForecastBoxBasisModal(productId);
}

// ----- 依貨櫃自動填量 -----
// 目標貨櫃容積(CBM);沒勾選或沒填回傳 0。數字取自 CBM 輸入框(選貨櫃會帶入預設值,可再手動修改)。
function getForecastContainerTargetCbm(){
  const chk = document.getElementById('forecastAutoFillChk');
  if(!chk || !chk.checked) return 0;
  const v = parseFloat((document.getElementById('forecastContainerCbm') || {}).value);
  return (v > 0) ? v : 0;
}
// 載重上限(kg)預設值:各貨櫃的大約最大載重,輸入框可再手動修改(實際以船公司/道路限重為準);空白或 0 = 不限重量。
const FORECAST_CONTAINER_KG = { '28': 28000, '21': 27000, '58': 26500, '68': 26500 };
function getForecastContainerMaxKg(){
  const chk = document.getElementById('forecastAutoFillChk');
  if(!chk || !chk.checked) return 0;
  const v = parseFloat((document.getElementById('forecastContainerKg') || {}).value);
  return (v > 0) ? v : 0;
}
function onForecastAutoFillToggle(){
  const on = document.getElementById('forecastAutoFillChk').checked;
  document.getElementById('forecastContainerSel').style.display = on ? '' : 'none';
  document.getElementById('forecastContainerCbmWrap').style.display = on ? 'inline-flex' : 'none';
  document.getElementById('forecastAutoFillBtn').style.display = on ? '' : 'none';
  if(on && !document.getElementById('forecastContainerCbm').value) onForecastContainerChange();
  else updateForecastSummary();
}
// 選貨櫃只帶入預設 CBM,不會自動計算;按「自動載入」才依目前清單填量。
function onForecastContainerChange(){
  const sel = document.getElementById('forecastContainerSel');
  const inp = document.getElementById('forecastContainerCbm');
  const kgInp = document.getElementById('forecastContainerKg');
  if(sel.value === 'custom'){ inp.value = ''; kgInp.value = ''; inp.focus(); }
  else { inp.value = sel.value; kgInp.value = FORECAST_CONTAINER_KG[sel.value] || ''; }
  updateForecastSummary();
}
// 找一個共同的「進貨後可撐天數」D,讓所有可計算的商品填的量 × 箱體積 加起來最接近(但不超過)貨櫃容積。
// 每個商品的量 = (D 天用量 − 現有庫存 − 在途) ÷ 進貨單位換算,四捨五入成整數單位;D 用二分法找。
// 缺少箱子尺寸或沒有出貨紀錄(月均為 0)的商品無法計算,維持原來填的數量。
function autoFillForecastByContainer(){
  const msg = document.getElementById('forecastMsg');
  const target = getForecastContainerTargetCbm();
  if(!(target > 0)){ if(msg){ msg.className = 'msg error'; msg.textContent = t('errForecastAutoFillNoTarget'); } return; }
  const targetCm3 = target * 1000000;
  const now = new Date();
  const maxKg = getForecastContainerMaxKg();
  const rows = [], skipped = [], noWeight = [];
  let lockedCount = 0, fixedCm3 = 0, fixedKg = 0;
  getForecastDisplayItems().forEach(p => {
    const unitProd = getForecastUnitProduct(p);
    const weight = getBasisWeight(unitProd, p);
    const vol = computeBoxVolumeCm3(unitProd);
    const { avg } = getEffectiveAvg(p, now);
    if(forecastManualIds.has(p.id)){
      // 手動改過的列:數量不動,但它佔的體積/重量要先從貨櫃扣掉
      lockedCount++;
      const q = parseFloat(forecastQtyDraft[p.id]);
      if(q > 0){ if(vol > 0) fixedCm3 += vol * q; if(unitProd.weightKg > 0) fixedKg += unitProd.weightKg * q; }
      return;
    }
    if(!(vol > 0) || !(avg > 0) || !(weight > 0)){ skipped.push(unitProd.name); return; }
    const kg = unitProd.weightKg > 0 ? unitProd.weightKg : 0;
    if(maxKg > 0 && !(kg > 0)) noWeight.push(unitProd.name);
    rows.push({ id: p.id, weight, vol, kg, daily: avg / 30.44, have: computeTotalStock(p.id) - forecastReservedBase(p) + forecastPendingBase(p) });
  });
  if(rows.length === 0){
    if(msg){ msg.className = 'msg error'; msg.textContent = t('errForecastAutoFillNone'); }
    return;
  }
  const qtyAt = (r, D) => Math.max(0, Math.round((D * r.daily - r.have) / r.weight));
  const capCm3 = Math.max(0, targetCm3 - fixedCm3);
  const capKg = maxKg > 0 ? Math.max(0, maxKg - fixedKg) : 0;
  const totalAt = D => rows.reduce((s, r) => s + qtyAt(r, D) * r.vol, 0);
  const kgAt = D => rows.reduce((s, r) => s + qtyAt(r, D) * r.kg, 0);
  const fits = D => totalAt(D) <= capCm3 && (!(maxKg > 0) || kgAt(D) <= capKg);
  let lo = 0, hi = 3650;
  for(let i = 0; i < 60; i++){ const mid = (lo + hi) / 2; if(fits(mid)) lo = mid; else hi = mid; }
  const qtys = {};
  rows.forEach(r => { qtys[r.id] = qtyAt(r, lo); });
  // 補剩餘空間:每次給「進貨後可撐天數最短」且放得下一個單位的商品加 1 單位,直到沒有商品放得下。
  let remCm3 = capCm3 - totalAt(lo), remKg = capKg - kgAt(lo);
  const coverDays = r => (r.have + qtys[r.id] * r.weight) / r.daily;
  for(let guard = 0; guard < 5000; guard++){
    let best = null;
    rows.forEach(r => {
      if(r.vol > remCm3) return;
      if(maxKg > 0 && r.kg > remKg) return;
      if(!best || coverDays(r) < coverDays(best)) best = r;
    });
    if(!best) break;
    qtys[best.id]++; remCm3 -= best.vol; remKg -= best.kg;
  }
  const usedCm3 = rows.reduce((s, r) => s + qtys[r.id] * r.vol, 0);
  const usedKg = rows.reduce((s, r) => s + qtys[r.id] * r.kg, 0);
  const boundByWeight = maxKg > 0 && (usedKg / Math.max(capKg, 1)) > (usedCm3 / Math.max(capCm3, 1));
  rows.forEach(r => { forecastQtyDraft[r.id] = qtys[r.id] > 0 ? String(qtys[r.id]) : ''; });
  renderForecastTable();
  if(msg){
    msg.className = 'msg ok';
    msg.textContent = tf('msgForecastAutoFilled', { cbm: target, days: Math.round(lo) }) + (lockedCount ? ' ' + tf('noteForecastAutoFillLocked', { n: lockedCount }) : '') + (boundByWeight ? ' ' + tf('noteForecastAutoFillByWeight', { kg: maxKg }) : '') + (skipped.length ? ' ' + tf('noteForecastAutoFillSkipped', { n: skipped.length, names: skipped.join('、') }) : '') + (noWeight.length ? ' ' + tf('noteForecastAutoFillNoWeight', { n: noWeight.length, names: noWeight.join('、') }) : '');
  }
}

// 只重算、重畫上面那條「總箱數 / 總體積」的加總小字,不動整個表格(避免打字時整表重畫打斷輸入)。
function updateForecastSummary(){
  const summaryBar = document.getElementById('forecastSummaryBar');
  if(!summaryBar) return;
  const items = getForecastDisplayItems();

  let totalBoxes = 0, totalVolumeCm3 = 0, totalKg = 0, notConvertible = 0;
  const shortageNames = [];
  items.forEach(p => { if(forecastShortage(p, forecastQtyDraft[p.id])) shortageNames.push(getForecastUnitProduct(p).name); });
  const notConvertibleNames = [];
  items.forEach(p => {
    const qty = parseFloat(forecastQtyDraft[p.id]);
    if(isNaN(qty) || qty <= 0) return;
    const unitProd = getForecastUnitProduct(p);
    const boxVol = computeBoxVolumeCm3(unitProd);
    if(boxVol !== null) totalVolumeCm3 += boxVol * qty;
    if(unitProd.weightKg > 0) totalKg += unitProd.weightKg * qty;
    const res = computeForecastBoxes(p, qty);
    if(res.boxes === null){ notConvertible++; notConvertibleNames.push(unitProd.name); }
    else totalBoxes += res.boxes;
  });

  const lowBar = document.getElementById('forecastLowCoverBar');
  if(lowBar){
    const th = forecastLowCoverThreshold();
    const low = th > 0 ? items.map(p => ({ name: getForecastUnitProduct(p).name, d: forecastAfterDays(p, forecastQtyDraft[p.id]) })).filter(x => isFinite(x.d) && x.d < th).sort((a, b) => a.d - b.d) : [];
    lowBar.innerHTML = low.length
      ? tf('lblLowCoverBar', { n: th }) + low.slice(0, 15).map(x => `${escapeHtmlText(x.name)}(${Math.round(x.d)})`).join('、') + (low.length > 15 ? ` …(${low.length})` : '')
      : '';
  }
  const maxKgForBar = getForecastContainerMaxKg();
  const weightHtml = (totalKg > 0 || maxKgForBar > 0)
    ? `<span style="margin-left:14px;white-space:nowrap;">${t('lblTotalWeight')}<strong>${Math.round(totalKg).toLocaleString()} kg</strong>${maxKgForBar > 0 ? ` / ${maxKgForBar.toLocaleString()} kg (${Math.round(totalKg / maxKgForBar * 100)}%)` : ''}</span>`
    : '';
  const shortageHtml = shortageNames.length ? `<div style="font-size:11.5px;color:var(--crit);margin-top:4px;">${t('lblForecastShortageSummary')}${shortageNames.map(escapeHtmlText).join('、')}</div>` : '';
  summaryBar.innerHTML = `
    <span style="white-space:nowrap;">${t('lblTotalBoxes')}<strong>${totalBoxes ? (Math.round(totalBoxes * 100) / 100).toLocaleString() : '0'}</strong></span>
    <span style="margin-left:14px;white-space:nowrap;">${t('lblTotalVolume')}<strong>${formatForecastVolume(totalVolumeCm3 || 0)}</strong>${(() => { const tg = getForecastContainerTargetCbm(); return tg > 0 ? ` / ${formatForecastVolume(tg * 1000000)} (${Math.round((totalVolumeCm3 || 0) / (tg * 1000000) * 100)}%)` : ''; })()}</span>
    ${weightHtml}
    <span style="margin-left:2px;white-space:nowrap;"><span class="del-link" style="margin-left:5px;color:var(--ink);cursor:pointer;" title="${t('titleSwitchVolumeUnit')}" onclick="openForecastVolumeUnitMenu(event)">⇄</span></span>
    ${shortageHtml}
    ${notConvertible > 0 ? `<div style="font-size:11.5px;color:var(--warn);margin-top:4px;">${tn('noteBoxesNotConvertible', notConvertible)}<br>${notConvertibleNames.map(escapeHtmlText).join('、')}</div>` : ''}
  `;
}

function openForecastVolumeUnitMenu(ev){
  ev.stopPropagation();
  closeForecastUnitMenu();
  const menu = document.createElement('div');
  menu.id = 'forecastUnitMenu';
  menu.className = 'fc-unit-menu';
  menu.innerHTML = `
    <div class="fc-menu-title">${t('titleSwitchVolumeUnit')}</div>
    <div class="fc-menu-item ${forecastVolumeUnit === 'cbm' ? 'selected' : ''}" onclick="selectForecastVolumeUnit('cbm')"><span>${forecastVolumeUnit === 'cbm' ? '✓' : '&nbsp;&nbsp;'}</span><span>CBM (cubic meter)</span></div>
    <div class="fc-menu-item ${forecastVolumeUnit === 'cft' ? 'selected' : ''}" onclick="selectForecastVolumeUnit('cft')"><span>${forecastVolumeUnit === 'cft' ? '✓' : '&nbsp;&nbsp;'}</span><span>CFT (cubic feet)</span></div>`;
  document.body.appendChild(menu);
  const rect = ev.currentTarget.getBoundingClientRect();
  const mw = menu.offsetWidth;
  menu.style.left = Math.min(Math.max(8, rect.right - mw), window.innerWidth - mw - 8) + 'px';
  menu.style.top = (rect.bottom + 4) + 'px';
  setTimeout(() => {
    function onOutside(e){
      if(menu.contains(e.target)) return;
      closeForecastUnitMenu();
      document.removeEventListener('mousedown', onOutside, true);
      document.removeEventListener('touchstart', onOutside, true);
    }
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('touchstart', onOutside, true);
  }, 0);
}
function selectForecastVolumeUnit(u){
  forecastVolumeUnit = u;
  closeForecastUnitMenu();
  renderForecastTable();
}

// ----- 切換進貨單位選單(+ 換算總箱數依據) -----
function closeForecastUnitMenu(){
  const old = document.getElementById('forecastUnitMenu');
  if(old) old.remove();
}

function openForecastUnitMenu(ev, anchorId){
  ev.stopPropagation();
  closeForecastUnitMenu();
  const p = products.find(x => x.id === anchorId);
  if(!p) return;
  const current = getForecastUnitProduct(p);
  const members = forecastFamilyMembers(p);
  const boxCandidates = getForecastBoxCandidates(p);
  const boxCurrent = resolveForecastBoxProduct(p);

  const menu = document.createElement('div');
  menu.id = 'forecastUnitMenu';
  menu.className = 'fc-unit-menu';
  menu.innerHTML = `
    <div class="fc-menu-title">${t('menuTitleForecastUnit')}</div>
    ${members.map(m => `
      <div class="fc-menu-item ${m.id === current.id ? 'selected' : ''}" onclick="selectForecastUnit('${anchorId}','${m.id}')">
        <span>${m.id === current.id ? '✓' : '&nbsp;&nbsp;'}</span>
        <span>${escapeHtmlText(m.name)} <span style="color:var(--ink-soft);">(${escapeHtmlText(m.unit || '')})</span></span>
      </div>`).join('')}
    ${boxCandidates.length > 1 ? `
      <div class="fc-menu-sep"></div>
      <div class="fc-menu-title">${t('menuTitleForecastBoxBasis')}</div>
      ${boxCandidates.map(m => `
        <div class="fc-menu-item ${boxCurrent && m.id === boxCurrent.id ? 'selected' : ''}" onclick="selectForecastBoxBasis('${anchorId}','${m.id}')">
          <span>${boxCurrent && m.id === boxCurrent.id ? '✓' : '&nbsp;&nbsp;'}</span>
          <span>${escapeHtmlText(m.name)} <span style="color:var(--ink-soft);">(${escapeHtmlText(m.unit || '')})</span></span>
        </div>`).join('')}` : ''}
  `;
  document.body.appendChild(menu);

  const rect = ev.currentTarget.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = Math.min(Math.max(8, rect.right - mw), window.innerWidth - mw - 8);
  let top = rect.bottom + 4;
  if(top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 4);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';

  // 點選單以外的地方就收起來;延後一下才開始監聽,避免打開選單的這次點擊本身被當成「點了外面」。
  setTimeout(() => {
    function onOutside(e){
      if(menu.contains(e.target)) return;
      closeForecastUnitMenu();
      document.removeEventListener('mousedown', onOutside, true);
      document.removeEventListener('touchstart', onOutside, true);
    }
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('touchstart', onOutside, true);
  }, 0);
}

async function selectForecastUnit(anchorId, memberId){
  forecastUnitChoice[anchorId] = memberId;
  closeForecastUnitMenu();
  await saveForecastPrefs();
  renderForecastTable();
  onForecastQtyCommit(anchorId); // 切換後如果變成需要選「換算箱數依據」,馬上詢問
}

async function selectForecastBoxBasis(anchorId, memberId){
  forecastBoxBasis[anchorId] = memberId;
  closeForecastUnitMenu();
  await saveForecastPrefs();
  updateForecastSummary();
}

// 這個商品家族有多個可以當「一箱」的商品、又還沒選過用哪一個換算總箱數時,跳出視窗請使用者選一個。
function openForecastBoxBasisModal(anchorId){
  const p = products.find(x => x.id === anchorId);
  if(!p) return;
  const candidates = getForecastBoxCandidates(p);
  const unitProd = getForecastUnitProduct(p);
  const overlay = document.getElementById('forecastBoxBasisModalOverlay');
  document.getElementById('forecastBoxBasisModalDesc').textContent =
    tf('forecastBoxBasisModalDesc', { name: p.name, unit: unitProd.unit || '' });
  document.getElementById('forecastBoxBasisModalList').innerHTML = candidates.map(m => `
    <div class="fc-menu-item" style="border:1px solid var(--line);border-radius:3px;margin-bottom:8px;padding:10px 12px;" onclick="chooseForecastBoxBasisFromModal('${anchorId}','${m.id}')">
      ${escapeHtmlText(m.name)} <span style="color:var(--ink-soft);">(${escapeHtmlText(m.unit || '')})</span>
    </div>`).join('');
  overlay.style.display = 'flex';
}

function closeForecastBoxBasisModal(){
  document.getElementById('forecastBoxBasisModalOverlay').style.display = 'none';
}

async function chooseForecastBoxBasisFromModal(anchorId, memberId){
  forecastBoxBasis[anchorId] = memberId;
  closeForecastBoxBasisModal();
  await saveForecastPrefs();
  updateForecastSummary();
}

// 「庫存可撐」小視窗:桌面版滑鼠移過去就顯示、移開就收起來;手機版點一下顯示,之後只要做其他動作
// (滑動、點別的地方)就收起來。用事件代理綁在 document 上只需要綁一次,表格重畫幾次都繼續生效。
(function initForecastTip(){
  function getTip(){ return document.getElementById('forecastTip'); }
  function showTip(target){
    const tip = getTip();
    if(!tip || !target.dataset.tip) return;
    tip.textContent = target.dataset.tip;
    tip.style.display = 'block';
    const rect = target.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = rect.left + rect.width / 2 - tw / 2;
    left = Math.max(4, Math.min(left, window.innerWidth - tw - 4));
    let top = rect.top - th - 6;
    if(top < 4) top = rect.bottom + 6;
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
    target.classList.add('fc-tip-open');
  }
  function hideTip(){
    const tip = getTip();
    if(tip) tip.style.display = 'none';
    document.querySelectorAll('.fc-tip-open').forEach(el => el.classList.remove('fc-tip-open'));
  }
  const hoverCapable = window.matchMedia && window.matchMedia('(hover:hover)').matches;

  if(hoverCapable){
    document.addEventListener('mouseover', function(e){
      const el = e.target.closest && e.target.closest('.fc-remain-tip');
      if(el) showTip(el);
    });
    document.addEventListener('mouseout', function(e){
      const el = e.target.closest && e.target.closest('.fc-remain-tip');
      if(!el) return;
      const related = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.fc-remain-tip') : null;
      if(el !== related) hideTip();
    });
  } else {
    function armDismiss(){
      let dismissed = false;
      function dismissOnce(){
        if(dismissed) return;
        dismissed = true;
        hideTip();
        window.removeEventListener('scroll', dismissOnce, true);
        document.removeEventListener('touchstart', dismissOnce, true);
      }
      setTimeout(function(){
        window.addEventListener('scroll', dismissOnce, true);
        document.addEventListener('touchstart', dismissOnce, true);
      }, 250);
    }
    document.addEventListener('click', function(e){
      const el = e.target.closest && e.target.closest('.fc-remain-tip');
      if(!el) return;
      showTip(el);
      armDismiss();
    });
  }
})();


// ===== 進貨預估紀錄(儲存 / 載入 / 刪除) =====
// 一筆紀錄 = { id, name, savedAt, items: [{ anchorId, qty, unitId, boxBasisId }] }
// 存的是「當下畫面上列出的商品清單」跟每個商品的預計進貨數量(以及當時選的進貨單位)。
let forecastRecords = [];
let forecastRecordsLoadStarted = false;

async function loadForecastRecords(){
  try{
    const r = await dbGet('forecastRecords');
    if(r && r.value){
      const arr = JSON.parse(r.value);
      if(Array.isArray(arr)) forecastRecords = arr.filter(x => x && x.id && Array.isArray(x.items));
    }
  } catch(e){ /* 還沒存過 */ }
}

async function saveForecastRecords(){
  await dbSet('forecastRecords', JSON.stringify(forecastRecords));
}

function defaultForecastRecordName(){
  return `${t('subtabTxForecast')} ${formatOrderDateTime(new Date().toISOString())}`;
}

function openSaveForecastModal(){
  const msg = document.getElementById('forecastMsg');
  if(getForecastDisplayItems().length === 0){
    msg.className = 'msg error'; msg.textContent = t('errForecastNothingToSave'); return;
  }
  const loadedRec = forecastLoadedRecordId ? forecastRecords.find(r => r.id === forecastLoadedRecordId) : null;
  if(!loadedRec) forecastLoadedRecordId = null;
  document.getElementById('saveForecastNameInput').value = loadedRec ? loadedRec.name : defaultForecastRecordName();
  { const ss = document.getElementById('saveForecastSupplier');
    if(ss){
      const sups = (typeof purchaseSuppliers !== 'undefined' ? purchaseSuppliers : []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      saveForecastFillSuppliers((loadedRec && loadedRec.supplierId && sups.some(x => x.id === loadedRec.supplierId)) ? loadedRec.supplierId : '');
    } }
  document.getElementById('saveForecastModalMsg').textContent = '';
  document.getElementById('saveForecastModalOverlay').style.display = 'flex';
  setTimeout(() => { const i = document.getElementById('saveForecastNameInput'); if(i){ i.focus(); i.select(); } }, 50);
}
// 儲存預估表的進貨方下拉:最後一個選項可以直接新增進貨方,存好後自動選取
function saveForecastFillSuppliers(selectedId){
  const ss = document.getElementById('saveForecastSupplier'); if(!ss) return;
  const sups = (typeof purchaseSuppliers !== 'undefined' ? purchaseSuppliers : []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  ss.innerHTML = `<option value="">${t('optForecastNoSupplier')}</option>` + sups.map(x => `<option value="${escapeHtmlText(x.id)}">${escapeHtmlText(x.name || '')}</option>`).join('') + `<option value="__new__">${t('optForecastNewSupplier')}</option>`;
  ss.value = (selectedId && sups.some(x => x.id === selectedId)) ? selectedId : '';
}
let saveForecastPrevSupplier = '';
function onSaveForecastSupplierChange(ss){
  if(ss.value !== '__new__'){ saveForecastPrevSupplier = ss.value; return; }
  ss.value = saveForecastPrevSupplier || '';
  supplierEditOnSaved = s => { saveForecastFillSuppliers(s.id); saveForecastPrevSupplier = s.id; };
  openSupplierEditModal(null, '');
}
function closeSaveForecastModal(){
  document.getElementById('saveForecastModalOverlay').style.display = 'none';
}

async function confirmSaveForecast(){
  const modalMsg = document.getElementById('saveForecastModalMsg');
  const name = (document.getElementById('saveForecastNameInput').value || '').trim();
  if(!name){ modalMsg.className = 'msg error'; modalMsg.textContent = t('errForecastRecordNameRequired'); return; }
  const items = getForecastDisplayItems().map(p => {
    const qtyRaw = forecastQtyDraft[p.id];
    const qty = parseFloat(qtyRaw);
    return {
      anchorId: p.id,
      qty: isNaN(qty) ? '' : qty,
      unitId: getForecastUnitProduct(p).id,
      boxBasisId: forecastBoxBasis[p.id] || null
    };
  });
  const forecastSupplierSel = (() => {
    const v = ((document.getElementById('saveForecastSupplier') || {}).value || '');
    const sp = v ? (typeof purchaseSuppliers !== 'undefined' ? purchaseSuppliers : []).find(x => x.id === v) : null;
    return sp ? { id: sp.id, name: sp.name } : {};
  })();
  const prev = forecastRecords.slice();
  const wasLoadedId = forecastLoadedRecordId;
  // 同樣名稱的記錄只留最新一筆(取代舊的,已匯入進貨單的記錄不動);名稱不同才會多出一筆。
  // 載入的預估表預設帶原本的名稱(見 openSaveForecastModal),所以不改名直接儲存就是取代原本那筆。
  const sameNameCount = forecastRecords.filter(r => !r.converted && (r.name || '').trim() === name).length;
  forecastRecords = forecastRecords.filter(r => r.converted || (r.name || '').trim() !== name);
  forecastRecords.push({ id: 'fr_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, savedAt: new Date().toISOString(), items, note: (forecastNote || '').trim(), orderPlaced: !!forecastOrderPlaced, eta: forecastEta || undefined, supplierId: forecastSupplierSel.id || undefined, supplierName: forecastSupplierSel.name || undefined });
  try{ await saveForecastRecords(); }
  catch(e){
    console.error('儲存進貨預估紀錄失敗', e);
    forecastRecords = prev;
    modalMsg.className = 'msg error'; modalMsg.textContent = t('errSaveOrderFailed');
    return;
  }
  closeSaveForecastModal();
  const msg = document.getElementById('forecastMsg');
  {
    // 儲存後一律離開這份預估表:數量、附註清空,變成一份新的預估表(不管是載入的、取代同名記錄、或新存的)。
    forecastLoadedRecordId = null;
    forecastQtyDraft = {};
    forecastNote = '';
    forecastOrderPlaced = false;
    forecastManualIds = new Set();
    forecastEta = '';
    const etaEl1 = document.getElementById('forecastEtaInput'); if(etaEl1) etaEl1.value = '';
    const opChk1 = document.getElementById('forecastOrderPlacedChk'); if(opChk1) opChk1.checked = false;
    const noteEl = document.getElementById('forecastNoteInput'); if(noteEl) noteEl.value = '';
    renderForecastTable();
    if(document.getElementById('forecastRecordsPanel').style.display !== 'none') renderForecastRecords();
  }
  msg.className = 'msg ok';
  msg.textContent = tf('msgForecastSaved', { name });
}

// ----- Action(儲存預估表 / 預估表記錄 / 匯出預估表) -----
function openForecastActionModal(){
  const sel = document.getElementById('forecastActionSelect');
  sel.innerHTML = `
    <option value="save">${t('optForecastSave')}</option>
    <option value="records">${t('optForecastRecords')}</option>
    <option value="export">${t('optForecastExport')}</option>`;
  document.getElementById('forecastActionModalOverlay').style.display = 'flex';
}
function closeForecastActionModal(){
  document.getElementById('forecastActionModalOverlay').style.display = 'none';
}
function confirmForecastActionModal(){
  const v = document.getElementById('forecastActionSelect').value;
  closeForecastActionModal();
  if(v === 'save') openSaveForecastModal();
  else if(v === 'records') toggleForecastRecordsPanel(true);
  else if(v === 'export') exportForecastSheet();
}

// ----- 預估表記錄「載入」(預估表 / 進貨) -----
let forecastLoadModalRecordId = null;
function openForecastLoadModal(id){
  const rec = forecastRecords.find(r => r.id === id);
  if(!rec) return;
  forecastLoadModalRecordId = id;
  document.getElementById('forecastLoadModalTitle').textContent = rec.name;
  document.getElementById('forecastLoadSelect').innerHTML = `
    <option value="forecast">${t('optLoadAsForecast')}</option>
    <option value="purchase">${t('optLoadAsPurchase')}</option>`;
  document.getElementById('forecastLoadModalOverlay').style.display = 'flex';
}
function closeForecastLoadModal(){
  document.getElementById('forecastLoadModalOverlay').style.display = 'none';
}
function confirmForecastLoadModal(){
  const v = document.getElementById('forecastLoadSelect').value;
  const id = forecastLoadModalRecordId;
  closeForecastLoadModal();
  if(v === 'purchase') loadForecastRecordToPurchase(id);
  else loadForecastRecord(id);
}

function toggleForecastRecordsPanel(forceOpen){
  const panel = document.getElementById('forecastRecordsPanel');
  if(!panel) return;
  if(panel.style.display === 'none' || forceOpen === true){
    panel.style.display = 'block';
    loadForecastRecords().then(renderForecastRecords);
    if(typeof ppOn === 'function' && ppOn()) ppLoad().then(renderForecastRecords);
  } else {
    panel.style.display = 'none';
  }
}

// 預估表記錄狀態:converted(已匯入進貨單並提交)> ordered(已訂貨)> draft
function forecastRecordStatus(r){
  if(r.converted) return 'converted';
  return r.orderPlaced ? 'ordered' : 'draft';
}
function forecastStatusLabel(st){
  return st === 'converted' ? t('forecastStatusConverted') : (st === 'ordered' ? t('forecastStatusOrdered') : t('forecastStatusDraft'));
}
function showForecastRecordNote(id){
  const r = forecastRecords.find(x => x.id === id);
  if(r && r.note) showInfoModal(r.note);
}
// 預估表記錄清單的表格:預估表頁面(includeConverted=false,已匯入進貨單的不列)跟歷史紀錄(全部都列)共用。
// 點一列展開商品明細(數量、單位、附註,已匯入進貨單的還會顯示對應的進貨單)。
let forecastExpandedRecordIds = new Set();
function toggleForecastRecordExpand(id){
  if(forecastExpandedRecordIds.has(id)) forecastExpandedRecordIds.delete(id); else forecastExpandedRecordIds.add(id);
  if(forecastRecords.find(r => r.id === id && r.purchaseId) && typeof ensurePurchasesLoaded === 'function'){
    ensurePurchasesLoaded().then(renderForecastRecords);
  }
  renderForecastRecords();
}
function forecastRecordDetailHtml(r){
  const rows = (r.items || []).filter(it => Number(it.qty) > 0).map(it => {
    const prod = products.find(p => p.id === it.unitId) || products.find(p => p.id === it.anchorId);
    return `<tr><td class="row-name">${escapeHtmlText(prod ? prod.name : '?')}</td><td class="num">${Number(it.qty)}</td><td>${escapeHtmlText(prod ? (prod.unit || '') : '')}</td></tr>`;
  }).join('');
  let link = '';
  if(r.converted){
    const pur = r.purchaseId && typeof purchases !== 'undefined' ? purchases.find(p => p.id === r.purchaseId) : null;
    const parts = [];
    if(r.convertedAt) parts.push(formatOrderDateTime(r.convertedAt));
    if(pur){ parts.push(pur.date || ''); if(pur.partyName) parts.push(pur.partyName); if(pur.invoiceNo) parts.push('#' + pur.invoiceNo); }
    link = `<div style="margin:6px 0;font-size:12.5px;color:var(--safe);">${t('forecastLinkedPurchase')}: ${escapeHtmlText(parts.filter(Boolean).join(' · ') || (r.purchaseId ? t('forecastLinkedPurchaseUnknown') : '—'))}</div>`;
  }
  return `<div style="padding:6px 4px 10px;">
    ${link}
    ${r.supplierName ? `<div style="margin:6px 0;font-size:12.5px;color:var(--ink-soft);">${t('fieldForecastSupplier')}: ${escapeHtmlText(r.supplierName)}</div>` : ''}
    ${r.note ? `<div style="margin:6px 0;font-size:12.5px;color:var(--ink-soft);">${t('fieldForecastNote')}: ${escapeHtmlText(r.note)}</div>` : ''}
    ${rows ? `<table class="stock-table"><thead><tr><th>${t('colProductName')}</th><th class="num">${t('colForecastQtyExport')}</th><th>${t('colUnit')}</th></tr></thead><tbody>${rows}</tbody></table>` : `<div class="empty-note">${t('forecastRecordNoQtyItems')}</div>`}
  </div>`;
}
function forecastRecordsTableHtml(includeConverted){
  const list = forecastRecords.filter(r => includeConverted || !r.converted);
  if(list.length === 0) return `<div class="empty-note">${t('noForecastRecordsYet')}</div>`;
  const sorted = list.slice().sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
  return `
    <table class="stock-table">
      <thead><tr>
        <th>${t('fieldForecastRecordName')}</th>
        <th>${t('colForecastRecordSavedAt')}</th>
        <th>${t('colForecastRecordItems')}</th>
        <th>${t('colForecastRecordStatus')}</th>
        <th></th>
      </tr></thead>
      <tbody>
        ${sorted.map(r => {
          const withQty = r.items.filter(it => it.qty !== '' && it.qty != null && Number(it.qty) > 0).length;
          const st = forecastRecordStatus(r);
          const stColor = st === 'converted' ? 'var(--safe)' : (st === 'ordered' ? 'var(--warn)' : 'var(--ink-soft)');
          const open = forecastExpandedRecordIds.has(r.id);
          const acts = st === 'converted'
            ? `<span class="del-link" title="${t('btnDeleteRecord')}" onclick="deleteForecastRecord('${r.id}')">✕</span>`
            : `<span class="del-link" style="color:var(--ink);" onclick="loadForecastRecord('${r.id}')">${t('btnLoadForecastRecord')}</span>
               <span class="del-link" style="margin-left:10px;" title="${t('btnDeleteRecord')}" onclick="deleteForecastRecord('${r.id}')">✕</span>
               <span class="del-link" style="margin-left:10px;color:var(--ink);" onclick="loadForecastRecordToPurchase('${r.id}')">${t('btnLoadPurchaseRecord')}</span>
               ${(typeof ppOn === 'function' && ppOn()) ? `<span class="del-link" style="margin-left:10px;color:var(--ink);" onclick="ppOpenForm('', '${r.id}')">${t('ppBtnRegister')}</span>` : ''}`;
          return `<tr style="cursor:pointer;" onclick="toggleForecastRecordExpand('${r.id}')">
            <td class="row-name"><span style="display:inline-block;width:14px;">${open ? '▾' : '▸'}</span>${escapeHtmlText(r.name)}${r.note ? ` <span class="del-link" style="margin-left:4px;" title="${t('fieldForecastNote')}" onclick="event.stopPropagation();showForecastRecordNote('${r.id}')">📝</span>` : ''}</td>
            <td>${escapeHtmlText(formatOrderDateTime(r.savedAt))}</td>
            <td>${tf('forecastRecordItemsCount', { q: withQty })}</td>
            <td style="color:${stColor};font-weight:600;white-space:nowrap;">${forecastStatusLabel(st)}${st === 'ordered' ? `<div style="font-size:11px;font-weight:400;color:${r.eta ? 'var(--ink-soft)' : 'var(--warn)'};">${r.eta ? tf('forecastEtaTag', { d: forecastFmtDate(r.eta) }) : t('forecastEtaNone')}</div>` : ''}${(typeof ppOn === 'function' && ppOn() && ppForRecord(r.id).length) ? `<div style="font-size:11px;color:var(--ink-soft);font-weight:400;">${tf('ppPaidTag', { a: ppM(ppPaidForRecord(r.id)) })}</div>` : ''}</td>
            <td class="fc-rec-acts" style="white-space:nowrap;text-align:right;" onclick="event.stopPropagation()">${acts}</td>
          </tr>${open ? `<tr><td colspan="5" style="background:var(--bg,#faf7f0);">${forecastRecordDetailHtml(r)}</td></tr>` : ''}`;
        }).join('')}
      </tbody>
    </table>`;
}

function renderForecastRecords(){
  const box = document.getElementById('forecastRecordsContainer');
  if(box) box.innerHTML = forecastRecordsTableHtml(false);
  renderLogForecastRecords();
}
function renderLogForecastRecords(){
  const box = document.getElementById('logForecastRecordsContainer');
  if(box) box.innerHTML = forecastRecordsTableHtml(true);
}
// 從歷史紀錄「匯入預估」:先跳到預估表頁面再載入。
function openForecastRecordFromHistory(id){
  switchTab('tab-warehouse-admin');
  switchWarehouseAdminSubTab('subtab-tx-forecast');
  loadForecastRecord(id);
}

// 載入:把進貨預估頁面換成這份紀錄的內容——篩選全部清掉、商品清單剛好是紀錄裡的商品(已經不存在的商品略過)、
// 預計進貨數量跟當時的進貨單位一起帶回來。
async function loadForecastRecord(id){
  const rec = forecastRecords.find(r => r.id === id);
  if(!rec) return;
  const fpage = document.getElementById('subtab-tx-forecast');
  if(fpage && fpage.offsetParent === null){ switchTab('tab-warehouse-admin'); switchWarehouseAdminSubTab('subtab-tx-forecast'); }
  const recMsg = null;
  forecastLoadedRecordId = rec.id;
  forecastNote = rec.note || '';
  forecastOrderPlaced = !!rec.orderPlaced;
  forecastManualIds = new Set();
  forecastEta = rec.eta || '';
  const etaEl0 = document.getElementById('forecastEtaInput'); if(etaEl0) etaEl0.value = forecastEta;
  const opChk0 = document.getElementById('forecastOrderPlacedChk'); if(opChk0) opChk0.checked = forecastOrderPlaced;
  const noteEl0 = document.getElementById('forecastNoteInput'); if(noteEl0) noteEl0.value = forecastNote;
  const valid = rec.items.filter(it => products.some(p => p.id === it.anchorId && !p.parentId));
  const skipped = rec.items.length - valid.length;

  const modeEl = document.getElementById('forecastFilterMode');
  if(modeEl) modeEl.value = '';
  ['forecastPartyFilter', 'forecastQuickListFilter'].forEach(sid => { const el = document.getElementById(sid); if(el){ el.value = ''; el.style.display = 'none'; } });
  const catEl = document.getElementById('forecastCategoryFilter');
  if(catEl) catEl.value = '';

  const keep = new Set(valid.map(it => it.anchorId));
  forecastAddedIds = new Set(keep);
  // 沒有任何篩選時畫面預設列出的商品(不含隱藏),凡是不在這份紀錄裡的都標記成「已刪除」
  forecastRemovedIds = new Set(getForecastBaseItems().filter(p => !keep.has(p.id)).map(p => p.id));

  forecastQtyDraft = {};
  valid.forEach(it => {
    if(it.qty !== '' && it.qty != null) forecastQtyDraft[it.anchorId] = String(it.qty);
    if(it.unitId && products.some(p => p.id === it.unitId)) forecastUnitChoice[it.anchorId] = it.unitId;
    if(it.boxBasisId && products.some(p => p.id === it.boxBasisId)) forecastBoxBasis[it.anchorId] = it.boxBasisId;
  });
  await saveForecastPrefs();

  const recPanel = document.getElementById('forecastRecordsPanel');
  if(recPanel) recPanel.style.display = 'none';
  if(document.getElementById('forecastAddPanel').style.display !== 'none') refreshProductPicker('fc');
  renderForecastTable();
  const fmsg = document.getElementById('forecastMsg');
  if(fmsg){
    fmsg.className = 'msg ok';
    fmsg.textContent = tf('msgForecastLoaded', { name: rec.name }) + (skipped > 0 ? ' ' + tn('noteForecastRecordSkipped', skipped) : '');
  }
  if(recMsg) recMsg.textContent = '';
}

// 載入進貨:跳到「登記進出貨 → 進貨」,把預估表裡有填數量的商品跟數量帶進清單。
// 每個品項記住來源預估表 id(forecastRecordId),進貨提交成功之後會把那筆預估表記錄刪除;
// 之後掃描收據時,系統會拿掃到的內容跟這些載入的品項比對(見 receipt-scan.js reconcileForecastScan)。
function loadForecastRecordToPurchase(id){
  const rec = forecastRecords.find(r => r.id === id);
  if(!rec) return;
  const lines = [];
  rec.items.forEach(it => {
    const qty = Number(it.qty);
    if(!(qty > 0)) return;
    const prod = products.find(p => p.id === (it.unitId || it.anchorId)) || products.find(p => p.id === it.anchorId);
    if(!prod) return;
    lines.push({ prod, qty });
  });
  const msg = document.getElementById('forecastMsg');
  if(lines.length === 0){ msg.className = 'msg error'; msg.textContent = t('errForecastNoQtyToPurchase'); return; }
  const doLoad = () => {
    switchTab('tab-warehouse-ops');
    switchWarehouseOpsSubTab('subtab-tx-register');
    setTxType('in');
    txBatchItems = []; txNsItems = [];
    if(rec.supplierId && (typeof purchaseSuppliers !== 'undefined') && purchaseSuppliers.some(x => x.id === rec.supplierId)){
      const hs = document.getElementById('txPartyHistorySelect');
      if(hs){ hs.value = rec.supplierId; if(typeof onTxPartyHistorySelectChange === 'function') onTxPartyHistorySelectChange(rec.supplierId); }
    }
    lines.forEach(({ prod, qty }) => {
      const ex = txBatchItems.find(x => x.productId === prod.id && !x.expiry);
      if(ex){ ex.qty += qty; return; }
      txBatchItems.push({ batchItemId: genId(), productId: prod.id, sku: prod.sku || '', name: prod.name, unit: prod.unit, qty, fromForecast: true, forecastRecordId: rec.id, forecastRecordName: rec.name });
    });
    renderTxBatchList();
    const tm = document.getElementById('txMsg');
    if(tm){ tm.className = 'msg ok'; tm.textContent = tf('msgForecastLoadedToPurchase', { name: rec.name, n: txBatchItems.length }); }
  };
  if(typeof txBatchItems !== 'undefined' && txBatchItems.length > 0){
    showConfirmModal(t('confirmReplaceBatchWithForecast'), doLoad);
  } else doLoad();
}

async function deleteForecastRecord(id){
  const rec = forecastRecords.find(r => r.id === id);
  if(!rec) return;
  // 這張預估單如果有連結預付款:提醒刪除後預付款會保留成未抵扣餘額(預付款頁面會標示「預估單已刪除」)
  let confirmText = tf('confirmDeleteForecastRecord', { name: rec.name });
  try{
    if(typeof ppOn === 'function' && ppOn()){
      if(typeof ppLoaded !== 'undefined' && !ppLoaded && typeof ppLoad === 'function') await ppLoad();
      const pps = (typeof ppForRecord === 'function') ? ppForRecord(id) : [];
      if(pps.length){
        const paid = pps.reduce((a, r) => a + Number(r.amount), 0);
        const bal = pps.reduce((a, r) => a + ppBalanceOf(r), 0);
        confirmText += '\n\n' + tf('confirmDeleteForecastWithPrepay', { paid: ppM(paid), bal: ppM(bal) });
      }
    }
  }catch(e){ console.warn('讀取預付款失敗', e); }
  showConfirmModal(confirmText, async () => {
    const prev = forecastRecords.slice();
    forecastRecords = forecastRecords.filter(r => r.id !== id);
    if(forecastLoadedRecordId === id) forecastLoadedRecordId = null;
    const recMsg = document.getElementById('forecastMsg');
    try{ await saveForecastRecords(); }
    catch(e){
      console.error('刪除進貨預估紀錄失敗', e);
      forecastRecords = prev;
      if(recMsg){ recMsg.className = 'msg error'; recMsg.textContent = t('errSaveOrderFailed'); }
      return;
    }
    renderForecastRecords();
    if(recMsg){ recMsg.className = 'msg ok'; recMsg.textContent = tf('msgForecastRecordDeleted', { name: rec.name }); }
  });
}


// 進貨提交成功後,把來源預估表記錄標記成「已匯入進貨單」(Converted to PO):預估表頁面不再列出,
// 庫存總覽的「包含進貨預估」也不再計入,但歷史紀錄的「進貨預估紀錄」會保留。
async function removeForecastRecordsAfterPurchase(ids, purchaseId){
  const set = new Set(ids.filter(Boolean));
  if(set.size === 0) return;
  await loadForecastRecords();
  const prev = forecastRecords.map(r => ({ ...r }));
  let changed = false;
  forecastRecords.forEach(r => { if(set.has(r.id) && !r.converted){ r.converted = true; r.convertedAt = new Date().toISOString(); if(purchaseId) r.purchaseId = purchaseId; changed = true; } });
  if(!changed) return;
  if(set.has(forecastLoadedRecordId)) forecastLoadedRecordId = null;
  try{ await saveForecastRecords(); }
  catch(e){ console.error('更新預估表記錄狀態失敗', e); forecastRecords = prev; return; }
  const panel = document.getElementById('forecastRecordsPanel');
  if(panel && panel.style.display !== 'none') renderForecastRecords();
}

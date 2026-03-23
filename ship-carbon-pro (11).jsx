import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Ship, TrendingDown, TrendingUp, DollarSign, Activity, PieChart, Plus, Trash2, X, RefreshCw, Zap, Target, Anchor, AlertCircle, FileText, Printer, Leaf, ChevronDown, ChevronUp, LogOut, Shield, Search, CheckCircle, Link, Download, Key, Eye } from 'lucide-react';
import { PieChart as RechartsPie, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Area, AreaChart } from 'recharts';

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 1 — STORAGE HELPER
   ═══════════════════════════════════════════════════════════════════ */
const store = {
  async get(key, shared = false) {
    try { const r = await window.storage.get(key, shared); return r ? JSON.parse(r.value) : null; } catch { return null; }
  },
  async set(key, value, shared = false) {
    try { await window.storage.set(key, JSON.stringify(value), shared); } catch(e) { console.error('store.set:', e); }
  },
  async del(key, shared = false) {
    try { await window.storage.delete(key, shared); } catch {}
  },
  async list(prefix, shared = false) {
    try { const r = await window.storage.list(prefix, shared); return r?.keys || []; } catch { return []; }
  },
};

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 2 — KRİPTOGRAFİ (PIN hash + Hash Zinciri)
   ═══════════════════════════════════════════════════════════════════ */
const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

const hashPin = async (pin) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pin + 'shipcarbon_salt_2025'));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
};

const computeHash = async (data, prevHash, seq, ts) => {
  const payload = JSON.stringify({ data: sortedStr(data), prevHash, seq, ts });
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload + 'shipcarbon_chain_2025'));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
};

const sortedStr = (obj) => {
  if (obj === null || typeof obj !== 'object') return String(obj ?? '');
  if (Array.isArray(obj)) return '[' + obj.map(sortedStr).join(',') + ']';
  return JSON.stringify(Object.keys(obj).sort().reduce((a, k) => { a[k] = sortedStr(obj[k]); return a; }, {}));
};

const buildChainEntry = async (recordData, companyId, table) => {
  const existing = await store.get(`chain:${companyId}:${table}`) || [];
  const prev = existing.length > 0 ? existing[existing.length - 1] : null;
  const prevHash = prev ? prev.entryHash : GENESIS_HASH;
  const seq = existing.length + 1;
  const ts = new Date().toISOString();
  const entryHash = await computeHash(recordData, prevHash, seq, ts);
  return { entryHash, prevHash, seq, ts };
};

const saveChainEntry = async (companyId, table, entry) => {
  const existing = await store.get(`chain:${companyId}:${table}`) || [];
  existing.push(entry);
  await store.set(`chain:${companyId}:${table}`, existing.slice(-500));
};

const verifyChain = async (companyId, table, records) => {
  const chain = await store.get(`chain:${companyId}:${table}`) || [];
  if (chain.length === 0) return { valid: true, total: 0, brokenAt: null };
  let expectedPrev = GENESIS_HASH;
  for (const entry of chain) {
    if (entry.prevHash !== expectedPrev) {
      return { valid: false, total: chain.length, brokenAt: { seq: entry.seq, reason: 'prev_hash uyumsuzluğu' } };
    }
    expectedPrev = entry.entryHash;
  }
  return { valid: true, total: chain.length, brokenAt: null };
};

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 3 — ROLLER (RBAC)
   ═══════════════════════════════════════════════════════════════════ */
const ROLES = {
  officer:       { label: 'Gemi Subayı',      badge: '⚓', can: ['create_voyage','view_dashboard','view_fleet'], color: 'blue' },
  superintendent:{ label: 'Süpervizör',        badge: '🏢', can: ['create_voyage','delete_voyage','create_ship','view_dashboard','view_fleet','view_whatif','view_report','export_report','view_audit','edit_settings','upload_bdn','verify_bdn','create_verifier'], color: 'cyan' },
  auditor:       { label: 'Doğrulayıcı',       badge: '🔍', can: ['view_dashboard','view_fleet','view_report','export_report','view_audit'], color: 'purple', readOnly: true },
  company_admin: { label: 'Şirket Yöneticisi', badge: '👑', can: ['all'], color: 'amber' },
};
const ROLE_OPTIONS = [
  { value: 'officer',        label: '⚓ Gemi Subayı' },
  { value: 'superintendent', label: '🏢 Süpervizör' },
  { value: 'auditor',        label: '🔍 Doğrulayıcı' },
  { value: 'company_admin',  label: '👑 Şirket Yöneticisi' },
];

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 4 — SABİTLER & HESAPLAMA FONKSİYONLARI
   ═══════════════════════════════════════════════════════════════════ */
const SHIP_PROFILES = {
  'Bulk Carrier': { dailyFuel: 28, defaultSpeed: 13.5, refDWT: 58000 },
  'Tanker':       { dailyFuel: 40, defaultSpeed: 14.0, refDWT: 80000 },
  'Container':    { dailyFuel: 115, defaultSpeed: 17.0, refDWT: 50000 },
  'Ro-Ro':        { dailyFuel: 50, defaultSpeed: 16.0, refDWT: 12000 },
  'LPG':          { dailyFuel: 35, defaultSpeed: 15.0, refDWT: 45000 },
  'LNG':          { dailyFuel: 65, defaultSpeed: 19.0, refDWT: 70000 },
};
const FUEL_EMISSION_FACTORS = { 'HFO': 3.114, 'VLSFO': 3.151, 'MGO': 3.206, 'LNG': 2.750, 'Methanol': 1.375 };
const FUEL_GHG_FACTORS = {
  'HFO':      { co2: 3.114, ch4: 0.00005, n2o: 0.00018 },
  'VLSFO':    { co2: 3.151, ch4: 0.00005, n2o: 0.00018 },
  'MGO':      { co2: 3.206, ch4: 0.00005, n2o: 0.00018 },
  'LNG':      { co2: 2.750, ch4: 0.00000, n2o: 0.00011 },
  'Methanol': { co2: 1.375, ch4: 0.00005, n2o: 0.00018 },
};
const ROUTE_ETS_RATES = { 'AB içi': 1.00, 'Yarı AB': 0.50, 'AB dışı': 0.00 };
const ETS_PHASE_IN = { 2023: 0.00, 2024: 0.40, 2025: 0.70, 2026: 1.00 };
// EU ETS: AR5 GWP — Delegated Regulation (EU) 2020/1044
const ETS_GWP = { CO2: 1, CH4: 28, N2O: 265 };
const getEtsPhaseIn = (dateStr) => {
  const y = parseInt((dateStr || '').substring(0, 4)) || new Date().getFullYear();
  if (y < 2024) return 0.00;
  return ETS_PHASE_IN[y] !== undefined ? ETS_PHASE_IN[y] : 1.00;
};
const FUELEU_GWP_SETS = {
  AR4: { CO2: 1, CH4: 25, N2O: 298, label: 'AR4 — Geçerli (FuelEU Annex II)', source: 'Regulation (EU) 2023/1805, Annex II', status: 'current' },
  AR5: { CO2: 1, CH4: 28, N2O: 265, label: 'AR5 — EU ETS / MRV Geçerli', source: 'Delegated Reg. (EU) 2020/1044', status: 'current' },
};
const FUELEU_GWP_DEFAULT = 'AR4';
const FUELEU_TARGETS = { 2025: { reduction: 0.02, limit: 91.16*0.98 }, 2030: { reduction: 0.06, limit: 91.16*0.94 }, 2035: { reduction: 0.145, limit: 91.16*0.855 }, 2040: { reduction: 0.31, limit: 91.16*0.69 }, 2045: { reduction: 0.62, limit: 91.16*0.38 }, 2050: { reduction: 0.80, limit: 91.16*0.20 } };
const FUELEU_VLSFO_LCV_PER_TON = 41000;
const FUELEU_PENALTY_PER_TON_VLSFO = 2400;
const FUELEU_FACTORS = {
  'HFO':      { name:'HFO (Grades RME–RMK)', lcv:0.0405, wtT:13.5, cfCO2:3.114, cfCH4:0.00005, cfN2O:0.00018, cslip:0.0 },
  'VLSFO':    { name:'LFO / VLSFO (Grades RMA–RMD)', lcv:0.0410, wtT:13.2, cfCO2:3.151, cfCH4:0.00005, cfN2O:0.00018, cslip:0.0 },
  'MGO':      { name:'MDO / MGO (Grades DMX–DMB)', lcv:0.0427, wtT:14.4, cfCO2:3.206, cfCH4:0.00005, cfN2O:0.00018, cslip:0.0 },
  'LNG':      { name:'LNG — Otto Dual Fuel Medium Speed', lcv:0.0491, wtT:18.5, cfCO2:2.750, cfCH4:0.00000, cfN2O:0.00011, cslip:0.031 },
  'Methanol': { name:'Fossil Methanol', lcv:0.0199, wtT:31.3, cfCO2:1.375, cfCH4:0.00005, cfN2O:0.00018, cslip:0.0 },
};
const FUELEU_SCOPE_RATES = { 'AB içi': 1.00, 'Yarı AB': 0.50, 'AB dışı': 0.00 };
const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8'];
const CII_REF_LINES = { 'Bulk Carrier': { a:4745, c:0.622, d:[0.86,0.94,1.06,1.18] }, 'Tanker': { a:5247, c:0.610, d:[0.82,0.93,1.08,1.28] }, 'Container': { a:1984, c:0.489, d:[0.83,0.94,1.07,1.19] }, 'Ro-Ro': { a:5739, c:0.631, d:[0.86,0.94,1.06,1.16] }, 'LPG': { a:8104, c:0.639, d:[0.85,0.95,1.06,1.25] }, 'LNG': { a:14405, c:0.718, d:[0.81,0.91,1.12,1.44] } };
const CII_REDUCTION_Z = { 2023:5, 2024:7, 2025:9, 2026:11, 2027:13.625, 2028:16.250, 2029:18.875, 2030:21.500 };
const getZFactor = (year) => { const y = parseInt(year) || new Date().getFullYear(); return CII_REDUCTION_Z[y] !== undefined ? CII_REDUCTION_Z[y] : null; };
const getCIIGrade = (attainedCII, dwt, shipType, year) => {
  const params = CII_REF_LINES[shipType];
  if (!params || !dwt || !attainedCII || attainedCII <= 0) return { grade: '-', label: '⚠️ Veri Eksik', required: 0, boundaries: null, disclaimer: false };
  const z = getZFactor(year);
  if (z === null) return { grade: '?', label: '⚠️ 2031+ IMO faktör yok', required: 0, boundaries: null, disclaimer: true };
  const ciiRef = params.a * Math.pow(parseFloat(dwt), -params.c);
  const ciiRequired = ciiRef * (1 - z / 100);
  const bounds = { A: ciiRequired*params.d[0], B: ciiRequired*params.d[1], C: ciiRequired*params.d[2], D: ciiRequired*params.d[3] };
  let grade, label;
  if (attainedCII <= bounds.A) { grade='A'; label='A - Mükemmel'; }
  else if (attainedCII <= bounds.B) { grade='B'; label='B - İyi'; }
  else if (attainedCII <= bounds.C) { grade='C'; label='C - Hedef'; }
  else if (attainedCII <= bounds.D) { grade='D'; label='D - Riskli'; }
  else { grade='E'; label='E - Kritik'; }
  return { grade, label, required: ciiRequired, boundaries: bounds, disclaimer: false };
};
const getComplianceScope = (ship) => { const gt = ship?.grossTonnage || 0; return { cii: gt>=5000, euEts: gt>=5000, fuelEU: gt>=5000, gt }; };
const validateIMO = (imo) => {
  if (!imo) return { valid: true, msg: '' };
  const digits = String(imo).replace(/\D/g, '');
  if (digits.length !== 7) return { valid: false, msg: '7 hane olmalıdır' };
  if (digits[0] === '0') return { valid: false, msg: 'İlk hane 0 olamaz' };
  const weights = [7,6,5,4,3,2];
  const sum = weights.reduce((acc,w,i) => acc + w*parseInt(digits[i]), 0);
  const check = sum % 10;
  if (check !== parseInt(digits[6])) return { valid: false, msg: `Kontrol rakamı hatalı. Beklenen: ${check}` };
  return { valid: true, msg: '' };
};
const calcWtWIntensity = (fuelType, gwpVersion) => {
  const f = FUELEU_FACTORS[fuelType]; if (!f) return 0;
  const gwp = FUELEU_GWP_SETS[gwpVersion||FUELEU_GWP_DEFAULT];
  const combustion = (1-f.cslip)*(f.cfCO2*gwp.CO2+f.cfCH4*gwp.CH4+f.cfN2O*gwp.N2O);
  const slip = f.cslip*gwp.CH4;
  return f.wtT + (combustion+slip)/f.lcv;
};
const getFuelEUTarget = (year) => {
  const y = parseInt(year)||2025;
  if(y>=2050) return FUELEU_TARGETS[2050]; if(y>=2045) return FUELEU_TARGETS[2045];
  if(y>=2040) return FUELEU_TARGETS[2040]; if(y>=2035) return FUELEU_TARGETS[2035];
  if(y>=2030) return FUELEU_TARGETS[2030]; return FUELEU_TARGETS[2025];
};
const calculateFuelEUCompliance = (voyages, ship, reportYear, gwpVersion) => {
  if (!voyages || voyages.length === 0) return null;
  const scope = getComplianceScope(ship); if (!scope.fuelEU) return null;
  const target = getFuelEUTarget(reportYear);
  const gwp = FUELEU_GWP_SETS[gwpVersion||FUELEU_GWP_DEFAULT];
  const fuelAgg = {}; let totalEnergyInScope=0, totalWtTEmissions=0, totalTtWEmissions=0;
  voyages.forEach(v => {
    const fuelMass = (parseFloat(v.fuelAmount)||0) + (parseFloat(v.portFuelAmount)||0);
    const fuelMassGrams = fuelMass*1000000; const fType = v.fuelType||'HFO'; const f = FUELEU_FACTORS[fType];
    if (!f || fuelMass===0) return; const scopeRate = FUELEU_SCOPE_RATES[v.routeType]||0; if (scopeRate===0) return;
    const inScopeMassGrams = fuelMassGrams*scopeRate; const inScopeMassTons = fuelMass*scopeRate;
    const energyMJ = inScopeMassGrams*f.lcv; const wtTEmissions = energyMJ*f.wtT;
    const combustionPerGram = (1-f.cslip)*(f.cfCO2*gwp.CO2+f.cfCH4*gwp.CH4+f.cfN2O*gwp.N2O);
    const slipPerGram = f.cslip*gwp.CH4; const ttWEmissions = inScopeMassGrams*(combustionPerGram+slipPerGram);
    totalEnergyInScope += energyMJ; totalWtTEmissions += wtTEmissions; totalTtWEmissions += ttWEmissions;
    if (!fuelAgg[fType]) fuelAgg[fType] = { massTons:0, energyMJ:0, wtT:0, ttW:0, wtw: calcWtWIntensity(fType,gwpVersion) };
    fuelAgg[fType].massTons += inScopeMassTons; fuelAgg[fType].energyMJ += energyMJ; fuelAgg[fType].wtT += wtTEmissions; fuelAgg[fType].ttW += ttWEmissions;
  });
  if (totalEnergyInScope===0) return null;
  const ghgIntensity = (totalWtTEmissions+totalTtWEmissions)/totalEnergyInScope;
  const complianceBalance = (target.limit-ghgIntensity)*totalEnergyInScope;
  const complianceBalanceTons = complianceBalance/1000000;
  let penalty=0, nonCompliantVLSFOTons=0;
  if (complianceBalance < 0) {
    const nonCompliantEnergyMJ = Math.abs(complianceBalance)/target.limit;
    nonCompliantVLSFOTons = nonCompliantEnergyMJ/FUELEU_VLSFO_LCV_PER_TON;
    penalty = nonCompliantVLSFOTons*FUELEU_PENALTY_PER_TON_VLSFO;
  }
  return { target, fuelAgg, totalEnergyInScope, totalWtTEmissions, totalTtWEmissions, ghgIntensity, complianceBalance, complianceBalanceTons, isCompliant: complianceBalance>=0, nonCompliantVLSFOTons, penalty, reportYear };
};
const getGradeColor = (grade) => ({ A:'#16a34a', B:'#2563eb', C:'#ca8a04', D:'#ea580c', E:'#dc2626' }[grade] || '#6b7280');
const REF_LCV = FUELEU_FACTORS['HFO'].lcv;
const calculateFuelAmount = (distance, dwt, shipType, fuelType, customDailyFuel, speedOverride) => {
  const d = parseFloat(distance)||0; const w = parseFloat(dwt)||0; const profile = SHIP_PROFILES[shipType]; if (!d||!profile) return 0;
  const daily = parseFloat(customDailyFuel)||profile.dailyFuel; const speed = parseFloat(speedOverride)||profile.defaultSpeed; const effectiveFuelPerNm = daily/(speed*24);
  const dwtFactor = (w>0&&profile.refDWT>0)?Math.pow(w/profile.refDWT,2/3):1;
  const fuelLCV = (FUELEU_FACTORS[fuelType]||FUELEU_FACTORS['HFO']).lcv;
  return effectiveFuelPerNm*dwtFactor*(REF_LCV/fuelLCV)*d;
};
const calculateVoyageEmissions = (voyage, ship, carbonPrice) => {
  const distance = parseFloat(voyage.distance)||0; const fuel = parseFloat(voyage.fuelAmount)||0;
  const voyageYear = parseInt(voyage.date?.substring(0,4))||2024;
  const factors = FUEL_GHG_FACTORS[voyage.fuelType]||FUEL_GHG_FACTORS['HFO']; const totalCO2 = fuel*factors.co2;
  let totalCO2eq = totalCO2;
  if (voyageYear>=2026) { totalCO2eq = totalCO2 + fuel*factors.ch4*ETS_GWP.CH4 + fuel*factors.n2o*ETS_GWP.N2O; }
  const routeRate = ROUTE_ETS_RATES[voyage.routeType]||0; const phaseIn = getEtsPhaseIn(voyage.date);
  const scope = getComplianceScope(ship);
  const liableEmission = scope.euEts ? (totalCO2eq*routeRate*phaseIn) : 0;
  const carbonCost = liableEmission*(carbonPrice||84);
  const capDWT = ship?.capacityDWT||parseFloat(voyage.dwt)||0;
  // IMO MEPC.352(78) CII düzeltme faktörleri
  const fcVoyageDeduction = (parseFloat(voyage.fcVoyageDeduction)||0) * factors.co2 * 1000000; // ton→gCO2
  const fcBoiler = (parseFloat(voyage.fcBoiler)||0) * factors.co2 * 1000000;
  const fcOthers = (parseFloat(voyage.fcOthers)||0) * factors.co2 * 1000000;
  const fcElectrical = (parseFloat(voyage.fcElectrical)||0) * 1000000; // zaten CO2 ton cinsinden
  const correctedCO2g = totalCO2*1000000 - fcVoyageDeduction - fcBoiler - fcOthers - fcElectrical;
  const fi = (voyage.stsSts && ship?.type==='Tanker') ? 0.97 : 1.0; // STS düzeltme
  const contributingAER = (capDWT&&distance&&fi) ? Math.max(0, correctedCO2g)/(fi*capDWT*distance) : 0;
  let riskStatus = '⚪ Veri bekleniyor...';
  if (fuel>0) { if (carbonCost>500000) riskStatus='🔴 KRİTİK'; else if (carbonCost>200000) riskStatus='🟠 UYARI'; else if (carbonCost>0) riskStatus='🟢 OPTİMUM'; else if (phaseIn===0) riskStatus='⚪ ETS öncesi'; else riskStatus='⚪ AB dışı'; }
  return { totalCO2, totalCO2eq, liableEmission, carbonCost, contributingAER, riskStatus, fuel, phaseIn, voyageYear };
};

const REPORT_FOOTER_TEXT = "Bu rapor karar destek aracı niteliğindedir. Resmi IMO DCS, CII ve EU ETS beyanı için akredite doğrulayıcı onayı gereklidir.";
const BDN_DISCLAIMER = "ℹ️ Yakıt verileri BDN ile doğrulanmamıştır. Klas kuruluşu onayı için BDN tabanlı veri kaynağı zorunludur.";
const CII_ANNUAL_DISCLAIMER = "* CII notu tüm yıl seferlerinin toplamına dayanır. Resmi CII, takvim yılı sonu klas kuruluşunca doğrulanır.";

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 5 — THETIS-MRV XML EXPORT
   ═══════════════════════════════════════════════════════════════════ */
const generateMRVXml = (ship, voyages, company, reportYear) => {
  const esc = s => String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const fmt = (v, d=3) => (parseFloat(v)||0).toFixed(d);
  const sv = voyages.filter(v => v.shipId === ship.id && v.date?.startsWith(reportYear));
  let totalCO2=0, totalDist=0, totalFuel=0, bdnVerified=0, correctedCO2gXml=0;
  const fuelMap = {};
  sv.forEach(v => {
    const fuel = parseFloat(v.fuelAmount)||0; const portFuel = parseFloat(v.portFuelAmount)||0;
    const total = fuel + portFuel; const ef = FUEL_EMISSION_FACTORS[v.fuelType]||3.114;
    const co2 = total * ef;
    totalCO2 += co2; totalDist += parseFloat(v.distance)||0; totalFuel += total;
    if (v.bdnVerified) bdnVerified++;
    if (!fuelMap[v.fuelType]) fuelMap[v.fuelType] = 0;
    fuelMap[v.fuelType] += total;
    // CII düzeltme hesabı
    const rawCO2g = fuel*ef*1000000;
    const fcDed = (parseFloat(v.fcVoyageDeduction)||0)*ef*1000000;
    const fcBoil = (parseFloat(v.fcBoiler)||0)*ef*1000000;
    const fcOth = (parseFloat(v.fcOthers)||0)*ef*1000000;
    const fcEl = (parseFloat(v.fcElectrical)||0)*1000000;
    correctedCO2gXml += Math.max(0, rawCO2g-fcDed-fcBoil-fcOth-fcEl);
  });
  const generated = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- THETIS-MRV Uyumlu Rapor — Regulation (EU) 2015/757 -->
<!-- Uretim: ${generated} -->
<!-- UYARI: Resmi beyan icin akredite dogrulayici onayi zorunludur -->
<EUMRVReport schemaVersion="2.0" reportingYear="${esc(reportYear)}">
  <Company>
    <Name>${esc(company?.name)}</Name>
    <IMOCompanyNumber>${esc(company?.imoCompanyNo||'')}</IMOCompanyNumber>
    <Country>${esc(company?.country||'')}</Country>
  </Company>
  <Ship>
    <Name>${esc(ship.name)}</Name>
    <IMONumber>${esc(ship.imoNumber||'')}</IMONumber>
    <ShipType>${esc(ship.type)}</ShipType>
    <GrossTonnage>${ship.grossTonnage||0}</GrossTonnage>
    <DWT>${fmt(ship.capacityDWT,0)}</DWT>
  </Ship>
  <ReportingPeriod>
    <StartDate>${reportYear}-01-01</StartDate>
    <EndDate>${reportYear}-12-31</EndDate>
  </ReportingPeriod>
  <FuelConsumption>
    <TotalConsumptionMT>${fmt(totalFuel)}</TotalConsumptionMT>
    <TotalVoyages>${sv.length}</TotalVoyages>
    <BDNVerifiedVoyages>${bdnVerified}</BDNVerifiedVoyages>
${Object.entries(fuelMap).map(([ft,qty]) => `    <ByFuelType>
      <FuelType>${esc(ft)}</FuelType>
      <EmissionFactor>${FUEL_EMISSION_FACTORS[ft]||3.114}</EmissionFactor>
      <ConsumptionMT>${fmt(qty)}</ConsumptionMT>
      <CO2MT>${fmt(qty*(FUEL_EMISSION_FACTORS[ft]||3.114))}</CO2MT>
    </ByFuelType>`).join('\n')}
  </FuelConsumption>
  <CO2Emissions>
    <TotalCO2MT>${fmt(totalCO2)}</TotalCO2MT>
    <TotalDistanceNM>${fmt(totalDist,1)}</TotalDistanceNM>
    <AverageCII unit="gCO2/tnm">${ship.capacityDWT&&totalDist>0?fmt(correctedCO2gXml/(ship.capacityDWT*totalDist),4):'0.0000'}</AverageCII>
  </CO2Emissions>
  <Voyages count="${sv.length}">
${sv.map((v,i) => `    <Voyage seq="${i+1}">
      <Date>${esc(v.date)}</Date>
      <Departure>${esc(v.from||'')}</Departure>
      <Arrival>${esc(v.to||'')}</Arrival>
      <RouteType>${esc(v.routeType)}</RouteType>
      <DistanceNM>${fmt(v.distance,1)}</DistanceNM>
      <FuelType>${esc(v.fuelType)}</FuelType>
      <FuelMT>${fmt(v.fuelAmount)}</FuelMT>
      <CO2MT>${fmt((parseFloat(v.fuelAmount)||0)*(FUEL_EMISSION_FACTORS[v.fuelType]||3.114))}</CO2MT>
      <BDNVerified>${v.bdnVerified?'true':'false'}</BDNVerified>
    </Voyage>`).join('\n')}
  </Voyages>
  <VerificationStatus>PENDING_VERIFICATION</VerificationStatus>
</EUMRVReport>`;
};

const downloadXml = (xml, filename) => {
  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
};

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 6 — AUTH EKRANI
   ═══════════════════════════════════════════════════════════════════ */
function AuthScreen({ onLogin }) {
  const [tab, setTab] = useState('login');
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loginCid, setLoginCid] = useState('');
  const [loginName, setLoginName] = useState('');
  const [loginRole, setLoginRole] = useState('superintendent');
  const [loginPin, setLoginPin] = useState('');
  const [regName, setRegName] = useState('');
  const [regImo, setRegImo] = useState('');
  const [regCountry, setRegCountry] = useState('');
  const [regUserName, setRegUserName] = useState('');
  const [regPin, setRegPin] = useState('');
  const [regPin2, setRegPin2] = useState('');

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      const list = await store.get('co:list', true) || [];
      const metas = [];
      for (const cId of list) {
        const meta = await store.get(`co:${cId}:meta`, true);
        if (meta?.isActive) metas.push(meta);
      }
      setCompanies(metas);
      if (metas.length > 0) setLoginCid(metas[0].id);
      setLoading(false);
    };
    load();
  }, [tab]);

  const handleLogin = async () => {
    setError('');
    if (!loginCid) return setError('Şirket seçiniz.');
    if (!loginName.trim()) return setError('Adınızı giriniz.');
    if (!loginPin || loginPin.length < 4) return setError('En az 4 haneli PIN giriniz.');
    setLoading(true);
    try {
      const meta = await store.get(`co:${loginCid}:meta`, true);
      if (!meta || !meta.isActive) throw new Error('Şirket bulunamadı.');
      const hash = await hashPin(loginPin);
      if (hash !== meta.pinHash) throw new Error('PIN hatalı. Lütfen tekrar deneyin.');
      const sess = { companyId: loginCid, userName: loginName.trim(), role: loginRole, loginAt: new Date().toISOString() };
      await store.set('session', sess);
      onLogin(sess, meta);
    } catch(e) { setError(e.message); }
    setLoading(false);
  };

  const handleRegister = async () => {
    setError('');
    if (!regName.trim()) return setError('Şirket adı zorunludur.');
    if (!regUserName.trim()) return setError('Adınızı giriniz.');
    if (!regPin || regPin.length < 4) return setError('En az 4 haneli PIN giriniz.');
    if (regPin !== regPin2) return setError("PIN'ler eşleşmiyor.");
    setLoading(true);
    try {
      const cId = 'co-' + Date.now();
      const pinHash = await hashPin(regPin);
      const list = await store.get('co:list', true) || [];
      list.push(cId);
      await store.set('co:list', list, true);
      const meta = { id: cId, name: regName.trim(), imoCompanyNo: regImo.trim(), country: regCountry.trim(), plan: 'free', pinHash, createdAt: new Date().toISOString(), isActive: true };
      await store.set(`co:${cId}:meta`, meta, true);
      const sess = { companyId: cId, userName: regUserName.trim(), role: 'company_admin', loginAt: new Date().toISOString() };
      await store.set('session', sess);
      onLogin(sess, meta);
    } catch(e) { setError(e.message); }
    setLoading(false);
  };

  const iC = "w-full bg-slate-800/80 border border-slate-600/60 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none transition-colors";
  const tabBtn = (t, l) => (
    <button onClick={() => { setTab(t); setError(''); }} className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition-all ${tab===t?'bg-cyan-500 text-white shadow-lg':'text-slate-400 hover:text-white'}`}>{l}</button>
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-[#0a1628] to-blue-950 text-white flex items-center justify-center p-4">
      <div className="fixed inset-0 opacity-[0.03]" style={{backgroundImage:'radial-gradient(circle at 1px 1px, white 1px, transparent 0)',backgroundSize:'40px 40px'}}/>
      <div className="relative w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-3 mb-3">
            <div className="bg-gradient-to-br from-cyan-500 to-blue-600 p-3 rounded-2xl shadow-lg shadow-cyan-500/20"><Ship className="w-8 h-8 text-white"/></div>
            <div className="text-left"><h1 className="text-2xl font-bold tracking-tight">Ship Carbon Pro</h1><p className="text-cyan-400 text-xs font-medium tracking-widest uppercase">Multi-Company Fleet Platform</p></div>
          </div>
        </div>
        <div className="flex bg-slate-800/60 rounded-xl p-1 mb-6 border border-slate-700/50">
          {tabBtn('login','Giriş Yap')}{tabBtn('register','Yeni Şirket Kaydı')}
        </div>
        <div className="bg-slate-800/40 backdrop-blur-xl rounded-2xl border border-slate-700/50 p-6 shadow-2xl">
          {error && <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-3 mb-4 text-red-300 text-sm">{error}</div>}
          {tab === 'login' ? (
            <div className="space-y-4">
              <div><label className="block text-sm text-slate-300 mb-1.5">Şirket Seç</label>
                {companies.length > 0 ? (
                  <select value={loginCid} onChange={e => setLoginCid(e.target.value)} className={iC}>
                    {companies.map(c => <option key={c.id} value={c.id}>{c.name}{c.imoCompanyNo ? ` (IMO: ${c.imoCompanyNo})` : ''}</option>)}
                  </select>
                ) : <p className="text-slate-500 text-sm py-2">Henüz kayıtlı şirket yok — Kayıt olun</p>}
              </div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Adınız</label><input value={loginName} onChange={e => setLoginName(e.target.value)} className={iC} placeholder="Ahmet K."/></div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Rolünüz</label>
                <select value={loginRole} onChange={e => setLoginRole(e.target.value)} className={iC}>
                  {ROLE_OPTIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </div>
              <div><label className="block text-sm text-slate-300 mb-1.5">PIN</label><input type="password" value={loginPin} onChange={e => setLoginPin(e.target.value)} className={iC} placeholder="••••" maxLength={8}/></div>
              <button onClick={handleLogin} disabled={loading||companies.length===0} className="w-full bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold rounded-xl py-3 mt-2 disabled:opacity-50">{loading?'Yükleniyor...':'Giriş Yap'}</button>
            </div>
          ) : (
            <div className="space-y-4">
              <div><label className="block text-sm text-slate-300 mb-1.5">Şirket Adı *</label><input value={regName} onChange={e => setRegName(e.target.value)} className={iC} placeholder="Denizcilik A.Ş."/></div>
              <div><label className="block text-sm text-slate-300 mb-1.5">IMO Şirket Numarası <span className="text-slate-500 text-xs">opsiyonel</span></label><input value={regImo} onChange={e => setRegImo(e.target.value)} className={iC} placeholder="1234567" maxLength={7}/></div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Ülke <span className="text-slate-500 text-xs">opsiyonel</span></label><input value={regCountry} onChange={e => setRegCountry(e.target.value)} className={iC} placeholder="Türkiye"/></div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Adınız *</label><input value={regUserName} onChange={e => setRegUserName(e.target.value)} className={iC} placeholder="Ahmet K."/></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="block text-sm text-slate-300 mb-1.5">PIN *</label><input type="password" value={regPin} onChange={e => setRegPin(e.target.value)} className={iC} placeholder="••••" maxLength={8}/></div>
                <div><label className="block text-sm text-slate-300 mb-1.5">PIN Tekrar</label><input type="password" value={regPin2} onChange={e => setRegPin2(e.target.value)} className={iC} placeholder="••••" maxLength={8}/></div>
              </div>
              <button onClick={handleRegister} disabled={loading} className="w-full bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold rounded-xl py-3 mt-2 disabled:opacity-50">{loading?'Oluşturuluyor...':'Şirket Kaydı Oluştur'}</button>
            </div>
          )}
        </div>
        <p className="text-slate-500 text-xs text-center mt-6 max-w-sm mx-auto leading-relaxed">ℹ️ Demo ve ön analiz amaçlıdır; resmi IMO/EU ETS belgesi değildir.</p>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 7 — BDN YÖNETİM EKRANI
   ═══════════════════════════════════════════════════════════════════ */
function BDNView({ bdnList, setBdnList, fleet, voyages, setVoyages, session, company, addLog, can }) {
  const [showAdd, setShowAdd] = useState(false);
  const [filterShip, setFilterShip] = useState('all');
  const [filterVerified, setFilterVerified] = useState('all');
  const [form, setForm] = useState({ shipId:'', fuelType:'HFO', quantityTonnes:'', deliveryDate:'', supplierName:'', deliveryPort:'', sulphurPct:'', densityKgM3:'' });
  const [linkVoyageId, setLinkVoyageId] = useState('');
  const [linkBdnId, setLinkBdnId] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [error, setError] = useState('');

  const handleAdd = async () => {
    setError('');
    if (!form.fuelType || !form.quantityTonnes || !form.deliveryDate) return setError('Yakıt tipi, miktar ve tarih zorunludur.');
    if (parseFloat(form.quantityTonnes) <= 0) return setError('Geçerli miktar girin.');
    const id = 'bdn-' + Date.now();
    const entry = {
      id, companyId: session.companyId, shipId: form.shipId || null,
      fuelType: form.fuelType, quantityTonnes: parseFloat(form.quantityTonnes),
      deliveryDate: form.deliveryDate, supplierName: form.supplierName,
      deliveryPort: form.deliveryPort, sulphurPct: form.sulphurPct ? parseFloat(form.sulphurPct) : null,
      densityKgM3: form.densityKgM3 ? parseFloat(form.densityKgM3) : null,
      isVerified: false, createdAt: new Date().toISOString(), createdBy: session.userName,
      bdnVerified: false,
    };
    const chain = await buildChainEntry({ id, fuelType: entry.fuelType, qty: entry.quantityTonnes, date: entry.deliveryDate }, session.companyId, 'bdn');
    entry.entryHash = chain.entryHash; entry.prevHash = chain.prevHash; entry.chainSeq = chain.seq;
    await saveChainEntry(session.companyId, 'bdn', chain);
    const updated = [...bdnList, entry];
    setBdnList(updated);
    await store.set(`co:${session.companyId}:bdn`, updated);
    addLog('UPLOAD_BDN', id, `${entry.fuelType} ${entry.quantityTonnes}t — ${entry.deliveryPort||'?'}`);
    setForm({ shipId:'', fuelType:'HFO', quantityTonnes:'', deliveryDate:'', supplierName:'', deliveryPort:'', sulphurPct:'', densityKgM3:'' });
    setShowAdd(false);
  };

  const handleVerify = async (bdnId) => {
    const updated = bdnList.map(b => b.id===bdnId ? {...b, isVerified:true, verifiedBy:session.userName, verifiedAt:new Date().toISOString()} : b);
    setBdnList(updated);
    await store.set(`co:${session.companyId}:bdn`, updated);
    // Bağlı seferleri güncelle
    const vUpd = voyages.map(v => v.bdnId===bdnId ? {...v, bdnVerified:true} : v);
    setVoyages(vUpd);
    await store.set(`co:${session.companyId}:voyages`, vUpd);
    addLog('VERIFY_BDN', bdnId, 'BDN doğrulandı');
  };

  const handleLink = async () => {
    if (!linkBdnId || !linkVoyageId) return;
    const bdn = bdnList.find(b => b.id===linkBdnId);
    const vUpd = voyages.map(v => v.id===linkVoyageId ? {...v, bdnId:linkBdnId, bdnVerified:bdn?.isVerified||false} : v);
    setVoyages(vUpd);
    await store.set(`co:${session.companyId}:voyages`, vUpd);
    addLog('LINK_BDN', linkVoyageId, `BDN ${linkBdnId.substring(0,12)}… → Sefer`);
    setShowLink(false); setLinkBdnId(''); setLinkVoyageId('');
  };

  const filtered = bdnList.filter(b => {
    if (filterShip !== 'all' && b.shipId !== filterShip) return false;
    if (filterVerified === 'yes' && !b.isVerified) return false;
    if (filterVerified === 'no' && b.isVerified) return false;
    return true;
  });

  const iC = "w-full bg-slate-700/50 border border-slate-600 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none text-sm";

  return (
    <div className="space-y-6">
      <div className="rounded-2xl p-6 bg-gradient-to-br from-orange-500/15 to-amber-500/15 border border-orange-500/25">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-2xl font-bold flex items-center gap-3"><FileText className="w-7 h-7 text-orange-400"/>BDN Yönetimi</h2>
            <p className="text-orange-200/70 mt-1">Bunker Delivery Note — Klas sertifikasyonu için zorunlu yakıt belgesi</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            {can('upload_bdn') && <button onClick={() => setShowAdd(true)} className="bg-gradient-to-r from-orange-500 to-amber-600 text-white font-semibold rounded-xl px-4 py-2.5 text-sm flex items-center gap-2"><Plus className="w-4 h-4"/>BDN Ekle</button>}
            {can('upload_bdn') && <button onClick={() => setShowLink(true)} className="bg-slate-700/50 border border-slate-600 rounded-xl px-4 py-2.5 text-sm text-slate-300 hover:text-white flex items-center gap-2"><Link className="w-4 h-4"/>Sefere Bağla</button>}
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        {[['Toplam BDN', bdnList.length, 'orange'], ['Doğrulanmış', bdnList.filter(b=>b.isVerified).length, 'emerald'], ['Bekleyen', bdnList.filter(b=>!b.isVerified).length, 'yellow']].map(([l,v,c]) => (
          <div key={l} className={`rounded-xl p-4 border text-center bg-${c}-500/10 border-${c}-500/25`}>
            <p className="text-2xl font-bold">{v}</p><p className="text-xs text-slate-400 mt-1">{l}</p>
          </div>
        ))}
      </div>

      {/* BDN doğrulama önemi */}
      <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 text-sm text-amber-200">
        <p className="font-semibold mb-1">⚠️ Klas Sertifikasyonu için BDN Zorunluluğu</p>
        <p className="text-amber-200/70 text-xs">IMO MEPC.1/Circ.684 uyarınca yakıt tüketim verilerinin BDN (Bunker Delivery Note) ile desteklenmesi gerekmektedir. Doğrulanmamış seferler THETIS raporunda işaretlenir.</p>
      </div>

      {/* Filters */}
      <div className="flex gap-3 flex-wrap">
        <select value={filterShip} onChange={e => setFilterShip(e.target.value)} className="bg-slate-700/50 border border-slate-600 rounded-xl px-3 py-2 text-sm text-white focus:outline-none">
          <option value="all">Tüm Gemiler</option>
          {fleet.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={filterVerified} onChange={e => setFilterVerified(e.target.value)} className="bg-slate-700/50 border border-slate-600 rounded-xl px-3 py-2 text-sm text-white focus:outline-none">
          <option value="all">Tümü</option>
          <option value="yes">Doğrulanmış</option>
          <option value="no">Bekleyen</option>
        </select>
      </div>

      {/* BDN List */}
      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="text-center py-16 text-slate-500"><FileText className="w-12 h-12 mx-auto mb-3 opacity-30"/><p>Henüz BDN kaydı yok</p></div>
        ) : filtered.map(bdn => {
          const ship = fleet.find(s => s.id===bdn.shipId);
          const linkedVoyages = voyages.filter(v => v.bdnId===bdn.id);
          return (
            <div key={bdn.id} className="bg-slate-800/40 rounded-xl border border-slate-700/50 p-4">
              <div className="flex items-start justify-between flex-wrap gap-2 mb-3">
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-xs font-bold ${bdn.isVerified?'bg-emerald-500/20 text-emerald-300':'bg-orange-500/20 text-orange-300'}`}>{bdn.fuelType}</div>
                  <div>
                    <p className="font-semibold">{bdn.fuelType} — {bdn.quantityTonnes} t</p>
                    <p className="text-slate-400 text-xs">{bdn.deliveryDate} · {bdn.deliveryPort||'Liman belirtilmedi'} · {bdn.supplierName||'Tedarikçi belirtilmedi'}</p>
                    {ship && <p className="text-cyan-400 text-xs mt-0.5">⚓ {ship.name}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {bdn.isVerified ? (
                    <span className="flex items-center gap-1 bg-emerald-500/20 text-emerald-300 px-3 py-1 rounded-lg text-xs font-semibold"><CheckCircle className="w-3 h-3"/>Doğrulandı</span>
                  ) : (
                    <>
                      <span className="flex items-center gap-1 bg-orange-500/20 text-orange-300 px-3 py-1 rounded-lg text-xs font-semibold"><AlertCircle className="w-3 h-3"/>Bekliyor</span>
                      {can('verify_bdn') && <button onClick={() => handleVerify(bdn.id)} className="bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-semibold px-3 py-1 rounded-lg">Onayla</button>}
                    </>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-400">
                {bdn.sulphurPct != null && <span>S: {bdn.sulphurPct}%</span>}
                {bdn.densityKgM3 != null && <span>Yoğunluk: {bdn.densityKgM3} kg/m³</span>}
                {bdn.isVerified && <span className="text-emerald-400">✓ {bdn.verifiedBy} · {bdn.verifiedAt?.substring(0,10)}</span>}
                {linkedVoyages.length > 0 && <span className="text-cyan-400">🔗 {linkedVoyages.length} sefer</span>}
                {bdn.chainSeq && <span className="text-slate-500">Zincir #{bdn.chainSeq}</span>}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add BDN Modal */}
      {showAdd && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={() => setShowAdd(false)}>
          <div className="bg-slate-800 rounded-2xl p-6 max-w-lg w-full border border-slate-700 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-xl font-bold">BDN Manuel Giriş</h3>
              <button onClick={() => setShowAdd(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5"/></button>
            </div>
            {error && <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-4 text-red-300 text-sm">{error}</div>}
            <div className="space-y-4">
              <div><label className="block text-sm text-slate-300 mb-1.5">Gemi <span className="text-slate-500 text-xs">opsiyonel</span></label>
                <select value={form.shipId} onChange={e => setForm({...form, shipId:e.target.value})} className={iC}>
                  <option value="">Gemi seçiniz...</option>
                  {fleet.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="block text-sm text-slate-300 mb-1.5">Yakıt Tipi *</label>
                  <select value={form.fuelType} onChange={e => setForm({...form, fuelType:e.target.value})} className={iC}>
                    {Object.keys(FUEL_EMISSION_FACTORS).map(f => <option key={f} value={f}>{f}</option>)}
                  </select>
                </div>
                <div><label className="block text-sm text-slate-300 mb-1.5">Miktar (ton) *</label><input type="number" step="0.001" value={form.quantityTonnes} onChange={e => setForm({...form, quantityTonnes:e.target.value})} className={iC} placeholder="350.0"/></div>
              </div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Teslimat Tarihi *</label><input type="date" value={form.deliveryDate} onChange={e => setForm({...form, deliveryDate:e.target.value})} className={iC}/></div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Tedarikçi</label><input value={form.supplierName} onChange={e => setForm({...form, supplierName:e.target.value})} className={iC} placeholder="ABC Marine Fuels Ltd."/></div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Teslimat Limanı</label><input value={form.deliveryPort} onChange={e => setForm({...form, deliveryPort:e.target.value})} className={iC} placeholder="Rotterdam"/></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="block text-sm text-slate-300 mb-1.5">Kükürt (%) <span className="text-slate-500 text-xs">opsiyonel</span></label><input type="number" step="0.001" value={form.sulphurPct} onChange={e => setForm({...form, sulphurPct:e.target.value})} className={iC} placeholder="0.50"/></div>
                <div><label className="block text-sm text-slate-300 mb-1.5">Yoğunluk (kg/m³) <span className="text-slate-500 text-xs">opsiyonel</span></label><input type="number" step="0.1" value={form.densityKgM3} onChange={e => setForm({...form, densityKgM3:e.target.value})} className={iC} placeholder="991.0"/></div>
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={handleAdd} className="flex-1 bg-gradient-to-r from-orange-500 to-amber-600 text-white font-semibold rounded-xl py-3">Kaydet</button>
              <button onClick={() => setShowAdd(false)} className="px-6 bg-slate-700 hover:bg-slate-600 text-white font-semibold py-3 rounded-xl">İptal</button>
            </div>
          </div>
        </div>
      )}

      {/* Link BDN to voyage modal */}
      {showLink && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={() => setShowLink(false)}>
          <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full border border-slate-700" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-xl font-bold">BDN'yi Sefere Bağla</h3>
              <button onClick={() => setShowLink(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5"/></button>
            </div>
            <div className="space-y-4">
              <div><label className="block text-sm text-slate-300 mb-1.5">BDN Belgesi</label>
                <select value={linkBdnId} onChange={e => setLinkBdnId(e.target.value)} className={iC}>
                  <option value="">BDN seçiniz...</option>
                  {bdnList.map(b => <option key={b.id} value={b.id}>{b.fuelType} {b.quantityTonnes}t — {b.deliveryDate} {b.isVerified?'✓':''}</option>)}
                </select>
              </div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Sefer</label>
                <select value={linkVoyageId} onChange={e => setLinkVoyageId(e.target.value)} className={iC}>
                  <option value="">Sefer seçiniz...</option>
                  {voyages.map(v => {
                    const ship = fleet.find(s => s.id===v.shipId);
                    return <option key={v.id} value={v.id}>{v.date} · {ship?.name||'?'} · {v.from||'?'}→{v.to||'?'} {v.bdnId?'🔗':''}</option>;
                  })}
                </select>
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={handleLink} disabled={!linkBdnId||!linkVoyageId} className="flex-1 bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold rounded-xl py-3 disabled:opacity-50">Bağla</button>
              <button onClick={() => setShowLink(false)} className="px-6 bg-slate-700 text-white font-semibold py-3 rounded-xl">İptal</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 8 — DOĞRULAYICI PORTALI (Klas Kuruluşu)
   ═══════════════════════════════════════════════════════════════════ */
function VerifierPortalView({ fleet, voyages, bdnList, auditLog, company, session, addLog, can }) {
  const [sessions, setSessions] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [verifierOrg, setVerifierOrg] = useState('');
  const [verifierEmail, setVerifierEmail] = useState('');
  const [reportYear, setReportYear] = useState(new Date().getFullYear().toString());
  const [expiryDays, setExpiryDays] = useState('30');
  const [generatedToken, setGeneratedToken] = useState('');
  const [viewToken, setViewToken] = useState('');
  const [verifierView, setVerifierView] = useState(null);
  const [chainResults, setChainResults] = useState(null);
  const [chainLoading, setChainLoading] = useState(false);

  useEffect(() => {
    const load = async () => {
      const s = await store.get(`co:${session.companyId}:verifier_sessions`) || [];
      setSessions(s);
    };
    load();
  }, []);

  const generateToken = () => {
    const arr = new Uint8Array(32);
    crypto.getRandomValues(arr);
    return Array.from(arr).map(b => b.toString(16).padStart(2,'0')).join('');
  };

  const handleCreate = async () => {
    if (!verifierOrg.trim()) return alert('Doğrulayıcı kuruluş adı zorunludur.');
    const token = generateToken();
    const expiry = new Date(Date.now() + parseInt(expiryDays)*24*3600*1000).toISOString();
    const sess = { id: 'vs-'+Date.now(), verifierOrg: verifierOrg.trim(), verifierEmail: verifierEmail.trim(), reportYear, token, expiresAt: expiry, isRevoked: false, createdAt: new Date().toISOString(), createdBy: session.userName };
    const updated = [...sessions, sess];
    setSessions(updated);
    await store.set(`co:${session.companyId}:verifier_sessions`, updated);
    setGeneratedToken(token);
    addLog('CREATE_VERIFIER_SESSION', sess.id, `${verifierOrg} — ${reportYear} — ${expiryDays} gün`);
    setShowCreate(false);
    setVerifierOrg(''); setVerifierEmail(''); setExpiryDays('30');
  };

  const handleRevoke = async (sessId) => {
    const updated = sessions.map(s => s.id===sessId ? {...s, isRevoked:true} : s);
    setSessions(updated);
    await store.set(`co:${session.companyId}:verifier_sessions`, updated);
    addLog('REVOKE_VERIFIER_SESSION', sessId, 'Erişim iptal edildi');
  };

  const handleVerifyToken = () => {
    const found = sessions.find(s => s.token===viewToken && !s.isRevoked && new Date(s.expiresAt) > new Date());
    if (!found) return alert('Geçersiz veya süresi dolmuş token.');
    setVerifierView(found);
  };

  const handleChainVerify = async () => {
    setChainLoading(true);
    const [vChain, bChain, aChain] = await Promise.all([
      verifyChain(session.companyId, 'voyages', voyages),
      verifyChain(session.companyId, 'bdn', bdnList),
      verifyChain(session.companyId, 'audit', auditLog),
    ]);
    setChainResults({ voyages: vChain, bdn: bChain, audit: aChain, checkedAt: new Date().toISOString() });
    setChainLoading(false);
  };

  const iC = "w-full bg-slate-700/50 border border-slate-600 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none text-sm";

  // Doğrulayıcı görünümü
  if (verifierView) {
    const yr = verifierView.reportYear;
    const yVoyages = voyages.filter(v => v.date?.startsWith(yr));
    const bdnVerCount = yVoyages.filter(v => v.bdnVerified).length;
    return (
      <div className="space-y-6">
        <div className="rounded-2xl p-6 bg-gradient-to-br from-indigo-500/15 to-purple-500/15 border border-indigo-500/25">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <h2 className="text-2xl font-bold flex items-center gap-3"><Eye className="w-7 h-7 text-indigo-400"/>Doğrulayıcı Görünümü</h2>
              <p className="text-indigo-200/70 mt-1">{verifierView.verifierOrg} — {yr} Rapor Yılı — Sadece Okuma</p>
            </div>
            <button onClick={() => setVerifierView(null)} className="bg-slate-700/50 border border-slate-600 rounded-xl px-4 py-2 text-sm text-slate-300 hover:text-white">← Geri</button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[['Toplam Sefer', yVoyages.length], ['BDN Doğrulanmış', bdnVerCount], ['BDN Bekleyen', yVoyages.length-bdnVerCount], ['BDN Oranı', yVoyages.length>0?(bdnVerCount/yVoyages.length*100).toFixed(0)+'%':'—']].map(([l,v]) => (
            <div key={l} className="rounded-xl p-4 bg-slate-800/40 border border-slate-700/50 text-center">
              <p className="text-xl font-bold">{v}</p><p className="text-xs text-slate-400 mt-1">{l}</p>
            </div>
          ))}
        </div>
        <div className="rounded-xl border border-slate-700/50 overflow-hidden">
          <table className="w-full text-sm">
            <thead><tr className="bg-slate-700/40">{['Tarih','Gemi','Kalkış','Varış','Rota','Yakıt(t)','CO₂(t)','BDN'].map(h => <th key={h} className="text-left px-3 py-2 text-xs text-slate-400 font-semibold">{h}</th>)}</tr></thead>
            <tbody>
              {yVoyages.map(v => {
                const ship = fleet.find(s => s.id===v.shipId);
                const co2 = (parseFloat(v.fuelAmount)||0) * (FUEL_EMISSION_FACTORS[v.fuelType]||3.114);
                return (
                  <tr key={v.id} className="border-t border-slate-700/30 hover:bg-slate-700/20">
                    <td className="px-3 py-2 text-xs text-slate-400">{v.date}</td>
                    <td className="px-3 py-2 text-xs font-semibold">{ship?.name||'—'}</td>
                    <td className="px-3 py-2 text-xs">{v.from||'—'}</td>
                    <td className="px-3 py-2 text-xs">{v.to||'—'}</td>
                    <td className="px-3 py-2 text-xs">{v.routeType}</td>
                    <td className="px-3 py-2 text-xs text-right">{parseFloat(v.fuelAmount).toFixed(1)}</td>
                    <td className="px-3 py-2 text-xs text-right">{co2.toFixed(1)}</td>
                    <td className="px-3 py-2 text-xs text-center">{v.bdnVerified ? <span className="text-emerald-400 font-bold">✓</span> : <span className="text-orange-400">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {/* Hash chain verify */}
        <div className="rounded-2xl p-5 bg-slate-800/40 border border-slate-700/50">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold">Hash Zinciri Doğrulama</h3>
            <button onClick={handleChainVerify} disabled={chainLoading} className="bg-violet-500 hover:bg-violet-400 text-white font-semibold rounded-xl px-4 py-2 text-sm disabled:opacity-50">{chainLoading ? 'Kontrol ediliyor...' : '🔐 Zincirleri Doğrula'}</button>
          </div>
          {chainResults && (
            <div className="space-y-2">
              {[['Seferler', chainResults.voyages], ['BDN', chainResults.bdn], ['Denetim', chainResults.audit]].map(([l, r]) => (
                <div key={l} className={`flex items-center justify-between rounded-xl p-3 ${r.valid?'bg-emerald-500/10 border border-emerald-500/25':'bg-red-500/10 border border-red-500/25'}`}>
                  <span className="font-semibold text-sm">{l} Zinciri</span>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-slate-400">{r.total} kayıt</span>
                    {r.valid ? <span className="text-emerald-400 font-bold">✓ Bütünlüklü</span> : <span className="text-red-400 font-bold">✗ İhlal: {r.brokenAt?.reason}</span>}
                  </div>
                </div>
              ))}
              <p className="text-xs text-slate-500 mt-2">Doğrulama zamanı: {chainResults.checkedAt}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl p-6 bg-gradient-to-br from-indigo-500/15 to-purple-500/15 border border-indigo-500/25">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-2xl font-bold flex items-center gap-3"><Key className="w-7 h-7 text-indigo-400"/>Doğrulayıcı Portali</h2>
            <p className="text-indigo-200/70 mt-1">Klas kuruluşu (DNV, Lloyd's, BV) için güvenli erişim token'ları</p>
          </div>
          {can('create_verifier') && <button onClick={() => setShowCreate(true)} className="bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-semibold rounded-xl px-4 py-2.5 text-sm flex items-center gap-2"><Plus className="w-4 h-4"/>Token Oluştur</button>}
        </div>
      </div>

      {/* Oluşturulan token göster */}
      {generatedToken && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4">
          <p className="font-semibold text-emerald-300 mb-2">✓ Token oluşturuldu — güvenli kanaldan doğrulayıcıya iletin:</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 bg-slate-900 rounded-lg px-3 py-2 text-xs text-emerald-300 font-mono break-all">{generatedToken}</code>
            <button onClick={() => { navigator.clipboard?.writeText(generatedToken); }} className="bg-emerald-500 text-white rounded-lg px-3 py-2 text-xs font-semibold">Kopyala</button>
          </div>
          <button onClick={() => setGeneratedToken('')} className="mt-2 text-xs text-slate-500 hover:text-slate-400">Gizle</button>
        </div>
      )}

      {/* Token test girişi */}
      <div className="rounded-2xl p-5 bg-slate-800/40 border border-slate-700/50">
        <h3 className="font-bold mb-3 flex items-center gap-2"><Eye className="w-4 h-4 text-indigo-400"/>Doğrulayıcı Görünümünü Test Et</h3>
        <div className="flex gap-3">
          <input value={viewToken} onChange={e => setViewToken(e.target.value)} placeholder="Token girin..." className={iC + ' flex-1'} style={{background:'rgba(51,65,85,0.5)',border:'1px solid #475569',padding:'10px 14px'}}/>
          <button onClick={handleVerifyToken} className="bg-indigo-500 hover:bg-indigo-400 text-white font-semibold rounded-xl px-4 py-2.5 text-sm">Görüntüle</button>
        </div>
      </div>

      {/* Aktif oturumlar */}
      <div className="space-y-3">
        <h3 className="font-bold text-lg">Aktif Oturumlar</h3>
        {sessions.length === 0 ? (
          <div className="text-center py-12 text-slate-500 rounded-xl border border-slate-700/50">
            <Key className="w-10 h-10 mx-auto mb-2 opacity-30"/><p>Henüz token oluşturulmadı</p>
          </div>
        ) : sessions.map(s => {
          const expired = new Date(s.expiresAt) < new Date();
          return (
            <div key={s.id} className={`rounded-xl p-4 border ${s.isRevoked?'border-red-500/25 bg-red-500/5':expired?'border-slate-700/30 bg-slate-800/20 opacity-60':'border-indigo-500/25 bg-indigo-500/5'}`}>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <p className="font-semibold">{s.verifierOrg}</p>
                  <p className="text-xs text-slate-400">{s.verifierEmail||'E-posta yok'} · Rapor: {s.reportYear} · Bitiş: {s.expiresAt.substring(0,10)}</p>
                  <p className="text-xs text-slate-500">Oluşturan: {s.createdBy} · {s.createdAt.substring(0,10)}</p>
                </div>
                <div className="flex items-center gap-2">
                  {s.isRevoked ? <span className="text-xs text-red-400 font-semibold">İptal Edildi</span> : expired ? <span className="text-xs text-slate-500">Süresi Doldu</span> : <span className="text-xs text-emerald-400 font-semibold">Aktif</span>}
                  {!s.isRevoked && !expired && can('create_verifier') && <button onClick={() => handleRevoke(s.id)} className="text-xs bg-red-500/10 text-red-400 hover:text-red-300 border border-red-500/30 rounded-lg px-3 py-1">İptal Et</button>}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Create token modal */}
      {showCreate && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={() => setShowCreate(false)}>
          <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full border border-slate-700" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-xl font-bold">Yeni Doğrulayıcı Token</h3>
              <button onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5"/></button>
            </div>
            <div className="space-y-4">
              <div><label className="block text-sm text-slate-300 mb-1.5">Kuruluş Adı *</label><input value={verifierOrg} onChange={e => setVerifierOrg(e.target.value)} className={iC} placeholder="DNV / Lloyd's Register / Bureau Veritas..."/></div>
              <div><label className="block text-sm text-slate-300 mb-1.5">E-posta <span className="text-slate-500 text-xs">opsiyonel</span></label><input value={verifierEmail} onChange={e => setVerifierEmail(e.target.value)} className={iC} placeholder="auditor@dnv.com"/></div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Rapor Yılı</label>
                <select value={reportYear} onChange={e => setReportYear(e.target.value)} className={iC}>
                  {[2025,2024,2023].map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <div><label className="block text-sm text-slate-300 mb-1.5">Geçerlilik Süresi (gün)</label><input type="number" value={expiryDays} onChange={e => setExpiryDays(e.target.value)} className={iC} placeholder="30"/></div>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={handleCreate} className="flex-1 bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-semibold rounded-xl py-3">Token Oluştur</button>
              <button onClick={() => setShowCreate(false)} className="px-6 bg-slate-700 text-white font-semibold py-3 rounded-xl">İptal</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 9 — DENETİM İZİ
   ═══════════════════════════════════════════════════════════════════ */
function AuditTrailView({ auditLog, company, session }) {
  const [filter, setFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [chainResult, setChainResult] = useState(null);
  const [chainLoading, setChainLoading] = useState(false);
  const PER_PAGE = 50;

  const filtered = useMemo(() => {
    let list = auditLog || [];
    if (actionFilter !== 'all') list = list.filter(e => e.action.startsWith(actionFilter));
    if (filter) list = list.filter(e => (e.user+e.details+e.action).toLowerCase().includes(filter.toLowerCase()));
    return list;
  }, [auditLog, filter, actionFilter]);

  const today = new Date().toISOString().substring(0,10);
  const thisMonth = new Date().toISOString().substring(0,7);
  const pages = Math.ceil(filtered.length / PER_PAGE);
  const pageItems = filtered.slice(page*PER_PAGE, (page+1)*PER_PAGE);

  const actionColor = (a) => {
    if (a?.startsWith('CREATE')) return 'text-emerald-400 bg-emerald-500/15';
    if (a?.startsWith('DELETE')) return 'text-red-400 bg-red-500/15';
    if (a?.startsWith('UPDATE')) return 'text-yellow-400 bg-yellow-500/15';
    if (a==='LOGIN') return 'text-blue-400 bg-blue-500/15';
    return 'text-slate-400 bg-slate-500/15';
  };

  const handleChainVerify = async () => {
    setChainLoading(true);
    const result = await verifyChain(session.companyId, 'audit', auditLog);
    setChainResult(result);
    setChainLoading(false);
  };

  const exportAudit = () => {
    const blob = new Blob([JSON.stringify(auditLog, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `audit-${company?.name||'export'}-${Date.now()}.json`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl p-6 bg-gradient-to-br from-violet-500/15 to-purple-500/15 border border-violet-500/25">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-2xl font-bold flex items-center gap-3"><Shield className="w-7 h-7 text-violet-400"/>Denetim İzi — {company?.name}</h2>
            <p className="text-violet-200/70 mt-1">Tüm veri değişikliklerinin tamper-evident kaydı</p>
          </div>
          <div className="flex gap-2">
            <button onClick={handleChainVerify} disabled={chainLoading} className="bg-violet-500 hover:bg-violet-400 text-white font-semibold rounded-xl px-4 py-2 text-sm disabled:opacity-50">{chainLoading?'...':'🔐 Zincir Doğrula'}</button>
            <button onClick={exportAudit} className="bg-slate-700/50 border border-slate-600 rounded-xl px-4 py-2 text-sm text-slate-300 hover:text-white">⬇ JSON</button>
          </div>
        </div>
      </div>

      {chainResult && (
        <div className={`rounded-xl p-4 border ${chainResult.valid?'bg-emerald-500/10 border-emerald-500/25':'bg-red-500/10 border-red-500/25'}`}>
          {chainResult.valid ? (
            <p className="text-emerald-300 font-semibold">✓ Denetim zinciri bütünlüklü — {chainResult.total} kayıt doğrulandı. Klas denetimine sunulabilir.</p>
          ) : (
            <p className="text-red-300 font-semibold">✗ Zincir ihlali tespit edildi — Seq #{chainResult.brokenAt?.seq}: {chainResult.brokenAt?.reason}</p>
          )}
        </div>
      )}

      <div className="grid grid-cols-3 gap-4">
        {[['Toplam Kayıt', (auditLog||[]).length, 'blue'], ['Bugün', (auditLog||[]).filter(e=>e.ts?.substring(0,10)===today).length, 'cyan'], ['Bu Ay', (auditLog||[]).filter(e=>e.ts?.substring(0,7)===thisMonth).length, 'violet']].map(([l,v,c]) => (
          <div key={l} className={`rounded-xl p-4 border text-center bg-${c}-500/10 border-${c}-500/20`}>
            <p className="text-2xl font-bold">{v}</p><p className="text-xs text-slate-400 mt-1">{l}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-3 items-center">
        <select value={actionFilter} onChange={e => {setActionFilter(e.target.value); setPage(0);}} className="bg-slate-700/50 border border-slate-600 rounded-xl px-3 py-2 text-sm text-white focus:outline-none">
          <option value="all">Tümü</option><option value="CREATE">Oluşturma</option><option value="DELETE">Silme</option><option value="UPDATE">Güncelleme</option><option value="LOGIN">Giriş</option><option value="LOGOUT">Çıkış</option><option value="VERIFY">Doğrulama</option>
        </select>
        <div className="flex-1 relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
          <input value={filter} onChange={e => {setFilter(e.target.value); setPage(0);}} placeholder="Ara..." className="w-full bg-slate-700/50 border border-slate-600 rounded-xl pl-9 pr-4 py-2 text-sm text-white placeholder-slate-500 focus:outline-none"/>
        </div>
      </div>

      <div className="rounded-xl border border-slate-700/50 overflow-hidden">
        <table className="w-full text-sm">
          <thead><tr className="bg-slate-700/40">{['Tarih/Saat','Kullanıcı','Rol','İşlem','Detay'].map(h => <th key={h} className="text-left px-4 py-2.5 text-xs text-slate-400 font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {pageItems.length === 0 ? <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500">Kayıt bulunamadı</td></tr> : pageItems.map(e => (
              <tr key={e.id} className="border-t border-slate-700/30 hover:bg-slate-700/20">
                <td className="px-4 py-2.5 text-slate-400 text-xs whitespace-nowrap">{e.ts?.substring(0,16).replace('T',' ')}</td>
                <td className="px-4 py-2.5 font-semibold text-sm">{e.user}</td>
                <td className="px-4 py-2.5"><span className="text-xs">{ROLES[e.role]?.badge} {ROLES[e.role]?.label||e.role}</span></td>
                <td className="px-4 py-2.5"><span className={`px-2 py-0.5 rounded text-xs font-semibold ${actionColor(e.action)}`}>{e.action}</span></td>
                <td className="px-4 py-2.5 text-slate-400 text-xs truncate max-w-[200px]">{e.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <button onClick={() => setPage(Math.max(0, page-1))} disabled={page===0} className="px-3 py-1.5 rounded-lg bg-slate-700/50 text-sm disabled:opacity-30">← Önceki</button>
          <span className="text-sm text-slate-400">{page+1} / {pages}</span>
          <button onClick={() => setPage(Math.min(pages-1, page+1))} disabled={page>=pages-1} className="px-3 py-1.5 rounded-lg bg-slate-700/50 text-sm disabled:opacity-30">Sonraki →</button>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 10 — WHAT-IF
   ═══════════════════════════════════════════════════════════════════ */
function WhatIfSection({ summary, runWhatIf, whatIfScenarios, setWhatIfScenarios }) {
  const [active, setActive] = useState(null); const [val, setVal] = useState('');
  const scenarios = [
    { id:'speed', title:'Hız Azaltma', icon:TrendingDown, desc:'Slow steaming ile yakıt tasarrufu', placeholder:'15', grad:'from-green-500/15 to-emerald-500/15', border:'border-green-500/25' },
    { id:'fuel', title:'Yakıt Değişimi', icon:Zap, desc:'Farklı yakıt tipinin etkisi', isSelect:true, opts:['HFO','VLSFO','MGO','LNG','Methanol'], grad:'from-blue-500/15 to-cyan-500/15', border:'border-blue-500/25' },
    { id:'route', title:'Rota Optimizasyonu', icon:Target, desc:'EU rotalarını azaltma', placeholder:'20', grad:'from-purple-500/15 to-pink-500/15', border:'border-purple-500/25' },
    { id:'price', title:'Karbon Fiyatı', icon:DollarSign, desc:'Gelecek fiyat senaryosu', placeholder:'100', grad:'from-red-500/15 to-orange-500/15', border:'border-red-500/25' },
  ];
  const calc = (id) => { if(!val) return; setWhatIfScenarios(prev => [runWhatIf(id, val), ...prev.slice(0,4)]); setActive(null); setVal(''); };
  return (
    <div className="space-y-6">
      <div className="rounded-2xl p-6 bg-gradient-to-br from-purple-500/15 to-pink-500/15 border border-purple-500/25">
        <h2 className="text-2xl font-bold flex items-center gap-3"><RefreshCw className="w-7 h-7 text-purple-400"/>What-If Analiz Merkezi</h2>
        <p className="text-purple-200/80 mt-1">Farklı senaryoların finansal ve çevresel etkilerini analiz edin</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {scenarios.map(s => { const Icon = s.icon; return (
          <div key={s.id} className={`rounded-2xl p-5 border bg-gradient-to-br ${s.grad} ${s.border}`}>
            <div className="flex items-center gap-3 mb-3"><div className="bg-white/10 p-2.5 rounded-xl"><Icon className="w-5 h-5"/></div><div><h3 className="font-bold">{s.title}</h3><p className="text-white/60 text-xs">{s.desc}</p></div></div>
            {active===s.id ? (
              <div className="space-y-2">
                {s.isSelect ? <select value={val} onChange={e => setVal(e.target.value)} className="w-full bg-slate-700/50 border border-slate-600 rounded-xl px-4 py-2.5 text-white focus:outline-none"><option value="">Seçiniz...</option>{s.opts.map(o=><option key={o} value={o}>{o}</option>)}</select>
                : <input type="number" value={val} onChange={e => setVal(e.target.value)} placeholder={s.placeholder} className="w-full bg-slate-700/50 border border-slate-600 rounded-xl px-4 py-2.5 text-white placeholder-slate-500 focus:outline-none"/>}
                <div className="flex gap-2"><button onClick={()=>calc(s.id)} className="flex-1 bg-cyan-500 hover:bg-cyan-400 text-white px-4 py-2 rounded-xl font-semibold text-sm">Hesapla</button><button onClick={()=>{setActive(null);setVal('');}} className="bg-slate-600 hover:bg-slate-500 text-white px-3 py-2 rounded-xl"><X className="w-4 h-4"/></button></div>
              </div>
            ) : <button onClick={()=>setActive(s.id)} className="w-full bg-white/10 hover:bg-white/15 text-white px-4 py-2 rounded-xl font-semibold text-sm">Senaryo Çalıştır</button>}
          </div>
        );})}
      </div>
      {whatIfScenarios.length>0 && (
        <div className="rounded-2xl p-5 bg-slate-800/40 border border-slate-700/50 space-y-4">
          <h3 className="text-lg font-bold">Sonuçlar</h3>
          {whatIfScenarios.map((sc,i) => (
            <div key={i} className="bg-slate-700/25 rounded-xl p-5"><h4 className="font-bold mb-3">{sc.desc}</h4>
              <div className="grid grid-cols-3 gap-4">
                <div><p className="text-slate-400 text-xs mb-1">CO₂ Tasarrufu</p><p className="text-xl font-bold" style={{color:sc.savings.co2>=0?'#4ade80':'#f87171'}}>{sc.savings.co2>=0?'-':'+'}{Math.abs(sc.savings.co2).toLocaleString('tr-TR',{maximumFractionDigits:0})} t</p></div>
                <div><p className="text-slate-400 text-xs mb-1">Maliyet Tasarrufu</p><p className="text-xl font-bold" style={{color:sc.savings.cost>=0?'#4ade80':'#f87171'}}>{sc.savings.cost>=0?'-':'+'}€{Math.abs(sc.savings.cost).toLocaleString('tr-TR',{maximumFractionDigits:0})}</p></div>
                <div><p className="text-slate-400 text-xs mb-1">Değişim</p><p className="text-xl font-bold">{sc.current.totalCost>0?((sc.savings.cost/sc.current.totalCost)*100).toFixed(1):0}%</p></div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 11 — ETS RAPORU (THETIS XML export dahil)
   ═══════════════════════════════════════════════════════════════════ */
function EtsReportView({ fleet, selectedShip, voyages, carbonPrice, company, session, bdnList }) {
  const reportRef = useRef(null);
  const ship = fleet.find(s => s.id === selectedShip);
  const sv = voyages.filter(v => v.shipId === selectedShip).sort((a,b) => a.date.localeCompare(b.date));
  const rows = sv.map(v => ({ ...v, ...calculateVoyageEmissions(v, ship, carbonPrice) }));
  const totals = rows.reduce((a,r) => ({ distance:a.distance+(parseFloat(r.distance)||0), fuel:a.fuel+r.fuel, totalCO2:a.totalCO2+r.totalCO2, totalCO2eq:a.totalCO2eq+(r.totalCO2eq||r.totalCO2), liableEmission:a.liableEmission+r.liableEmission, carbonCost:a.carbonCost+r.carbonCost, dwtDistSum:a.dwtDistSum+((parseFloat(r.dwt)||0)*(parseFloat(r.distance)||0)) }), { distance:0, fuel:0, totalCO2:0, totalCO2eq:0, liableEmission:0, carbonCost:0, dwtDistSum:0 });
  const fuelBreakdown = {}; rows.forEach(r => { if(!fuelBreakdown[r.fuelType]) fuelBreakdown[r.fuelType]={fuel:0,co2:0}; fuelBreakdown[r.fuelType].fuel+=r.fuel; fuelBreakdown[r.fuelType].co2+=r.totalCO2; });
  const avgDWT = ship?.capacityDWT || (totals.distance>0 ? totals.dwtDistSum/totals.distance : 0);
  // CII düzeltmeli hesap
  let correctedCO2gReport=0;
  sv.forEach(v => {
    const factors=FUEL_GHG_FACTORS[v.fuelType]||FUEL_GHG_FACTORS['HFO'];
    const fuelAmt=parseFloat(v.fuelAmount)||0;
    const rawCO2g=fuelAmt*factors.co2*1000000;
    const fcDed=(parseFloat(v.fcVoyageDeduction)||0)*factors.co2*1000000;
    const fcBoil=(parseFloat(v.fcBoiler)||0)*factors.co2*1000000;
    const fcOth=(parseFloat(v.fcOthers)||0)*factors.co2*1000000;
    const fcEl=(parseFloat(v.fcElectrical)||0)*1000000;
    correctedCO2gReport+=Math.max(0,rawCO2g-fcDed-fcBoil-fcOth-fcEl);
  });
  const cllDegeri = (avgDWT>0&&totals.distance>0)?correctedCO2gReport/(avgDWT*totals.distance):0;
  const now = new Date(); const reportDate = now.toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'});
  const years = [...new Set(sv.map(v=>v.date.substring(0,4)))]; const reportYear = years.length>0?years[0]:now.getFullYear().toString();
  const minDate = sv.length>0?sv[0].date:reportYear+'-01-01'; const maxDate = sv.length>0?sv[sv.length-1].date:reportYear+'-12-31';
  const reportCII = getCIIGrade(cllDegeri, avgDWT, ship?.type, reportYear);
  const ciiGrade = reportCII.grade; const reportYearInt = parseInt(reportYear)||2024;
  const emissionLabel = reportYearInt>=2026?'tCO₂eq':'tCO₂';
  const pi = getEtsPhaseIn(reportYear+'-01-01');
  const bdnVerCount = sv.filter(v => v.bdnVerified).length;
  const fmt = (n,d) => (n||0).toLocaleString('en-US',{maximumFractionDigits:d!==undefined?d:0});
  const scope = getComplianceScope(ship);
  const roleLabel = ROLES[session?.role]?.label || session?.role || '';

  const handlePrint = () => {
    const el = reportRef.current; if(!el) return;
    const pw = window.open('','_blank');
    pw.document.write('<!DOCTYPE html><html><head><title>IMO Carbon Report</title><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:"Segoe UI",Arial,sans-serif;font-size:11px;color:#1a1a1a;padding:40px 50px;line-height:1.6}h1{font-size:20px;color:#0f172a;text-align:center;margin-bottom:4px}h2{font-size:13px;color:#0f172a;margin:22px 0 8px;padding-bottom:4px;border-bottom:2px solid #1e3a5f}table{width:100%;border-collapse:collapse;margin:8px 0 16px;font-size:10.5px}th{background:#1e3a5f;color:#fff;padding:6px 10px;text-align:left;font-size:10px}td{padding:5px 10px;border-bottom:1px solid #e2e8f0}tr:nth-child(even){background:#f8fafc}</style></head><body>');
    pw.document.write(el.innerHTML); pw.document.write('</body></html>'); pw.document.close(); setTimeout(()=>pw.print(),300);
  };

  const handleThetisExport = () => {
    if (!ship) return;
    const xml = generateMRVXml(ship, voyages, company, reportYear);
    downloadXml(xml, `THETIS-MRV-${ship.name.replace(/\s+/g,'-')}-${reportYear}.xml`);
  };

  if(!ship) return <div className="text-center py-20 text-slate-500">Gemi seçiniz</div>;
  const sH="text-base font-bold text-slate-200 mt-8 mb-3 pb-1.5 border-b-2 border-cyan-500/50";
  const thC="bg-slate-700 text-left text-xs text-slate-300 font-semibold px-3 py-2";
  const tdC="px-3 py-2 border-b border-slate-700/40 text-sm";
  const tdL=tdC+" text-slate-400 font-semibold"; const tdV=tdC+" font-semibold";

  return (
    <div className="space-y-6">
      <div className="rounded-2xl p-6 bg-gradient-to-br from-blue-500/15 to-indigo-500/15 border border-blue-500/25">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div><h2 className="text-2xl font-bold flex items-center gap-3"><FileText className="w-7 h-7 text-blue-400"/>IMO Carbon Emission Report</h2><p className="text-blue-200/80 mt-1">IMO DCS · IMO CII · EU MRV & EU ETS Maritime</p></div>
          <div className="flex gap-2 flex-wrap">
            <button onClick={handleThetisExport} className="bg-gradient-to-r from-emerald-500 to-green-600 text-white font-semibold rounded-xl px-4 py-2.5 text-sm flex items-center gap-2"><Download className="w-4 h-4"/>THETIS XML</button>
            <button onClick={handlePrint} className="bg-gradient-to-r from-blue-500 to-indigo-600 text-white font-semibold rounded-xl px-4 py-2.5 text-sm flex items-center gap-2"><Printer className="w-4 h-4"/>PDF</button>
          </div>
        </div>
        {/* BDN durumu */}
        <div className={`mt-3 rounded-xl p-3 text-sm flex items-center gap-2 ${bdnVerCount===sv.length&&sv.length>0?'bg-emerald-500/10 border border-emerald-500/25 text-emerald-300':'bg-orange-500/10 border border-orange-500/25 text-orange-300'}`}>
          {bdnVerCount===sv.length&&sv.length>0 ? <CheckCircle className="w-4 h-4"/> : <AlertCircle className="w-4 h-4"/>}
          BDN Durumu: {bdnVerCount}/{sv.length} sefer doğrulandı {bdnVerCount<sv.length&&'— Klas sertifikasyonu için tüm seferlerin BDN ile desteklenmesi gerekir'}
        </div>
      </div>
      {!scope.euEts && <div className="rounded-xl bg-yellow-500/10 border border-yellow-500/30 p-4 text-yellow-200 text-sm">⚠️ Bu gemi (GT: {scope.gt.toLocaleString()} &lt; 5 000) kapsam dışındadır.</div>}
      <div className="rounded-2xl border border-slate-700/50 bg-slate-800/40">
        <div className="p-8" ref={reportRef}>
          <div style={{textAlign:'center',marginBottom:24}}>
            <h1 className="text-xl font-bold text-slate-100">IMO CARBON EMISSION REPORT</h1>
            <p className="text-slate-400 text-sm mt-2">IMO DCS · IMO CII · EU MRV & EU ETS Dir 2003/87/EC</p>
          </div>
          <div className="rounded-xl bg-slate-700/30 p-4 mb-6 text-sm space-y-1">
            <div className="flex justify-between"><span className="text-slate-400">Company:</span><span className="font-semibold">{company?.name}</span></div>
            <div className="flex justify-between"><span className="text-slate-400">IMO Co.:</span><span className="font-semibold">{company?.imoCompanyNo||'—'}</span></div>
            <div className="flex justify-between"><span className="text-slate-400">Prepared:</span><span className="font-semibold">{session?.userName} ({roleLabel})</span></div>
            <div className="flex justify-between"><span className="text-slate-400">Date:</span><span className="font-semibold">{reportDate}</span></div>
          </div>
          <h2 className={sH}>1. Vessel & Reporting Information</h2>
          <table className="w-full text-sm"><thead><tr><th className={thC} style={{width:'40%'}}>Item</th><th className={thC}>Value</th></tr></thead>
            <tbody>{[['Vessel Name',ship.name],['IMO Number',ship.imoNumber||'—'],['Ship Type',ship.type],['Gross Tonnage',(ship.grossTonnage||0).toLocaleString()+' GT'],['Reporting Year',reportYear],['Period',minDate+' – '+maxDate],['Voyages',sv.length],['BDN Verified',bdnVerCount+'/'+sv.length+(bdnVerCount===sv.length?' ✓ Tam':'  ⚠️ Eksik')]].map(([k,v])=><tr key={k}><td className={tdL}>{k}</td><td className={tdV}>{v}</td></tr>)}</tbody>
          </table>
          <h2 className={sH}>2. Total CO₂ Emissions</h2>
          <div className="rounded-xl bg-cyan-500/10 border border-cyan-500/30 p-5 text-center">
            <p className="text-slate-400 text-sm">Total CO₂</p><p className="text-3xl font-bold text-cyan-300 mt-2">{fmt(totals.totalCO2,1)} tCO₂</p>
            {reportYearInt>=2026&&<p className="text-slate-400 text-xs mt-1">CO₂eq (CH₄+N₂O): {fmt(totals.totalCO2eq,1)} {emissionLabel}</p>}
          </div>
          <h2 className={sH}>3. Fuel Consumption</h2>
          <table className="w-full text-sm"><thead><tr><th className={thC}>Fuel</th><th className={thC}>Consumed(t)</th><th className={thC}>EF</th><th className={thC}>CO₂(t)</th></tr></thead>
            <tbody>{Object.entries(fuelBreakdown).map(([t,d])=><tr key={t}><td className={tdV}>{t}</td><td className={tdC+' text-right'}>{fmt(d.fuel,2)}</td><td className={tdC+' text-center'}>{FUEL_EMISSION_FACTORS[t]}</td><td className={tdC+' text-right font-semibold'}>{fmt(d.co2,1)}</td></tr>)}<tr className="bg-slate-700/30"><td className={tdV+' font-bold'}>Total</td><td className={tdC+' text-right font-bold'}>{fmt(totals.fuel,2)}</td><td/><td className={tdC+' text-right font-bold text-cyan-300'}>{fmt(totals.totalCO2,1)}</td></tr></tbody>
          </table>
          <h2 className={sH}>4. IMO CII Rating</h2>
          <table className="w-full text-sm"><thead><tr><th className={thC} style={{width:'50%'}}>Parameter</th><th className={thC}>Value</th></tr></thead>
            <tbody>
              <tr><td className={tdL}>Attained CII (AER)</td><td className={tdV} style={{color:getGradeColor(ciiGrade)}}>{cllDegeri.toFixed(4)}</td></tr>
              {reportCII.required>0&&<tr><td className={tdL}>Required CII ({reportYear})</td><td className={tdV}>{reportCII.required.toFixed(4)}</td></tr>}
              <tr><td className={tdL}>CII Rating</td><td className={tdC}><span className="inline-block px-3 py-1 rounded-lg text-white text-sm font-bold" style={{backgroundColor:getGradeColor(ciiGrade)}}>{reportCII.label}</span></td></tr>
            </tbody>
          </table>
          <p className="text-slate-500 text-xs mt-1">{CII_ANNUAL_DISCLAIMER}</p>
          <h2 className={sH}>5. EU ETS Cost</h2>
          <table className="w-full text-sm"><thead><tr><th className={thC} style={{width:'50%'}}>Item</th><th className={thC}>Value</th></tr></thead>
            <tbody>{[['Total Emissions',fmt(reportYearInt>=2026?totals.totalCO2eq:totals.totalCO2,1)+' '+emissionLabel],['Phase-in ('+reportYear+')',(pi*100).toFixed(0)+'%'],['Liable Emissions',fmt(totals.liableEmission,1)+' '+emissionLabel],['Carbon Price',carbonPrice+' EUR/'+emissionLabel],['Estimated ETS Cost','€'+fmt(totals.carbonCost)+' EUR']].map(([k,v])=><tr key={k}><td className={tdL}>{k}</td><td className={tdV}>{v}</td></tr>)}</tbody>
          </table>
          {rows.length>0&&(
            <div style={{marginTop:28}}>
              <h2 className={sH}>Appendix: Voyage Details</h2>
              <div className="overflow-x-auto rounded-xl border border-slate-700/50">
                <table style={{width:'100%',borderCollapse:'collapse'}}>
                  <thead><tr>{['#','Date','From','To','Route','Fuel','Fuel(t)','CO₂(t)','Liable','Cost(€)','BDN'].map(h=><th key={h} className={thC}>{h}</th>)}</tr></thead>
                  <tbody>{rows.map((r,i)=>(<tr key={r.id} className="hover:bg-slate-700/20"><td className={tdC+" text-slate-400"}>{i+1}</td><td className={tdC}>{r.date}</td><td className={tdC}>{r.from||'-'}</td><td className={tdC}>{r.to||'-'}</td><td className={tdC}>{r.routeType}</td><td className={tdC}>{r.fuelType}</td><td className={tdC+" text-right"}>{fmt(r.fuel,2)}</td><td className={tdC+" text-right"}>{fmt(r.totalCO2,1)}</td><td className={tdC+" text-right"}>{fmt(r.liableEmission,1)}</td><td className={tdC+" text-right text-cyan-300"}>{fmt(r.carbonCost)}</td><td className={tdC+" text-center"}>{r.bdnVerified?'✓':'—'}</td></tr>))}</tbody>
                </table>
              </div>
            </div>
          )}
          <div className="mt-8 pt-4 border-t border-slate-700/40">
            <p className="text-slate-500 text-xs">{company?.name} tarafından Ship Carbon Pro ile oluşturulmuştur. {REPORT_FOOTER_TEXT}</p>
            <p className="text-slate-500 text-xs mt-1">{BDN_DISCLAIMER}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 12 — FUELEU RAPORU
   ═══════════════════════════════════════════════════════════════════ */
function FuelEUReportView({ fleet, selectedShip, voyages, carbonPrice, gwpVersion, setGwpVersion, company, session }) {
  const reportRef = useRef(null);
  const ship = fleet.find(s=>s.id===selectedShip);
  const sv = voyages.filter(v=>v.shipId===selectedShip).sort((a,b)=>a.date.localeCompare(b.date));
  const years = [...new Set(sv.map(v=>v.date.substring(0,4)))]; const reportYear = years.length>0?years[0]:new Date().getFullYear().toString();
  const now = new Date(); const reportDate = now.toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'});
  const minDate = sv.length>0?sv[0].date:reportYear+'-01-01'; const maxDate = sv.length>0?sv[sv.length-1].date:reportYear+'-12-31';
  const fmt = (n,d) => (n||0).toLocaleString('en-US',{maximumFractionDigits:d!==undefined?d:0});
  const gwp = FUELEU_GWP_SETS[gwpVersion||FUELEU_GWP_DEFAULT];
  const fuelEU = calculateFuelEUCompliance(sv,ship,reportYear,gwpVersion);
  const targetInfo = getFuelEUTarget(reportYear);
  const scope = getComplianceScope(ship);
  const handlePrint = () => { const el=reportRef.current; if(!el) return; const pw=window.open('','_blank'); pw.document.write('<!DOCTYPE html><html><head><title>FuelEU Report</title><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:"Segoe UI",Arial,sans-serif;font-size:11px;color:#1a1a1a;padding:40px 50px}h1{font-size:20px;text-align:center}h2{font-size:13px;margin:22px 0 8px;border-bottom:2px solid #065f46}table{width:100%;border-collapse:collapse;margin:8px 0 16px;font-size:10.5px}th{background:#065f46;color:#fff;padding:6px 10px}td{padding:5px 10px;border-bottom:1px solid #e2e8f0}</style></head><body>'); pw.document.write(el.innerHTML); pw.document.write('</body></html>'); pw.document.close(); setTimeout(()=>pw.print(),300); };
  if(!ship) return <div className="text-center py-20 text-slate-500">Gemi seçiniz</div>;
  const sH="text-base font-bold text-slate-200 mt-8 mb-3 pb-1.5 border-b-2 border-emerald-500/50";
  const thC="bg-emerald-900/60 text-left text-xs text-emerald-200 font-semibold px-3 py-2";
  const tdC="px-3 py-2 border-b border-slate-700/40 text-sm";
  const tdL=tdC+" text-slate-400 font-semibold"; const tdV=tdC+" font-semibold";
  const roleLabel = ROLES[session?.role]?.label||'';
  return (
    <div className="space-y-6">
      <div className="rounded-2xl p-6 bg-gradient-to-br from-emerald-500/15 to-green-500/15 border border-emerald-500/25">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div><h2 className="text-2xl font-bold flex items-center gap-3"><Leaf className="w-7 h-7 text-emerald-400"/>FuelEU Maritime Report</h2><p className="text-emerald-200/80 mt-1">Regulation (EU) 2023/1805 · WtW GHG Intensity</p></div>
          <button onClick={handlePrint} className="bg-gradient-to-r from-emerald-500 to-green-600 text-white font-semibold rounded-xl px-4 py-2.5 text-sm flex items-center gap-2"><Printer className="w-4 h-4"/>PDF</button>
        </div>
        <div className="flex items-center gap-3 mt-3 flex-wrap">
          <span className="text-emerald-200/70 text-xs font-semibold">GWP:</span>
          {Object.entries(FUELEU_GWP_SETS).map(([key,g])=>(<button key={key} onClick={()=>setGwpVersion(key)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${gwpVersion===key?"bg-emerald-500 text-white":"bg-slate-700/60 text-slate-300 hover:bg-slate-600/60"}`}>{key} (CH₄={g.CH4}){g.status==='current'&&gwpVersion===key?' ✓':''}{g.status==='draft'&&gwpVersion===key?' ⚠️':''}</button>))}
        </div>
      </div>
      {gwpVersion==='AR5'&&<div className="rounded-xl bg-red-500/10 border border-red-500/30 p-4 text-red-200 text-sm">⚠️ AR5 taslak GWP. Yalnızca AR4 resmi olarak geçerlidir.</div>}
      {!scope.fuelEU&&<div className="rounded-xl bg-yellow-500/10 border border-yellow-500/30 p-4 text-yellow-200 text-sm">⚠️ GT &lt; 5 000 — FuelEU kapsamı dışı.</div>}
      <div className="rounded-2xl border border-slate-700/50 bg-slate-800/40">
        <div className="p-8" ref={reportRef}>
          <div style={{textAlign:'center',marginBottom:24}}><h1 className="text-xl font-bold text-slate-100">FuelEU MARITIME COMPLIANCE REPORT</h1><p className="text-slate-400 text-sm mt-2">Regulation (EU) 2023/1805</p></div>
          <div className="rounded-xl bg-slate-700/30 p-4 mb-6 text-sm space-y-1">
            <div className="flex justify-between"><span className="text-slate-400">Company:</span><span className="font-semibold">{company?.name}</span></div>
            <div className="flex justify-between"><span className="text-slate-400">IMO Co.:</span><span className="font-semibold">{company?.imoCompanyNo||'—'}</span></div>
            <div className="flex justify-between"><span className="text-slate-400">Prepared:</span><span className="font-semibold">{session?.userName} ({roleLabel})</span></div>
            <div className="flex justify-between"><span className="text-slate-400">Date:</span><span className="font-semibold">{reportDate}</span></div>
          </div>
          <h2 className={sH}>1. Vessel & Reporting</h2>
          <table className="w-full text-sm"><thead><tr><th className={thC} style={{width:'40%'}}>Item</th><th className={thC}>Description</th></tr></thead>
            <tbody>{[['Vessel',ship.name],['IMO',ship.imoNumber||'—'],['Type',ship.type],['GT',(ship.grossTonnage||0).toLocaleString()],['Year',reportYear],['Period',minDate+' – '+maxDate],['GWP',gwpVersion+' — '+gwp.label]].map(([k,v])=><tr key={k}><td className={tdL}>{k}</td><td className={tdV}>{v}</td></tr>)}</tbody>
          </table>
          {fuelEU ? (<>
            <h2 className={sH}>2. GHG Intensity & Compliance</h2>
            <div className={`rounded-xl p-5 text-center mb-4 ${fuelEU.isCompliant?'bg-emerald-500/10 border border-emerald-500/30':'bg-red-500/10 border border-red-500/30'}`}>
              <p className={`text-3xl font-bold ${fuelEU.isCompliant?'text-emerald-300':'text-red-400'}`}>{fuelEU.isCompliant?'✓ COMPLIANT':'✗ NON-COMPLIANT'}</p>
              <p className="text-slate-400 text-sm mt-2">Attained: {fuelEU.ghgIntensity.toFixed(4)} {fuelEU.isCompliant?'≤':'>'} Target: {fuelEU.target.limit.toFixed(2)} gCO₂eq/MJ</p>
            </div>
            <table className="w-full text-sm"><thead><tr><th className={thC} style={{width:'50%'}}>Parameter</th><th className={thC}>Value</th></tr></thead>
              <tbody>
                <tr><td className={tdL}>WtW GHG Intensity</td><td className={tdV+(fuelEU.isCompliant?' text-emerald-300':' text-red-400')}>{fuelEU.ghgIntensity.toFixed(4)} gCO₂eq/MJ</td></tr>
                <tr><td className={tdL}>Target ({reportYear})</td><td className={tdV}>{fuelEU.target.limit.toFixed(2)} gCO₂eq/MJ ({(fuelEU.target.reduction*100).toFixed(1)}%↓)</td></tr>
                <tr><td className={tdL}>In-Scope Energy</td><td className={tdV}>{fmt(fuelEU.totalEnergyInScope)} MJ</td></tr>
                <tr><td className={tdL}>Compliance Balance</td><td className={tdV+(fuelEU.isCompliant?' text-emerald-300':' text-red-400')}>{fuelEU.complianceBalanceTons>=0?'+':''}{fmt(fuelEU.complianceBalanceTons,2)} tCO₂eq</td></tr>
                <tr><td className={tdL}>Penalty (Article 23)</td><td className={tdV+(fuelEU.penalty>0?' text-red-400':'')}>€{fmt(fuelEU.penalty)}</td></tr>
              </tbody>
            </table>
          </>) : <div className="rounded-xl bg-slate-700/20 p-8 text-center mt-6"><AlertCircle className="w-14 h-14 mx-auto mb-3 text-slate-500 opacity-30"/><p className="text-slate-500">{!scope.fuelEU?'GT < 5 000 — kapsam dışı.':'AB içi/Yarı AB sefer ekleyin.'}</p></div>}
          <div className="mt-8 pt-4 border-t border-slate-700/40">
            <p className="text-slate-500 text-xs">{company?.name} tarafından Ship Carbon Pro ile oluşturulmuştur. {REPORT_FOOTER_TEXT}</p>
            <p className="text-slate-500 text-xs mt-1">{BDN_DISCLAIMER}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 13 — ŞİRKET YÖNETİMİ
   ═══════════════════════════════════════════════════════════════════ */
function CompanySettingsView({ company, session, fleet, voyages, auditLog, onLogout }) {
  const [oldPin, setOldPin] = useState(''); const [newPin, setNewPin] = useState(''); const [newPin2, setNewPin2] = useState(''); const [pinMsg, setPinMsg] = useState('');
  const [delConfirm, setDelConfirm] = useState(''); const [showDelModal, setShowDelModal] = useState(false);
  const iC = "w-full bg-slate-700/50 border border-slate-600 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none";

  const handlePinChange = async () => {
    setPinMsg('');
    if (!oldPin || oldPin.length < 4) return setPinMsg('Mevcut PIN gerekli.');
    if (!newPin || newPin.length < 4) return setPinMsg('Yeni PIN en az 4 hane olmalı.');
    if (newPin !== newPin2) return setPinMsg("Yeni PIN'ler eşleşmiyor.");
    const oldHash = await hashPin(oldPin);
    if (oldHash !== company.pinHash) return setPinMsg('Mevcut PIN hatalı.');
    const newHash = await hashPin(newPin);
    const updated = { ...company, pinHash: newHash };
    await store.set(`co:${company.id}:meta`, updated, true);
    setPinMsg('✓ PIN başarıyla değiştirildi.'); setOldPin(''); setNewPin(''); setNewPin2('');
  };

  const handleExportAll = () => {
    const data = { company: { name: company.name, imoCompanyNo: company.imoCompanyNo }, fleet, voyages, auditLog, exportedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = `shipcarbon-${company.name}-${Date.now()}.json`; a.click();
  };

  const handleDeleteCompany = async () => {
    if (delConfirm.trim() !== company.name) return;
    const cId = company.id;
    await store.del(`co:${cId}:fleet`); await store.del(`co:${cId}:voyages`); await store.del(`co:${cId}:bdn`); await store.del(`co:${cId}:auditlog`); await store.del(`co:${cId}:settings`); await store.del(`co:${cId}:verifier_sessions`);
    const meta = await store.get(`co:${cId}:meta`, true);
    if (meta) { meta.isActive = false; await store.set(`co:${cId}:meta`, meta, true); }
    onLogout();
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl p-6 bg-gradient-to-br from-amber-500/15 to-orange-500/15 border border-amber-500/25">
        <h2 className="text-2xl font-bold flex items-center gap-3">⚙️ Şirket Yönetimi — {company?.name}</h2>
      </div>
      <div className="rounded-2xl p-5 border bg-slate-800/40 border-slate-700/50 space-y-2">
        <h3 className="font-bold text-lg mb-3">Şirket Bilgileri</h3>
        {[['Şirket Adı', company?.name], ['IMO No', company?.imoCompanyNo || '—'], ['Ülke', company?.country || '—'], ['Kayıt Tarihi', company?.createdAt?.substring(0,10)], ['Plan', company?.plan]].map(([k,v]) => (
          <div key={k} className="flex justify-between text-sm"><span className="text-slate-400">{k}</span><span className="font-semibold">{v}</span></div>
        ))}
      </div>
      <div className="rounded-2xl p-5 border bg-slate-800/40 border-slate-700/50 space-y-3">
        <h3 className="font-bold text-lg mb-3">PIN Değiştir</h3>
        <input type="password" value={oldPin} onChange={e=>setOldPin(e.target.value)} className={iC} placeholder="Mevcut PIN"/>
        <div className="grid grid-cols-2 gap-3">
          <input type="password" value={newPin} onChange={e=>setNewPin(e.target.value)} className={iC} placeholder="Yeni PIN"/>
          <input type="password" value={newPin2} onChange={e=>setNewPin2(e.target.value)} className={iC} placeholder="Yeni PIN Tekrar"/>
        </div>
        {pinMsg && <p className={`text-sm ${pinMsg.startsWith('✓')?'text-emerald-400':'text-red-400'}`}>{pinMsg}</p>}
        <button onClick={handlePinChange} className="bg-amber-500 hover:bg-amber-400 text-white font-semibold rounded-xl px-5 py-2.5 text-sm">Değiştir</button>
      </div>
      <div className="rounded-2xl p-5 border bg-slate-800/40 border-slate-700/50 space-y-3">
        <h3 className="font-bold text-lg mb-3">Veri Yönetimi</h3>
        <button onClick={handleExportAll} className="bg-slate-700/50 border border-slate-600 rounded-xl px-5 py-2.5 text-sm text-slate-300 hover:text-white">📤 Tüm Veriyi JSON Olarak Dışa Aktar</button>
        <button onClick={() => setShowDelModal(true)} className="bg-red-500/10 border border-red-500/30 rounded-xl px-5 py-2.5 text-sm text-red-400 hover:text-red-300">🗑️ Tüm Şirket Verisini Sil</button>
      </div>
      {showDelModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4" onClick={() => setShowDelModal(false)}>
          <div className="bg-slate-800 rounded-2xl p-6 max-w-sm w-full border border-red-500/30" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-red-400 mb-3">⚠️ Geri Alınamaz İşlem</h3>
            <p className="text-sm text-slate-300 mb-4">Tüm şirket verileri kalıcı olarak silinecektir. Onaylamak için şirket adını yazın:</p>
            <input type="text" value={delConfirm} onChange={e => setDelConfirm(e.target.value)} className={iC} placeholder={company?.name}/>
            <div className="flex gap-3 mt-4">
              <button onClick={handleDeleteCompany} disabled={delConfirm.trim() !== company?.name} className="flex-1 bg-red-500 disabled:bg-slate-600 text-white font-semibold rounded-xl py-2.5 text-sm disabled:cursor-not-allowed">Kalıcı Olarak Sil</button>
              <button onClick={() => setShowDelModal(false)} className="px-4 bg-slate-700 text-white rounded-xl py-2.5 text-sm">İptal</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 14 — ANA UYGULAMA (Tüm state yönetimi)
   ═══════════════════════════════════════════════════════════════════ */
function ShipCarbonApp({ session, company, onLogout }) {
  const [activeView, setActiveView] = useState('dashboard');
  const [fleet, setFleet] = useState([]);
  const [selectedShip, setSelectedShip] = useState('');
  const [voyages, setVoyages] = useState([]);
  const [bdnList, setBdnList] = useState([]);
  const [whatIfScenarios, setWhatIfScenarios] = useState([]);
  const [showAddVoyage, setShowAddVoyage] = useState(false);
  const [showAddShip, setShowAddShip] = useState(false);
  const [carbonPrice, setCarbonPrice] = useState(84);
  const [gwpVersion, setGwpVersion] = useState(FUELEU_GWP_DEFAULT);
  const [newVoyage, setNewVoyage] = useState({ date:'', distance:'', dwt:'', routeType:'AB içi', fuelType:'HFO', from:'', to:'', fuelAmount:'', portFuelAmount:'', fcVoyageDeduction:'', reeferKwh:'', fcBoiler:'', fcOthers:'', stsSts:false, speedOverride:'' });
  const [newShip, setNewShip] = useState({ name:'', imoNumber:'', type:'Bulk Carrier', dailyFuel:'', capacityDWT:'', grossTonnage:'' });
  const [showCorrectionPanel, setShowCorrectionPanel] = useState(false);
  const [auditLog, setAuditLog] = useState([]);
  const [dataLoaded, setDataLoaded] = useState(false);

  const imoValidation = useMemo(() => validateIMO(newShip.imoNumber), [newShip.imoNumber]);

  const can = useCallback((action) => {
    const role = ROLES[session?.role]; if(!role) return false;
    if(role.can.includes('all')) return true; return role.can.includes(action);
  }, [session]);

  // Veri yükleme
  useEffect(() => {
    if (!session?.companyId) return;
    const cId = session.companyId;
    const load = async () => {
      const [savedFleet, savedVoyages, savedSettings, savedAudit, savedBdn] = await Promise.all([
        store.get(`co:${cId}:fleet`), store.get(`co:${cId}:voyages`), store.get(`co:${cId}:settings`),
        store.get(`co:${cId}:auditlog`), store.get(`co:${cId}:bdn`),
      ]);
      if (savedFleet?.length > 0) { setFleet(savedFleet); setSelectedShip(savedFleet[0].id); }
      if (savedVoyages) setVoyages(savedVoyages);
      if (savedSettings) setCarbonPrice(savedSettings.carbonPrice || 84);
      if (savedAudit) setAuditLog(savedAudit);
      if (savedBdn) setBdnList(savedBdn);
      setDataLoaded(true);
    };
    load();
    setAuditLog(prev => [{ id:'log-'+Date.now(), ts:new Date().toISOString(), user:session.userName, role:session.role, action:'LOGIN', entityId:null, details:(ROLES[session.role]?.label||'')+' girişi' }, ...prev.slice(0,499)]);
  }, [session]);

  // Veri kaydetme
  useEffect(() => { if(!session?.companyId||!dataLoaded) return; store.set(`co:${session.companyId}:fleet`, fleet); }, [fleet, dataLoaded]);
  useEffect(() => { if(!session?.companyId||!dataLoaded) return; store.set(`co:${session.companyId}:voyages`, voyages); }, [voyages, dataLoaded]);
  useEffect(() => { if(!session?.companyId||!dataLoaded) return; store.set(`co:${session.companyId}:settings`, { carbonPrice }); }, [carbonPrice, dataLoaded]);
  useEffect(() => { if(!session?.companyId||auditLog.length===0) return; store.set(`co:${session.companyId}:auditlog`, auditLog.slice(0,500)); }, [auditLog]);

  const addLog = useCallback(async (action, entityId, details) => {
    const entry = { id:'log-'+Date.now(), ts:new Date().toISOString(), user:session?.userName||'?', role:session?.role||'?', action, entityId:entityId||null, details:details||'' };
    // Hash zinciri ekle
    const chain = await buildChainEntry({ user:entry.user, action, entityId, details }, session?.companyId, 'audit');
    entry.entryHash = chain.entryHash; entry.prevHash = chain.prevHash; entry.chainSeq = chain.seq;
    await saveChainEntry(session?.companyId, 'audit', chain);
    setAuditLog(prev => [entry, ...prev.slice(0,499)]);
  }, [session]);

  const currentShip = fleet.find(s => s.id === selectedShip);
  const computedFuel = useMemo(() => {
    if(!currentShip||!newVoyage.distance) return 0;
    return calculateFuelAmount(newVoyage.distance, newVoyage.dwt, currentShip.type, newVoyage.fuelType, currentShip.dailyFuel, newVoyage.speedOverride);
  }, [newVoyage.distance, newVoyage.dwt, newVoyage.fuelType, newVoyage.speedOverride, selectedShip, fleet]);

  const summary = useMemo(() => {
    const ship = fleet.find(s=>s.id===selectedShip); const sv = voyages.filter(v=>v.shipId===selectedShip);
    if(!ship||sv.length===0) return { totalCO2:0, totalCO2eq:0, totalCost:0, totalDistance:0, totalFuel:0, avgCII:0, ciiDWT:0, overallCIIResult:{grade:'-',label:'Veri yok',required:0,boundaries:null,disclaimer:false}, voyageCount:0, euCost:0, halfEuCost:0, monthlyData:[], routeBreakdown:[], latestYear:new Date().getFullYear().toString() };
    let totalCO2=0,totalCO2eq=0,totalCost=0,totalDistance=0,totalFuel=0,dwtDistSum=0,euCost=0,halfEuCost=0,correctedCO2gSum=0;
    const monthlyMap={}, routeMap={'AB içi':0,'Yarı AB':0,'AB dışı':0};
    sv.forEach(v => { const r=calculateVoyageEmissions(v,ship,carbonPrice); const dist=parseFloat(v.distance)||0; const dwt=parseFloat(v.dwt)||0; totalCO2+=r.totalCO2; totalCO2eq+=r.totalCO2eq; totalCost+=r.carbonCost; totalDistance+=dist; totalFuel+=r.fuel; dwtDistSum+=(ship.capacityDWT||dwt)*dist; if(v.routeType==='AB içi')euCost+=r.carbonCost; else if(v.routeType==='Yarı AB')halfEuCost+=r.carbonCost; const m=v.date.substring(0,7); if(!monthlyMap[m])monthlyMap[m]={month:m,co2:0,cost:0}; monthlyMap[m].co2+=r.totalCO2; monthlyMap[m].cost+=r.carbonCost; routeMap[v.routeType]+=r.totalCO2;
      // CII düzeltme: sefer bazlı düzeltilmiş CO2 topla
      const factors=FUEL_GHG_FACTORS[v.fuelType]||FUEL_GHG_FACTORS['HFO'];
      const rawCO2g=r.fuel*factors.co2*1000000;
      const fcDed=(parseFloat(v.fcVoyageDeduction)||0)*factors.co2*1000000;
      const fcBoil=(parseFloat(v.fcBoiler)||0)*factors.co2*1000000;
      const fcOth=(parseFloat(v.fcOthers)||0)*factors.co2*1000000;
      const fcEl=(parseFloat(v.fcElectrical)||0)*1000000;
      correctedCO2gSum+=Math.max(0,rawCO2g-fcDed-fcBoil-fcOth-fcEl);
    });
    const avgCII=dwtDistSum>0?correctedCO2gSum/dwtDistSum:0;
    const ciiDWT=ship.capacityDWT||(totalDistance>0?dwtDistSum/totalDistance:0);
    const latestYear=sv[sv.length-1].date.substring(0,4);
    const overallCIIResult=getCIIGrade(avgCII,ciiDWT,ship.type,latestYear);
    return { totalCO2,totalCO2eq,totalCost,totalDistance,totalFuel,avgCII,ciiDWT,overallCIIResult,euCost,halfEuCost,voyageCount:sv.length, monthlyData:Object.values(monthlyMap).sort((a,b)=>a.month.localeCompare(b.month)), routeBreakdown:Object.entries(routeMap).filter(([,v])=>v>0).map(([name,value])=>({name,value:Math.round(value)})), latestYear };
  }, [voyages, selectedShip, fleet, carbonPrice]);

  const handleAddVoyage = async () => {
    if(!newVoyage.distance||!newVoyage.dwt) return alert('Mesafe ve DWT girin');
    const ship=fleet.find(s=>s.id===selectedShip); if(!ship) return;
    const autoFuel=calculateFuelAmount(newVoyage.distance,newVoyage.dwt,ship.type,newVoyage.fuelType,ship.dailyFuel,newVoyage.speedOverride);
    const finalFuel=newVoyage.fuelAmount?parseFloat(newVoyage.fuelAmount):autoFuel; if(finalFuel<=0) return alert('Yakıt hesaplanamadı');
    const reeferKwh=parseFloat(newVoyage.reeferKwh)||0; const fcElectrical=reeferKwh>0?(reeferKwh*200/1000000):0;
    const id='v-'+Date.now();
    const voyageData = { id, shipId:selectedShip, date:newVoyage.date||new Date().toISOString().split('T')[0], distance:newVoyage.distance, dwt:newVoyage.dwt, routeType:newVoyage.routeType, fuelType:newVoyage.fuelType, from:newVoyage.from, to:newVoyage.to, fuelAmount:finalFuel.toFixed(2), speedKnot:newVoyage.speedOverride||'', portFuelAmount:newVoyage.portFuelAmount||'', fcVoyageDeduction:newVoyage.fcVoyageDeduction||'', fcElectrical:fcElectrical>0?fcElectrical.toFixed(4):'', reeferKwh:newVoyage.reeferKwh||'', fcBoiler:newVoyage.fcBoiler||'', fcOthers:newVoyage.fcOthers||'', stsSts:newVoyage.stsSts||false, bdnId:null, bdnVerified:false };
    // Hash zinciri
    const chain = await buildChainEntry({ id, shipId:selectedShip, date:voyageData.date, distance:newVoyage.distance, fuelType:voyageData.fuelType, fuelAmount:finalFuel }, session.companyId, 'voyages');
    voyageData.entryHash = chain.entryHash; voyageData.prevHash = chain.prevHash; voyageData.chainSeq = chain.seq;
    await saveChainEntry(session.companyId, 'voyages', chain);
    setVoyages(prev => [...prev, voyageData]);
    addLog('CREATE_VOYAGE', id, `${newVoyage.from||'?'}→${newVoyage.to||'?'}, ${newVoyage.distance}nm, seq=${chain.seq}`);
    setNewVoyage({ date:'', distance:'', dwt:'', routeType:'AB içi', fuelType:'HFO', from:'', to:'', fuelAmount:'', portFuelAmount:'', fcVoyageDeduction:'', reeferKwh:'', fcBoiler:'', fcOthers:'', stsSts:false, speedOverride:'' });
    setShowAddVoyage(false); setShowCorrectionPanel(false);
  };

  const handleAddShip = () => {
    if(!newShip.name) return alert('Gemi adı girin');
    if(!newShip.capacityDWT||parseFloat(newShip.capacityDWT)<=0) return alert('DWT girin');
    if(newShip.imoNumber&&!imoValidation.valid) return alert('IMO hatalı: '+imoValidation.msg);
    const id='s-'+Date.now();
    const shipData = { id, name:newShip.name, imoNumber:newShip.imoNumber, type:newShip.type, capacityDWT:parseFloat(newShip.capacityDWT), grossTonnage:parseFloat(newShip.grossTonnage)||0, active:true };
    if(newShip.dailyFuel&&parseFloat(newShip.dailyFuel)>0) shipData.dailyFuel=parseFloat(newShip.dailyFuel);
    setFleet(prev => [...prev, shipData]); if(!selectedShip) setSelectedShip(id);
    addLog('CREATE_SHIP', id, newShip.name);
    setNewShip({ name:'', imoNumber:'', type:'Bulk Carrier', dailyFuel:'', capacityDWT:'', grossTonnage:'' }); setShowAddShip(false);
  };

  const handleDeleteVoyage = (v) => {
    setVoyages(prev => prev.filter(x => x.id !== v.id));
    addLog('DELETE_VOYAGE', v.id, `${v.from||'?'}→${v.to||'?'} silindi`);
  };

  const runWhatIf = (type, value) => {
    let s={...summary}; let desc='';
    if(type==='speed'){const pct=Math.min(Math.max(parseFloat(value)||0,0),99);const sr=1-pct/100;const fr=Math.pow(sr,3);s={...s,totalFuel:summary.totalFuel*fr,totalCO2:summary.totalCO2*fr,totalCost:summary.totalCost*fr};desc=`Hız ${pct}% azaltılırsa`;}
    else if(type==='fuel'){const currentEF=summary.totalFuel>0?summary.totalCO2/summary.totalFuel:3.114;const newEF=FUEL_EMISSION_FACTORS[value]||3.114;const ratio=newEF/currentEF;s={...s,totalCO2:summary.totalCO2*ratio,totalCost:summary.totalCost*ratio};desc=value+' yakıta geçilirse';}
    else if(type==='route'){const pct=Math.min(Math.max(parseFloat(value)||0,0),100);const euCost=summary.euCost+summary.halfEuCost;s={...s,totalCost:summary.totalCost-euCost*pct/100};desc='EU rotaları %'+pct+' azaltılırsa';}
    else if(type==='price'){const np=parseFloat(value)||0;const ratio=carbonPrice>0?np/carbonPrice:0;s={...s,totalCost:summary.totalCost*ratio};desc='Karbon fiyatı €'+value+' olursa';}
    return { desc, savings:{co2:summary.totalCO2-s.totalCO2, cost:summary.totalCost-s.totalCost}, current:summary };
  };

  const shipVoyages = voyages.filter(v=>v.shipId===selectedShip).sort((a,b)=>new Date(b.date)-new Date(a.date));
  const inputCls = "w-full bg-slate-700/50 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none transition-colors";
  const navBtn = (v) => activeView===v ? "px-4 py-2 rounded-xl font-semibold text-sm bg-cyan-500 text-white shadow-lg shadow-cyan-500/25" : "px-4 py-2 rounded-xl font-semibold text-sm text-slate-400 hover:text-white hover:bg-slate-700/50";
  const currentScope = getComplianceScope(currentShip);
  const latestYearInt = parseInt(summary.latestYear)||2024;
  const dashEmissionLabel = latestYearInt>=2026?'tCO₂eq':'tCO₂';
  const roleInfo = ROLES[session?.role] || {};

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-blue-950 text-white">
      {/* HEADER */}
      <header className="sticky top-0 z-50 bg-slate-900/80 backdrop-blur-xl border-b border-slate-700/50">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-3">
            <div className="bg-gradient-to-br from-cyan-500 to-blue-600 p-2.5 rounded-xl"><Ship className="w-6 h-6 text-white"/></div>
            <div><h1 className="text-lg font-bold leading-tight">Ship Carbon Pro</h1><p className="text-cyan-400 text-xs">{company?.name}</p></div>
          </div>
          <div className="flex items-center gap-1 flex-wrap">
            {[['dashboard','Dashboard'],['fleet','Filo']].map(([v,l])=><button key={v} onClick={()=>setActiveView(v)} className={navBtn(v)}>{l}</button>)}
            {can('upload_bdn')&&<button onClick={()=>setActiveView('bdn')} className={navBtn('bdn')}>📄 BDN</button>}
            {can('view_whatif')&&<button onClick={()=>setActiveView('what-if')} className={navBtn('what-if')}>What-If</button>}
            {can('view_report')&&<button onClick={()=>setActiveView('report')} className={navBtn('report')}>ETS Raporu</button>}
            {can('view_report')&&<button onClick={()=>setActiveView('fueleu-report')} className={navBtn('fueleu-report')}>FuelEU</button>}
            {can('view_audit')&&<button onClick={()=>setActiveView('audit')} className={navBtn('audit')}>📋 Denetim</button>}
            {can('create_verifier')&&<button onClick={()=>setActiveView('verifier')} className={navBtn('verifier')}>🔐 Verifier</button>}
            {session?.role==='company_admin'&&<button onClick={()=>setActiveView('company-settings')} className={navBtn('company-settings')}>⚙️</button>}
            <div className="h-6 w-px bg-slate-700 mx-1"/>
            <span className="text-xs text-slate-400">{roleInfo.badge} {session?.userName} — <span className="text-slate-500">{roleInfo.label}</span></span>
            <button onClick={()=>{addLog('LOGOUT',null,'Çıkış'); setTimeout(onLogout,200);}} className="ml-1 text-slate-400 hover:text-red-400 transition-colors" title="Çıkış"><LogOut className="w-4 h-4"/></button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {/* Ship selector */}
        {['dashboard','what-if','report','fueleu-report'].includes(activeView) && fleet.length>0 && (
          <div className="rounded-2xl p-4 border bg-slate-800/40 border-slate-700/50 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Ship className="w-5 h-5 text-cyan-400"/>
              <select value={selectedShip} onChange={e=>setSelectedShip(e.target.value)} className="bg-slate-700/50 border border-slate-600 rounded-xl px-3 py-2 text-white text-sm font-semibold focus:outline-none">
                {fleet.map(s=><option key={s.id} value={s.id}>{s.name} ({s.type})</option>)}
              </select>
              {currentShip && <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${currentScope.gt>=5000?'bg-emerald-500/20 text-emerald-300':'bg-yellow-500/20 text-yellow-300'}`}>{currentScope.gt>=5000?'CII ✓ | ETS ✓ | FuelEU ✓':'GT < 5000'}</span>}
            </div>
            {can('edit_settings') && <div className="flex items-center gap-2 text-sm"><span className="text-slate-400">Karbon:</span><input type="number" min="0" value={carbonPrice} onChange={e=>{const v=parseFloat(e.target.value);setCarbonPrice(v>=0?v:0); addLog('UPDATE_SETTINGS',null,'Karbon fiyatı: €'+e.target.value);}} className="w-20 bg-slate-700/50 border border-slate-600 rounded-lg px-2 py-1.5 text-white text-center focus:outline-none"/><span className="text-slate-400">€/{dashEmissionLabel}</span></div>}
          </div>
        )}

        {/* Empty fleet */}
        {fleet.length===0 && activeView==='dashboard' && (
          <div className="text-center py-20"><Ship className="w-16 h-16 mx-auto mb-4 text-slate-600"/><h3 className="text-xl font-bold mb-2">Filo Boş</h3><p className="text-slate-400 mb-4">Başlamak için ilk geminizi ekleyin.</p>{can('create_ship')&&<button onClick={()=>setShowAddShip(true)} className="bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold rounded-xl px-6 py-3"><Plus className="w-4 h-4 inline mr-2"/>Yeni Gemi</button>}</div>
        )}

        {/* DASHBOARD */}
        {activeView==='dashboard' && fleet.length>0 && (
          <div className="space-y-6">
            {currentShip&&!currentScope.euEts&&<div className="rounded-xl bg-yellow-500/10 border border-yellow-500/30 p-4 text-yellow-200 text-sm">⚠️ Bu gemi (GT: {currentScope.gt.toLocaleString()} &lt; 5 000) kapsam dışındadır.</div>}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { icon:Ship, label:'Toplam Mesafe', value:summary.totalDistance.toLocaleString('tr-TR')+' nm', sub:summary.voyageCount+' sefer', g:'from-blue-500/15 to-cyan-500/15', b:'border-blue-500/25', ic:'text-blue-400' },
                { icon:TrendingUp, label:'Toplam Emisyon', value:summary.totalCO2.toLocaleString('tr-TR',{maximumFractionDigits:0})+' t', sub:'CO₂', g:'from-purple-500/15 to-pink-500/15', b:'border-purple-500/25', ic:'text-purple-400' },
                { icon:DollarSign, label:'Karbon Maliyeti', value:'€'+(summary.totalCost/1000).toFixed(0)+'k', sub:'EU ETS', g:'from-red-500/15 to-orange-500/15', b:'border-red-500/25', ic:'text-red-400' },
                { icon:Activity, label:'Ort. CII (AER)', value:summary.voyageCount>0?summary.avgCII.toFixed(2):'—', sub:summary.voyageCount===0?'Veri yok':summary.overallCIIResult.label, g:summary.voyageCount===0?'from-slate-500/15 to-slate-500/15':summary.overallCIIResult.grade==='A'||summary.overallCIIResult.grade==='B'?'from-green-500/15 to-emerald-500/15':summary.overallCIIResult.grade==='C'?'from-yellow-500/15 to-amber-500/15':'from-red-500/15 to-pink-500/15', b:summary.voyageCount===0?'border-slate-500/25':summary.overallCIIResult.grade==='A'||summary.overallCIIResult.grade==='B'?'border-green-500/25':summary.overallCIIResult.grade==='C'?'border-yellow-500/25':'border-red-500/25', ic:'text-emerald-400' },
              ].map((c,i)=>{ const Icon=c.icon; return <div key={i} className={`rounded-2xl p-5 border bg-gradient-to-br ${c.g} ${c.b}`}><div className="flex items-center justify-between mb-3"><Icon className={`w-7 h-7 ${c.ic}`}/><span className="text-slate-400 text-xs font-semibold">{c.sub}</span></div><p className="text-2xl font-bold">{c.value}</p><p className="text-slate-400 text-xs mt-1">{c.label}</p></div>; })}
            </div>
            {summary.voyageCount>0&&<p className="text-slate-500 text-xs px-1">{CII_ANNUAL_DISCLAIMER}</p>}

            {/* BDN durumu özeti */}
            {(() => {
              const sv = voyages.filter(v=>v.shipId===selectedShip);
              const bdnOk = sv.filter(v=>v.bdnVerified).length;
              return sv.length > 0 && (
                <div className={`rounded-xl p-4 border text-sm flex items-center justify-between ${bdnOk===sv.length?'bg-emerald-500/10 border-emerald-500/25 text-emerald-300':'bg-orange-500/10 border-orange-500/25 text-orange-300'}`}>
                  <div className="flex items-center gap-2">
                    {bdnOk===sv.length ? <CheckCircle className="w-4 h-4"/> : <AlertCircle className="w-4 h-4"/>}
                    <span>BDN Doğrulama: {bdnOk}/{sv.length} sefer</span>
                  </div>
                  {bdnOk < sv.length && can('upload_bdn') && <button onClick={()=>setActiveView('bdn')} className="text-xs bg-orange-500/20 hover:bg-orange-500/30 px-3 py-1 rounded-lg font-semibold">BDN Yönet →</button>}
                </div>
              );
            })()}

            {/* FuelEU card */}
            {(()=>{ const sv=voyages.filter(v=>v.shipId===selectedShip); const yr=sv.length>0?sv[0].date.substring(0,4):new Date().getFullYear().toString(); const fuelEUData=calculateFuelEUCompliance(sv,currentShip,yr,gwpVersion); if(!fuelEUData) return null; return (
              <div className={`rounded-2xl p-5 border cursor-pointer hover:scale-[1.005] transition-all ${fuelEUData.isCompliant?"bg-gradient-to-br from-emerald-500/15 to-green-500/15 border-emerald-500/25":"bg-gradient-to-br from-red-500/15 to-orange-500/15 border-red-500/25"}`} onClick={()=>can('view_report')&&setActiveView('fueleu-report')}>
                <div className="flex items-center justify-between mb-2"><h3 className="text-base font-bold flex items-center gap-2"><Leaf className="w-5 h-5 text-emerald-400"/>FuelEU Maritime</h3><span className={`px-3 py-1 rounded-full text-xs font-bold ${fuelEUData.isCompliant?"bg-emerald-500/20 text-emerald-300":"bg-red-500/20 text-red-300"}`}>{fuelEUData.isCompliant?'✓ Uyumlu':'✗ Uyumsuz'}</span></div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
                  {[['GHG Hedef',fuelEUData.target.limit.toFixed(2),'gCO₂eq/MJ',false],['GHG Gerçekleşen',fuelEUData.ghgIntensity.toFixed(2),'gCO₂eq/MJ',!fuelEUData.isCompliant],['Uyum',(fuelEUData.complianceBalanceTons>=0?'+':'')+fuelEUData.complianceBalanceTons.toFixed(1)+' t',fuelEUData.isCompliant?'Fazla':'Açık',!fuelEUData.isCompliant],['Ceza','€'+(fuelEUData.penalty/1000).toFixed(0)+'k','Tahmini',fuelEUData.penalty>0]].map(([l,v,s,warn],i)=>(<div key={i} className="text-center"><p className="text-xs text-slate-400">{l}</p><p className={`text-sm font-bold ${warn?"text-red-400":"text-slate-300"}`}>{v}</p><p className="text-[10px] text-slate-500">{s}</p></div>))}
                </div>
              </div>);})()}

            {/* Charts */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-2xl p-5 border bg-slate-800/40 border-slate-700/50"><h3 className="text-lg font-bold mb-4 flex items-center gap-2"><TrendingUp className="w-5 h-5 text-cyan-400"/>Aylık CO₂</h3>{summary.monthlyData.length>0?<ResponsiveContainer width="100%" height={240}><AreaChart data={summary.monthlyData}><defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#06b6d4" stopOpacity={0.6}/><stop offset="95%" stopColor="#06b6d4" stopOpacity={0}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" stroke="#334155"/><XAxis dataKey="month" stroke="#64748b" tick={{fontSize:11}}/><YAxis stroke="#64748b" tick={{fontSize:11}}/><Tooltip contentStyle={{backgroundColor:'#1e293b',border:'1px solid #334155',borderRadius:'12px',fontSize:12}}/><Area type="monotone" dataKey="co2" stroke="#06b6d4" strokeWidth={2} fill="url(#cg)"/></AreaChart></ResponsiveContainer>:<div className="h-60 flex items-center justify-center text-slate-500">Henüz veri yok</div>}</div>
              <div className="rounded-2xl p-5 border bg-slate-800/40 border-slate-700/50"><h3 className="text-lg font-bold mb-4 flex items-center gap-2"><PieChart className="w-5 h-5 text-cyan-400"/>Rota Bazlı CO₂</h3>{summary.routeBreakdown.length>0?<ResponsiveContainer width="100%" height={240}><RechartsPie><Pie data={summary.routeBreakdown} cx="50%" cy="50%" labelLine={false} label={({name,percent})=>name+' '+(percent*100).toFixed(0)+'%'} outerRadius={80} dataKey="value">{summary.routeBreakdown.map((_,i)=><Cell key={i} fill={COLORS[i%COLORS.length]}/>)}</Pie><Tooltip/></RechartsPie></ResponsiveContainer>:<div className="h-60 flex items-center justify-center text-slate-500">Henüz veri yok</div>}</div>
            </div>

            {/* Voyage list */}
            <div className="rounded-2xl p-5 border bg-slate-800/40 border-slate-700/50">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold flex items-center gap-2"><Anchor className="w-5 h-5 text-cyan-400"/>Son Seferler</h3>
                {can('create_voyage')&&<button onClick={()=>{setNewVoyage({date:new Date().toISOString().split('T')[0],distance:'',dwt:'',routeType:'AB içi',fuelType:'HFO',from:'',to:'',fuelAmount:'',portFuelAmount:'',fcVoyageDeduction:'',reeferKwh:'',fcBoiler:'',fcOthers:'',stsSts:false,speedOverride:''});setShowAddVoyage(true);}} className="bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold rounded-xl px-4 py-2 text-sm flex items-center gap-2"><Plus className="w-4 h-4"/>Yeni Sefer</button>}
              </div>
              {shipVoyages.length>0?(
                <div className="space-y-2">{shipVoyages.slice(0,8).map(v=>{const r=calculateVoyageEmissions(v,currentShip,carbonPrice); return (
                  <div key={v.id} className="bg-slate-700/25 rounded-xl p-4 flex items-center gap-4 hover:bg-slate-700/40 transition-colors">
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-slate-600/50 text-cyan-300 font-bold text-xs flex-shrink-0">{v.fuelType}</div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-sm truncate">{v.from||'—'} → {v.to||'—'}</p>
                      <p className="text-slate-400 text-xs mt-0.5">{v.date} · {v.distance}nm · {(parseFloat(v.fuelAmount)||0).toFixed(1)}t</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        <p className="text-xs" style={{color:r.riskStatus.startsWith('🔴')?'#f87171':r.riskStatus.startsWith('🟠')?'#fb923c':r.riskStatus.startsWith('🟢')?'#4ade80':'#94a3b8'}}>{r.riskStatus.split(':')[0]}</p>
                        {v.bdnVerified ? <span className="text-[10px] text-emerald-400 bg-emerald-500/15 px-1.5 py-0.5 rounded">BDN ✓</span> : <span className="text-[10px] text-orange-400 bg-orange-500/15 px-1.5 py-0.5 rounded">BDN —</span>}
                        {v.chainSeq && <span className="text-[10px] text-slate-500">#{v.chainSeq}</span>}
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0"><p className="font-bold text-sm">€{r.carbonCost.toLocaleString('tr-TR',{maximumFractionDigits:0})}</p><p className="text-slate-400 text-xs">{r.totalCO2.toFixed(0)} tCO₂</p></div>
                    {can('delete_voyage')&&<button onClick={()=>handleDeleteVoyage(v)} className="text-red-400/60 hover:text-red-400 flex-shrink-0"><Trash2 className="w-4 h-4"/></button>}
                  </div>);})}</div>
              ):(<div className="text-center py-16 text-slate-500"><Ship className="w-14 h-14 mx-auto mb-3 opacity-30"/><p>Henüz sefer yok</p></div>)}
            </div>
          </div>
        )}

        {/* FLEET VIEW */}
        {activeView==='fleet' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between"><h2 className="text-2xl font-bold">Filo Yönetimi</h2>{can('create_ship')&&<button onClick={()=>setShowAddShip(true)} className="bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold rounded-xl px-5 py-2.5 text-sm flex items-center gap-2"><Plus className="w-4 h-4"/>Yeni Gemi</button>}</div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {fleet.map(ship=>{const sv=voyages.filter(v=>v.shipId===ship.id); const st=sv.reduce((a,v)=>{const r=calculateVoyageEmissions(v,ship,carbonPrice);return {co2:a.co2+r.totalCO2,cost:a.cost+r.carbonCost,n:a.n+1};},{co2:0,cost:0,n:0}); const isActive=selectedShip===ship.id; const sc=getComplianceScope(ship); return (
                <div key={ship.id} onClick={()=>{setSelectedShip(ship.id);setActiveView('dashboard');}} className={`rounded-2xl p-5 border cursor-pointer transition-all bg-slate-800/40 ${isActive?'border-cyan-500 shadow-lg shadow-cyan-500/10':'border-slate-700/50 hover:border-slate-600'}`}>
                  <div className="flex items-start justify-between mb-4"><div className="flex items-center gap-3"><Ship className="w-7 h-7 text-cyan-400"/><div><h3 className="font-bold">{ship.name}</h3><p className="text-slate-400 text-xs">IMO: {ship.imoNumber||'—'}</p></div></div>{isActive&&<span className="bg-cyan-500 text-white px-2 py-0.5 rounded-lg text-xs font-semibold">Aktif</span>}</div>
                  <div className="mb-3"><span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${sc.gt>=5000?'bg-emerald-500/20 text-emerald-300':'bg-yellow-500/20 text-yellow-300'}`}>{sc.gt>=5000?'CII ✓ | ETS ✓ | FuelEU ✓':'CII — | ETS — | FuelEU —'}</span></div>
                  <div className="space-y-1.5 text-sm">{[['Tip',ship.type],['GT',(ship.grossTonnage||0).toLocaleString()],['DWT',(ship.capacityDWT||'—').toLocaleString()+' t'],['Sefer',st.n],['Maliyet','€'+(st.cost/1000).toFixed(0)+'k']].map(([k,v])=><div key={k} className="flex justify-between"><span className="text-slate-400">{k}</span><span className="font-semibold">{v}</span></div>)}</div>
                </div>);})}
            </div>
          </div>
        )}

        {/* BDN */}
        {activeView==='bdn' && <BDNView bdnList={bdnList} setBdnList={setBdnList} fleet={fleet} voyages={voyages} setVoyages={setVoyages} session={session} company={company} addLog={addLog} can={can}/>}

        {activeView==='what-if'&&can('view_whatif')&&<WhatIfSection summary={summary} runWhatIf={runWhatIf} whatIfScenarios={whatIfScenarios} setWhatIfScenarios={setWhatIfScenarios}/>}
        {activeView==='what-if'&&!can('view_whatif')&&<div className="text-center py-20 text-slate-500"><Shield className="w-12 h-12 mx-auto mb-3 opacity-30"/><p>🔒 Bu bölüme erişim yetkiniz yok.</p></div>}
        {activeView==='report'&&can('view_report')&&<EtsReportView fleet={fleet} selectedShip={selectedShip} voyages={voyages} carbonPrice={carbonPrice} company={company} session={session} bdnList={bdnList}/>}
        {activeView==='fueleu-report'&&can('view_report')&&<FuelEUReportView fleet={fleet} selectedShip={selectedShip} voyages={voyages} carbonPrice={carbonPrice} gwpVersion={gwpVersion} setGwpVersion={setGwpVersion} company={company} session={session}/>}
        {activeView==='audit'&&can('view_audit')&&<AuditTrailView auditLog={auditLog} company={company} session={session}/>}
        {activeView==='verifier'&&<VerifierPortalView fleet={fleet} voyages={voyages} bdnList={bdnList} auditLog={auditLog} company={company} session={session} addLog={addLog} can={can}/>}
        {activeView==='company-settings'&&session?.role==='company_admin'&&<CompanySettingsView company={company} session={session} fleet={fleet} voyages={voyages} auditLog={auditLog} onLogout={onLogout}/>}
      </div>

      {/* ADD VOYAGE MODAL */}
      {showAddVoyage && can('create_voyage') && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={()=>setShowAddVoyage(false)}>
          <div className="bg-slate-800 rounded-2xl p-5 max-w-2xl w-full border border-slate-700 max-h-[90vh] overflow-y-auto" onClick={e=>e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4"><h3 className="text-lg font-bold">Yeni Sefer Ekle</h3><button onClick={()=>setShowAddVoyage(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5"/></button></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div><label className="block text-xs text-slate-300 mb-1">Tarih</label><input type="date" value={newVoyage.date} onChange={e=>setNewVoyage({...newVoyage,date:e.target.value})} className={inputCls}/></div>
              <div><label className="block text-xs text-slate-300 mb-1">Mesafe (nm)</label><input type="number" value={newVoyage.distance} onChange={e=>setNewVoyage({...newVoyage,distance:e.target.value})} className={inputCls} placeholder="2100"/></div>
              <div><label className="block text-xs text-slate-300 mb-1">Kalkış</label><input type="text" value={newVoyage.from} onChange={e=>setNewVoyage({...newVoyage,from:e.target.value})} className={inputCls} placeholder="Rotterdam"/></div>
              <div><label className="block text-xs text-slate-300 mb-1">Varış</label><input type="text" value={newVoyage.to} onChange={e=>setNewVoyage({...newVoyage,to:e.target.value})} className={inputCls} placeholder="Singapore"/></div>
              <div><label className="block text-xs text-slate-300 mb-1">Rota</label><select value={newVoyage.routeType} onChange={e=>setNewVoyage({...newVoyage,routeType:e.target.value})} className={inputCls}><option>AB içi</option><option>Yarı AB</option><option>AB dışı</option></select></div>
              <div><label className="block text-xs text-slate-300 mb-1">Yakıt</label><select value={newVoyage.fuelType} onChange={e=>setNewVoyage({...newVoyage,fuelType:e.target.value})} className={inputCls}><option>HFO</option><option>VLSFO</option><option>MGO</option><option>LNG</option><option value="Methanol">Methanol</option></select></div>
              <div><label className="block text-xs text-slate-300 mb-1">DWT (ton)</label><input type="number" value={newVoyage.dwt} onChange={e=>setNewVoyage({...newVoyage,dwt:e.target.value})} className={inputCls} placeholder="58000"/></div>
              <div><label className="block text-xs text-slate-300 mb-1">⚡ Hız (kn) <span className="text-slate-500">opsiyonel</span></label><input type="number" step="0.1" value={newVoyage.speedOverride} onChange={e=>setNewVoyage({...newVoyage,speedOverride:e.target.value})} className={inputCls} placeholder={currentShip?`Vars: ${SHIP_PROFILES[currentShip.type]?.defaultSpeed||'-'} kn`:'—'}/>{newVoyage.speedOverride&&currentShip&&<p className="text-amber-400 text-xs mt-0.5">Manuel: {newVoyage.speedOverride} kn (vars: {SHIP_PROFILES[currentShip.type]?.defaultSpeed})</p>}</div>
              <div className="sm:col-span-2"><label className="block text-xs text-slate-300 mb-1">Seyir Yakıtı (ton)</label><input type="number" step="0.01" value={newVoyage.fuelAmount} onChange={e=>setNewVoyage({...newVoyage,fuelAmount:e.target.value})} className={inputCls} placeholder={computedFuel>0?`Otomatik: ${computedFuel.toFixed(2)}`:'Mesafe girin...'}/>{computedFuel>0&&!newVoyage.fuelAmount&&<p className="text-emerald-400 text-xs mt-0.5">Otomatik: {computedFuel.toFixed(2)} ton</p>}</div>
              <div className="sm:col-span-2"><label className="block text-xs text-slate-300 mb-1">🏭 Liman Yakıtı (ton) — opsiyonel</label><input type="number" step="0.01" value={newVoyage.portFuelAmount} onChange={e=>setNewVoyage({...newVoyage,portFuelAmount:e.target.value})} className={inputCls} placeholder="0"/><p className="text-slate-500 text-xs mt-0.5">FuelEU'ya dahil, CII'ya dahil değil.</p></div>
            </div>
            <div className="mt-3 border-t border-slate-700/50 pt-3">
              <button type="button" onClick={()=>setShowCorrectionPanel(!showCorrectionPanel)} className="flex items-center gap-2 text-xs text-slate-300 hover:text-white font-semibold">{showCorrectionPanel?<ChevronUp className="w-3.5 h-3.5"/>:<ChevronDown className="w-3.5 h-3.5"/>}CII Düzeltme Faktörleri (Opsiyonel)</button>
              {showCorrectionPanel&&(<div className="mt-2 space-y-2 bg-slate-700/20 rounded-lg p-3">
                <div><label className="block text-xs text-slate-400 mb-0.5">Düşülecek Yakıt (ton)</label><input type="number" step="0.01" value={newVoyage.fcVoyageDeduction} onChange={e=>setNewVoyage({...newVoyage,fcVoyageDeduction:e.target.value})} className={inputCls} placeholder="0"/></div>
                {currentShip?.type==='Container'&&<div><label className="block text-xs text-slate-400 mb-0.5">Reefer kWh</label><input type="number" value={newVoyage.reeferKwh} onChange={e=>setNewVoyage({...newVoyage,reeferKwh:e.target.value})} className={inputCls} placeholder="0"/></div>}
                {currentShip?.type==='Tanker'&&<><div><label className="block text-xs text-slate-400 mb-0.5">Kazan Yakıtı (ton)</label><input type="number" step="0.01" value={newVoyage.fcBoiler} onChange={e=>setNewVoyage({...newVoyage,fcBoiler:e.target.value})} className={inputCls} placeholder="0"/></div><div><label className="block text-xs text-slate-400 mb-0.5">Pompa Yakıtı (ton)</label><input type="number" step="0.01" value={newVoyage.fcOthers} onChange={e=>setNewVoyage({...newVoyage,fcOthers:e.target.value})} className={inputCls} placeholder="0"/></div><div className="flex items-center gap-2"><input type="checkbox" checked={newVoyage.stsSts} onChange={e=>setNewVoyage({...newVoyage,stsSts:e.target.checked})}/><label className="text-xs text-slate-300">STS (AF=0.97)</label></div></>}
              </div>)}
            </div>
            <div className="flex gap-3 mt-4"><button onClick={handleAddVoyage} className="flex-1 bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold rounded-xl py-2.5 text-sm">Kaydet</button><button onClick={()=>setShowAddVoyage(false)} className="px-6 bg-slate-700 hover:bg-slate-600 text-white font-semibold py-2.5 rounded-xl text-sm">İptal</button></div>
          </div>
        </div>
      )}

      {/* ADD SHIP MODAL */}
      {showAddShip && can('create_ship') && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={()=>setShowAddShip(false)}>
          <div className="bg-slate-800 rounded-2xl p-5 max-w-md w-full border border-slate-700 max-h-[90vh] overflow-y-auto" onClick={e=>e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4"><h3 className="text-lg font-bold">Yeni Gemi Ekle</h3><button onClick={()=>setShowAddShip(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5"/></button></div>
            <div className="space-y-3">
              <div><label className="block text-xs text-slate-300 mb-1">Gemi Adı</label><input type="text" value={newShip.name} onChange={e=>setNewShip({...newShip,name:e.target.value})} className={inputCls} placeholder="MV Example"/></div>
              <div><label className="block text-xs text-slate-300 mb-1">IMO Number</label><input type="text" value={newShip.imoNumber} onChange={e=>setNewShip({...newShip,imoNumber:e.target.value})} className={inputCls+(newShip.imoNumber?(imoValidation.valid?' !border-emerald-500':' !border-red-500'):'')} placeholder="9123456" maxLength={7}/>{newShip.imoNumber&&imoValidation.valid&&<p className="text-emerald-400 text-xs mt-0.5">✓ Geçerli</p>}{newShip.imoNumber&&!imoValidation.valid&&<p className="text-red-400 text-xs mt-0.5">✗ {imoValidation.msg}</p>}</div>
              <div><label className="block text-xs text-slate-300 mb-1">Tip</label><select value={newShip.type} onChange={e=>setNewShip({...newShip,type:e.target.value})} className={inputCls}>{Object.keys(SHIP_PROFILES).map(t=><option key={t} value={t}>{t} ({SHIP_PROFILES[t].dailyFuel} t/gün)</option>)}</select></div>
              <div><label className="block text-xs text-slate-300 mb-1">Gross Tonnage (GT)</label><input type="number" value={newShip.grossTonnage} onChange={e=>setNewShip({...newShip,grossTonnage:e.target.value})} className={inputCls} placeholder="35000"/><p className="text-slate-500 text-xs mt-0.5">{parseFloat(newShip.grossTonnage)>=5000?<span className="text-emerald-400">✓ ≥ 5000 GT — Kapsamda</span>:parseFloat(newShip.grossTonnage)>0?<span className="text-yellow-400">⚠️ &lt; 5000 GT</span>:'Kapsam kontrolü için'}</p></div>
              <div><label className="block text-xs text-slate-300 mb-1">DWT (ton) <span className="text-red-400">*</span></label><input type="number" value={newShip.capacityDWT} onChange={e=>setNewShip({...newShip,capacityDWT:e.target.value})} className={inputCls} placeholder="58000"/></div>
              <div><label className="block text-xs text-slate-300 mb-1">Günlük Tüketim (ton/gün) <span className="text-slate-500">opsiyonel</span></label><input type="number" step="0.1" value={newShip.dailyFuel} onChange={e=>setNewShip({...newShip,dailyFuel:e.target.value})} className={inputCls} placeholder={`Varsayılan: ${SHIP_PROFILES[newShip.type]?.dailyFuel}`}/></div>
            </div>
            <div className="flex gap-3 mt-4"><button onClick={handleAddShip} disabled={newShip.imoNumber&&!imoValidation.valid} className={`flex-1 text-white font-semibold rounded-xl py-2.5 text-sm ${newShip.imoNumber&&!imoValidation.valid?'bg-slate-600 cursor-not-allowed':'bg-gradient-to-r from-cyan-500 to-blue-600'}`}>Gemi Ekle</button><button onClick={()=>setShowAddShip(false)} className="px-6 bg-slate-700 hover:bg-slate-600 text-white font-semibold py-2.5 rounded-xl text-sm">İptal</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   BÖLÜM 15 — UYGULAMA GİRİŞİ
   ═══════════════════════════════════════════════════════════════════ */
export default function ShipCarbonProV2() {
  const [appState, setAppState] = useState('loading');
  const [session, setSession] = useState(null);
  const [company, setCompany] = useState(null);

  useEffect(() => {
    const init = async () => {
      const sess = await store.get('session');
      if (sess?.companyId) {
        const meta = await store.get(`co:${sess.companyId}:meta`, true);
        if (meta?.isActive) { setSession(sess); setCompany(meta); setAppState('app'); return; }
      }
      // Eski veri migrasyonu
      try {
        const oldFleet = await store.get('sc_fleet12');
        if (oldFleet?.length > 0) {
          const cId = 'co-migrated'; const pinHash = await hashPin('1234');
          const list = await store.get('co:list', true) || [];
          if (!list.includes(cId)) {
            list.push(cId); await store.set('co:list', list, true);
            await store.set(`co:${cId}:meta`, { id:cId, name:'Migrated Company', imoCompanyNo:'', country:'', plan:'free', pinHash, createdAt:new Date().toISOString(), isActive:true }, true);
            await store.set(`co:${cId}:fleet`, oldFleet);
            const oldVoy = await store.get('sc_voyages12'); if(oldVoy) await store.set(`co:${cId}:voyages`, oldVoy);
          }
        }
      } catch(e) {}
      setAppState('auth');
    };
    init();
  }, []);

  const handleLogin = (sess, meta) => { setSession(sess); setCompany(meta); setAppState('app'); };
  const handleLogout = async () => { await store.del('session'); setSession(null); setCompany(null); setAppState('auth'); };

  if (appState === 'loading') return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center">
      <div className="text-center"><Ship className="w-12 h-12 text-cyan-400 mx-auto mb-3 animate-pulse"/><p className="text-slate-400">Yükleniyor...</p></div>
    </div>
  );
  if (appState === 'auth') return <AuthScreen onLogin={handleLogin}/>;
  return <ShipCarbonApp session={session} company={company} onLogout={handleLogout}/>;
}

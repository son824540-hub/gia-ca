// Lấy giá xăng dầu, dầu thô, vàng, sắt thép, tôn -> du-lieu/hom-nay.json + du-lieu/lich-su.json
// Chạy: node lay-gia.mjs   (Node 18+, không cần thư viện)
// Nguồn nào lỗi thì giữ số của lần trước, các nguồn khác vẫn cập nhật.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const THU_MUC = new URL('./du-lieu/', import.meta.url);
mkdirSync(THU_MUC, { recursive: true });
const docJson = (ten, macDinh) => {
  const f = new URL(ten, THU_MUC);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : macDinh;
};
const ghiJson = (ten, o) => writeFileSync(new URL(ten, THU_MUC), JSON.stringify(o));

const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36' };
async function tai(url, kieu = 'text') {
  let loi;
  for (let lan = 0; lan < 3; lan++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(40000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return kieu === 'json' ? await r.json() : await r.text();
    } catch (e) { loi = e; await new Promise(z => setTimeout(z, 3000)); }
  }
  throw loi;
}
const chu = s => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#0?45;/g, '-').replace(/&#8211;/g, '-').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const so = s => { // "14.920" / "41,800" / "15.050đ" -> số; "-" hay "Liên hệ" -> null
  const t = String(s).replace(/[^\d]/g, '');
  return t ? Number(t) : null;
};
const oBang = bang => [...bang.matchAll(/<tr[\s\S]*?<\/tr>/g)].map(tr =>
  [...tr[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(m => chu(m[1])));

// Giờ Việt Nam
const bayGio = new Date();
const vn = new Date(bayGio.getTime() + 7 * 3600e3);
const homNay = vn.toISOString().slice(0, 10); // YYYY-MM-DD
const ddmm = s => { const [d, m, y] = s.split('/'); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; };

// ---------- 1. VnExpress: xăng dầu, vàng, tỷ giá ----------
async function layVnExpress() {
  const j = await tai('https://gw.vnexpress.net/cr/?name=tygia_vangv202206', 'json');
  const d = j.data.data;
  const g = d.gas_oil;
  const MAT_HANG = [['ron_95', 'Xăng E10 RON95-III'], ['e5_ron_92', 'Xăng E5 RON92'], ['dau_diesel', 'Dầu diesel 0,05S'], ['dau_hoa', 'Dầu hỏa'], ['dau_madut', 'Dầu mazut']];
  const xang = {
    apDung: g.date_label, // "15:00 17/12/2026"
    ds: MAT_HANG.filter(([k]) => g[k] && g[k].price > 0).map(([k, ten]) => ({ ma: k, ten, gia: g[k].price, chenh: g[k].diff, dv: k === 'dau_madut' ? 'đ/kg' : 'đ/lít' })),
  };
  // lịch sử các kỳ điều chỉnh
  const ch = d.gas_oil_chart;
  xang.lichSu = (ch.dates || []).map((dt, i) => {
    const [dd, mm, yy] = dt.trim().split(' ').pop().split('/'); // "15:00 3/9/2026" -> 3/9/2026
    const o = { ngay: `${yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}` };
    for (const [k] of MAT_HANG) if (ch[k] && ch[k][i] > 0) o[k] = ch[k][i];
    return o;
  }).sort((a, b) => a.ngay.localeCompare(b.ngay));

  const LOAI_VANG = [['sjc_1l_10l', 'SJC miếng 1L, 10L'], ['sjc_5c', 'SJC 5 chỉ'], ['sjc_2c_1c_5_phan', 'SJC 2 chỉ, 1 chỉ, 5 phân'],
    ['tphcm_pnj', 'PNJ TP.HCM'], ['ha_noi_pnj', 'PNJ Hà Nội'], ['nu_trang_99.99percent', 'Nữ trang 99,99%'], ['nu_trang_99percent', 'Nữ trang 99%']];
  const moi = d.gold.new, cu = d.gold.old;
  const lamTron = x => Math.round(x * 1000); // nghìn đồng/lượng -> đồng/lượng
  const vang = {
    ngay: moi.sjc_1l_10l.date_label,
    ds: LOAI_VANG.filter(([k]) => moi[k]).map(([k, ten]) => ({
      ma: k, ten, mua: lamTron(moi[k].buy), ban: lamTron(moi[k].sell),
      muaTruoc: cu[k] ? lamTron(cu[k].buy) : null, banTruoc: cu[k] ? lamTron(cu[k].sell) : null,
    })),
    theGioi: { gia: moi.thegioi.sell, truoc: cu.thegioi.sell }, // USD/ounce
    lichSu: {},
  };
  for (const k of ['sjc_1l_10l', 'tphcm_pnj', 'thegioi']) {
    for (const p of d.chart[k] || []) {
      const ng = ddmm(p.date_label);
      (vang.lichSu[ng] ||= {})[k] = k === 'thegioi' ? p.sell : lamTron(p.sell);
    }
  }
  const usd = d.ex_rate.usd;
  const tyGia = { mua: so(usd.transfer), ban: so(usd.sell), luc: usd.date_label };
  return { xang, vang, tyGia };
}

// ---------- 2. Dầu thô thế giới (Yahoo Finance) ----------
async function layDauTho() {
  const ra = {};
  for (const [ma, ten] of [['BZ=F', 'brent'], ['CL=F', 'wti']]) {
    const j = await tai(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ma)}?range=3mo&interval=1d`, 'json');
    const r = j.chart.result[0];
    const dong = r.indicators.quote[0].close;
    const ls = r.timestamp.map((t, i) => [new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10), dong[i]])
      .filter(([, v]) => v != null).map(([n, v]) => [n, Math.round(v * 100) / 100]);
    const gia = Math.round(r.meta.regularMarketPrice * 100) / 100;
    const truoc = ls.length > 1 ? (ls[ls.length - 1][0] === homNay || ls[ls.length - 1][1] === gia ? ls[ls.length - 2][1] : ls[ls.length - 1][1]) : null;
    ra[ten] = { gia, truoc, luc: new Date(r.meta.regularMarketTime * 1000).toISOString(), lichSu: ls };
  }
  return ra;
}

// ---------- 3. Sắt thép xây dựng (steelonline.vn) ----------
async function layThep() {
  const c = await tai('https://steelonline.vn/bang-gia-thep-xay-dung-hom-nay');
  const ngayM = c.match(/NGÀY\s+(\d{1,2})-(\d{1,2})-(\d{4})/);
  const ngay = ngayM ? `${ngayM[3]}-${ngayM[2].padStart(2, '0')}-${ngayM[1].padStart(2, '0')}` : homNay;
  const phan = c.split(/<h4 class="branch-title">/).slice(1);
  const hang = [];
  for (const p of phan) {
    const ten = chu(p.slice(0, p.indexOf('</h4>'))).replace(/^BẢNG GIÁ THÉP\s*/i, '').replace(/^Thép\s+/i, '').trim();
    const tenThep = /^Miền Nam$/i.test(ten) ? 'Thép Miền Nam' : ten;
    const tab = {}; // id -> miền
    for (const m of p.matchAll(/href="#tab-\d+"\s+data-tab-id="(\d+)">\s*([^<]+?)\s*<\/a>/g)) tab[m[1]] = m[2].trim();
    const mien = {};
    const khoi = p.split(/<div class="tab[^"]*" data-tab-id="/).slice(1);
    for (const k of khoi) {
      const id = k.match(/^(\d+)/)[1];
      const bang = (k.match(/<table[\s\S]*?<\/table>/) || [])[0];
      if (!bang || !tab[id]) continue;
      const dong = [];
      for (const o of oBang(bang)) {
        if (o.length < 11 || !/^D\d+/i.test(o[1])) continue;
        dong.push({ loai: o[1].toUpperCase(), kgCay: Number(o[3]) || null, cb240: so(o[4]), cb300: so(o[5]), cb400: so(o[7]), cb500: so(o[9]) });
      }
      if (dong.length) mien[tab[id]] = dong;
    }
    if (Object.keys(mien).length) hang.push({ ten: tenThep, mien });
  }
  if (!hang.length) throw new Error('không đọc được bảng thép');
  return { ngay, nguon: 'steelonline.vn', donVi: 'đ/kg', hang };
}

// ---------- 4. Tôn (bảng giá đại lý Tôn Thép VQK, TP.HCM) ----------
async function layTon() {
  const TRANG = [
    ['Tôn lạnh', 'https://tonthepvuongquankhoi.com/ton-lanh/'],
    ['Tôn lạnh màu', 'https://tonthepvuongquankhoi.com/ton-lanh-mau/'],
    ['Tôn mạ kẽm', 'https://tonthepvuongquankhoi.com/ton-ma-kem/'],
  ];
  const nhom = [];
  let ngay = null;
  for (const [tenNhom, url] of TRANG) {
    const c = await tai(url);
    const tieuDe = (c.match(/<title>([^<]*)/) || [, ''])[1];
    const nd = tieuDe.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (nd) { const n = `${nd[3]}-${nd[2].padStart(2, '0')}-${nd[1].padStart(2, '0')}`; if (!ngay || n > ngay) ngay = n; }
    const bangs = [...c.matchAll(/<table[\s\S]*?<\/table>/g)];
    for (const b of bangs) {
      const truoc = chu(c.slice(Math.max(0, b.index - 2500), b.index)).slice(-400);
      // lấy câu "Giá tôn ... dao động" GẦN bảng nhất (cửa sổ có thể dính câu của bảng trước)
      const m = [...truoc.matchAll(/Giá (?:tôn )?(?:tôn )?([^.]{2,60}?) (?:hiện nay )?(?:giao|dao) động/gi)].pop();
      if (!m) continue;
      let ten = m[1].replace(/^tôn\s+/i, '').replace(/\bkhông màu\s+/i, '').trim();
      if (/cuộn|phẳng/i.test(ten)) continue; // tính theo kg / cuộn, khác đơn vị
      ten = 'Tôn ' + ten;
      const dong = [];
      for (const o of oBang(b[0])) {
        if (o.length < 3) continue;
        const gia = so(o[o.length - 1]);
        if (!gia || gia < 20000 || gia > 2000000) continue;
        if (!/\d/.test(o[0]) || /trọng|độ dày|quy cách/i.test(o[0])) continue;
        let doDay = o[0].replace(/\s+/g, ' ').trim();
        if (/^\d+([.,]\d+)?$/.test(doDay)) doDay += ' dem';
        dong.push({ doDay, kg: o[1], gia });
      }
      if (dong.length >= 2) nhom.push({ nhom: tenNhom, ten, ds: dong });
    }
  }
  if (!nhom.length) throw new Error('không đọc được bảng tôn');
  return { ngay, nguon: 'tonthepvuongquankhoi.com (đại lý TP.HCM)', donVi: 'đ/m (khổ 1,07 m)', bang: nhom };
}

// ---------- Chạy ----------
const cu = docJson('hom-nay.json', {});
const ra = { capNhat: bayGio.toISOString(), loi: {} };
const viec = {
  vne: layVnExpress, dauTho: layDauTho, thep: layThep, ton: layTon,
};
for (const [ten, ham] of Object.entries(viec)) {
  try {
    const kq = await ham();
    if (ten === 'vne') Object.assign(ra, kq); else ra[ten] = kq;
    console.log('OK  ', ten);
  } catch (e) {
    console.log('LỖI ', ten, e.message);
    ra.loi[ten] = e.message;
    if (ten === 'vne') { ra.xang = cu.xang; ra.vang = cu.vang; ra.tyGia = cu.tyGia; } else ra[ten] = cu[ten];
  }
}

// ---------- Lịch sử từng ngày ----------
// lich-su.json: { "YYYY-MM-DD": { "x:ron_95": 18040, "v:sjc_1l_10l": 135500000, "d:brent": 85.4, "t:Hoà Phát|Miền Bắc": 14210, "n:Tôn lạnh Hoa Sen|4 dem": 55100 } }
const ls = docJson('lich-su.json', {});
const dat = (ng, k, v) => { if (v != null && ng) (ls[ng] ||= {})[k] = v; };
if (ra.xang) {
  // điền theo kỳ điều chỉnh: giá giữ nguyên cho tới kỳ sau
  for (const p of ra.xang.lichSu || []) for (const [k, v] of Object.entries(p)) if (k !== 'ngay') dat(p.ngay, 'x:' + k, v);
  for (const x of ra.xang.ds) dat(homNay, 'x:' + x.ma, x.gia);
}
if (ra.vang) {
  for (const [ng, o] of Object.entries(ra.vang.lichSu || {})) for (const [k, v] of Object.entries(o)) dat(ng, 'v:' + k, v);
  for (const x of ra.vang.ds) dat(homNay, 'v:' + x.ma, x.ban);
  dat(homNay, 'v:thegioi', ra.vang.theGioi?.gia);
}
if (ra.dauTho) for (const k of ['brent', 'wti']) {
  for (const [ng, v] of ra.dauTho[k]?.lichSu || []) dat(ng, 'd:' + k, v);
}
if (ra.thep && !ra.loi.thep) for (const h of ra.thep.hang) for (const [m, dong] of Object.entries(h.mien)) {
  const d10 = dong.find(x => x.loai === 'D10');
  const d6 = dong.find(x => x.loai === 'D6');
  dat(ra.thep.ngay, `t:${h.ten}|${m}|D10 CB300`, d10?.cb300);
  dat(ra.thep.ngay, `t:${h.ten}|${m}|D6 CB240`, d6?.cb240);
}
if (ra.ton && !ra.loi.ton) for (const b of ra.ton.bang) for (const x of b.ds) dat(homNay, `n:${b.ten}|${x.doDay}`, x.gia);

// giữ 3 năm
const moc = new Date(vn.getTime() - 3 * 365 * 864e5).toISOString().slice(0, 10);
for (const ng of Object.keys(ls)) if (ng < moc) delete ls[ng];
const lsSap = Object.fromEntries(Object.entries(ls).sort(([a], [b]) => a.localeCompare(b)));

// bỏ phần lịch sử thô khỏi hom-nay.json cho nhẹ
if (ra.xang) delete ra.xang.lichSu;
if (ra.vang) delete ra.vang.lichSu;
if (ra.dauTho) for (const k of ['brent', 'wti']) if (ra.dauTho[k]) delete ra.dauTho[k].lichSu;

ghiJson('hom-nay.json', ra);
ghiJson('lich-su.json', lsSap);
console.log('Xong', homNay, 'lỗi:', Object.keys(ra.loi).join(', ') || 'không');

/* =====================================================================
   WebGIS Sebaran Anggota FPRB Jawa Timur
   Pengaturan sumber data ada di objek CONFIG di bawah ini.
   ===================================================================== */
const CONFIG = {
  // Opsi 1: ID Google Sheet (dari URL .../d/<SHEET_ID>/edit). Sheet harus "Anyone with the link: Viewer".
  SHEET_ID: '',
  SHEET_NAME: 'Sheet1',
  // Opsi 2: URL CSV hasil "Publish to web" (prioritas lebih tinggi dari SHEET_ID).
  GOOGLE_SHEET_URL: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vTd8PquyH2HVaFBDEN83Mr-ofLNazJl0y9QIw3oLz8k_MAEjTvJEn8xQpwBs3f33qnvyPpg7ka5XSxd/pub?gid=379913637&single=true&output=csv',
  // Cadangan bila kedua opsi di atas kosong: data lokal hasil ekspor Excel.
  LOCAL_CSV: 'data/anggota.csv',
  CENTER: [-7.75, 112.75],
  ZOOM: 8,
  // Muat ulang data otomatis tiap N menit (0 = nonaktif). Data juga selalu dimuat ulang saat halaman dibuka.
  AUTO_REFRESH_MENIT: 5
};

const ORG = 'Organisasi/Lembaga/Instansi', IND = 'Individu';
const COL = { org: '#f97316', ind: '#0d9488' };

/* Titik tengah 38 Kab/Kota Jatim (nama, kota?, lat, lon) untuk ekstraksi wilayah */
const WIL = [
 ['Pacitan',0,-8.20,111.10],['Ponorogo',0,-7.87,111.46],['Trenggalek',0,-8.05,111.71],['Tulungagung',0,-8.07,111.90],
 ['Blitar',0,-8.10,112.17],['Kediri',0,-7.82,112.01],['Malang',0,-8.05,112.63],['Lumajang',0,-8.13,113.22],
 ['Jember',0,-8.17,113.70],['Banyuwangi',0,-8.22,114.37],['Bondowoso',0,-7.91,113.82],['Situbondo',0,-7.71,114.01],
 ['Probolinggo',0,-7.78,113.35],['Pasuruan',0,-7.65,112.90],['Sidoarjo',0,-7.45,112.72],['Mojokerto',0,-7.47,112.43],
 ['Jombang',0,-7.55,112.23],['Nganjuk',0,-7.60,111.90],['Madiun',0,-7.63,111.57],['Magetan',0,-7.65,111.35],
 ['Ngawi',0,-7.40,111.45],['Bojonegoro',0,-7.15,111.88],['Tuban',0,-6.90,112.05],['Lamongan',0,-7.12,112.41],
 ['Gresik',0,-7.16,112.65],['Bangkalan',0,-7.03,112.75],['Sampang',0,-7.05,113.25],['Pamekasan',0,-7.16,113.48],
 ['Sumenep',0,-7.00,113.86],['Kediri',1,-7.816,112.011],['Blitar',1,-8.10,112.16],['Malang',1,-7.98,112.63],
 ['Probolinggo',1,-7.75,113.22],['Pasuruan',1,-7.645,112.907],['Mojokerto',1,-7.47,112.43],['Madiun',1,-7.63,111.52],
 ['Surabaya',1,-7.26,112.75],['Batu',1,-7.87,112.52]
].map(([n, k, lat, lon]) => ({ nama: n, kota: !!k, lat, lon, label: (k ? 'Kota ' : 'Kab. ') + n }));

/* Ikon pin (penanda lokasi) berbentuk tetesan dengan titik putih di tengah */
const PIN_PATH = 'M14 1C6.8 1 1 6.8 1 14c0 9.6 13 23 13 23s13-13.4 13-23C27 6.8 21.2 1 14 1z';
const pinSVG = (warna, w = 28, h = 38) =>
  `<svg class="pin-svg" width="${w}" height="${h}" viewBox="0 0 28 38" xmlns="http://www.w3.org/2000/svg"><path d="${PIN_PATH}" fill="${warna}" stroke="#fff" stroke-width="2"/><circle cx="14" cy="14" r="5" fill="#fff"/></svg>`;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jarak = (a, b, c, d) => Math.hypot(a - c, b - d);

let semua = [], tampil = [], map, cluster, filterAktif = false, penandaSaya = null, sedangMuat = false;
const charts = {};

/* ---------------- Pemuatan data ---------------- */

/* Parser CSV tangguh: mendukung koma & baris baru di dalam tanda kutip */
function parseCSV(teks) {
  const baris = []; let sel = '', row = [], q = false;
  teks = teks.replace(/^\uFEFF/, '');
  for (let i = 0; i < teks.length; i++) {
    const c = teks[i];
    if (q) {
      if (c === '"') { if (teks[i + 1] === '"') { sel += '"'; i++; } else q = false; }
      else sel += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(sel); sel = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && teks[i + 1] === '\n') i++;
      row.push(sel); sel = ''; baris.push(row); row = [];
    } else sel += c;
  }
  if (sel !== '' || row.length) { row.push(sel); baris.push(row); }
  return baris.filter(r => r.some(x => x.trim() !== ''));
}

/* Ubah matriks CSV menjadi array objek dengan header yang sudah di-trim */
function keObjek(matriks) {
  const head = matriks[0].map(h => h.trim());
  return matriks.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

async function ambilData() {
  let url;
  if (CONFIG.GOOGLE_SHEET_URL) url = CONFIG.GOOGLE_SHEET_URL;
  else if (CONFIG.SHEET_ID) {
    // Google Visualization API, keluaran CSV agar parser yang sama bisa dipakai
    url = `https://docs.google.com/spreadsheets/d/${CONFIG.SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(CONFIG.SHEET_NAME)}`;
  } else url = CONFIG.LOCAL_CSV;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Gagal memuat data (HTTP ${res.status}). Periksa pengaturan CONFIG & izin berbagi Google Sheet.`);
  return keObjek(parseCSV(await res.text()));
}

/* ---------------- Normalisasi atribut ---------------- */

const pecahKoma = s => (s || '').split(/,(?![^()]*\))/).map(x => x.trim()).filter(x => x && x !== '-');
const uniq = arr => { const s = new Set(); return arr.filter(x => { const k = x.toLowerCase(); return s.has(k) ? false : s.add(k); }); };

function cariWilayah(teks, lat, lon) {
  const t = (teks || '').toLowerCase();
  let kand = WIL.filter(w => new RegExp('\\b' + w.nama.toLowerCase() + '\\b').test(t));
  kand = kand.filter(w => jarak(w.lat, w.lon, lat, lon) < 0.6);   // buang kecocokan yang jauh dari koordinat
  const pilih = ws => ws.reduce((a, b) => jarak(a.lat, a.lon, lat, lon) <= jarak(b.lat, b.lon, lat, lon) ? a : b);
  if (kand.length) {
    const eksplisitKota = kand.filter(w => w.kota && new RegExp('kota\\s+' + w.nama.toLowerCase()).test(t));
    if (eksplisitKota.length) return eksplisitKota[0].label;
    const eksplisitKab = kand.filter(w => !w.kota && new RegExp('kab[a-z.]*\\s*' + w.nama.toLowerCase()).test(t));
    if (eksplisitKab.length) return eksplisitKab[0].label;
    return pilih(kand).label;
  }
  return pilih(WIL).label;   // cadangan: titik tengah terdekat
}

function normalisasi(r) {
  const lon = parseFloat((r['Longitude (X)'] || '').replace(',', '.'));
  const lat = parseFloat((r['Latitude (Y)'] || '').replace(',', '.'));
  if (!isFinite(lat) || !isFinite(lon) || lat < -9.5 || lat > -6 || lon < 110.5 || lon > 115) return null;
  const jenis = /individu/i.test(r['Jenis Keanggotaan']) ? IND : ORG;
  const org = jenis === ORG;
  let kat = org ? (r['Jenis Organisasi'] || '').replace(/FRPB/gi, 'FPRB').trim() : 'Anggota Individu';
  if (!kat || kat === '-') kat = 'Lainnya';
  const alamat = org ? r['Alamat'] : r['Alamat Lengkap'];
  const nama = (org ? r['Nama Lengkap Organisasi'] : r['Nama Lengkap']) || '(Tanpa nama)';
  const emailAsli = (r['Email Organisasi'] || '').trim();
  const f = {
    longitude: lon, latitude: lat, jenis_keanggotaan: jenis, nama_anggota: nama, kategori_afiliasi: kat,
    bidang_keahlian: uniq([...pecahKoma(r['Bidang keahlian']), ...pecahKoma(r['Bidang keahlian Organisasi'])]),
    fase_kerja_pb: org ? pecahKoma(r['Bidang Kerja']) : ['Individu'],
    kabupaten_kota: cariWilayah(`${alamat} ${nama}`, lat, lon),
    alamat: alamat || '-',
    keterangan_tambahan: org
      ? { singkatan: r['Singkatan Organisasi'] || '', pimpinan: r['Nama Pimpinan'] || '-', email: (!emailAsli || emailAsli === '-') ? 'Tidak tersedia' : emailAsli }
      : { instansi_kerja: r['Nama Lembaga tempat anda bekerja saat ini'] || '-' }
  };
  const k = f.keterangan_tambahan;
  f._cari = [f.nama_anggota, k.singkatan, f.alamat, k.instansi_kerja, f.kabupaten_kota, ...f.bidang_keahlian].join(' ').toLowerCase();
  return f;
}

/* ---------------- Peta ---------------- */

function iniPeta() {
  const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 19 });
  const gSat = L.tileLayer('https://{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', { attribution: '&copy; Google', subdomains: ['mt0', 'mt1', 'mt2', 'mt3'], maxZoom: 20 });
  const gHib = L.tileLayer('https://{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', { attribution: '&copy; Google', subdomains: ['mt0', 'mt1', 'mt2', 'mt3'], maxZoom: 20 });
  const esri = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles &copy; Esri', maxZoom: 19 });
  map = L.map('map', { center: CONFIG.CENTER, zoom: CONFIG.ZOOM, layers: [osm] });
  L.control.layers({ 'OpenStreetMap': osm, 'Google Satellite': gSat, 'Google Hybrid': gHib, 'ESRI World Imagery': esri }, null, { position: 'topright' }).addTo(map);
  cluster = L.markerClusterGroup({
    maxClusterRadius: 45, showCoverageOnHover: false,
    iconCreateFunction: c => {
      const n = c.getChildCount(), s = n < 10 ? 34 : n < 50 ? 42 : 50;
      return L.divIcon({ html: `<div class="cl" style="width:${s}px;height:${s}px">${n}</div>`, className: '', iconSize: [s, s] });
    }
  });
  map.addLayer(cluster);
}

function popup(f) {
  const org = f.jenis_keanggotaan === ORG, k = f.keterangan_tambahan;
  const tags = (a, c = '') => a.length ? a.map(x => `<span class="tag ${c}">${esc(x)}</span>`).join('') : '-';
  const emails = k.email && k.email.includes('@')
    ? (k.email.match(/[^\s,;/]+@[^\s,;/]+/g) || []).map(e => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join('<br>') : esc(k.email);
  let h = `<div class="pop"><span class="badge ${org ? 'org' : 'ind'}">${org ? 'Organisasi/Lembaga' : 'Individu'}</span><span class="badge kat">${esc(f.kategori_afiliasi)}</span>
    <h3>${esc(f.nama_anggota)}${org && k.singkatan && k.singkatan !== '-' ? ` (${esc(k.singkatan)})` : ''}</h3><dl>`;
  if (org) h += `<dt>Pimpinan</dt><dd>${esc(k.pimpinan)}</dd><dt>Email</dt><dd>${emails}</dd><dt>Fase Kerja PB</dt><dd>${tags(f.fase_kerja_pb, 'fase')}</dd>`;
  else h += `<dt>Lembaga Tempat Bekerja</dt><dd>${esc(k.instansi_kerja)}</dd>`;
  h += `<dt>Bidang Keahlian</dt><dd>${tags(f.bidang_keahlian)}</dd><dt>${org ? 'Alamat' : 'Alamat Domisili'}</dt><dd>${esc(f.alamat)}</dd><dt>Kabupaten/Kota</dt><dd>${esc(f.kabupaten_kota)}</dd></dl>
    <a class="gm" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${f.latitude},${f.longitude}"><i class="fa-solid fa-location-dot"></i> Buka di Google Maps</a></div>`;
  return h;
}

function buatMarker(f) {
  const warna = f.jenis_keanggotaan === ORG ? COL.org : COL.ind;
  // ujung bawah pin (anchor) tepat berada di koordinat titik
  const m = L.marker([f.latitude, f.longitude], { icon: L.divIcon({ html: pinSVG(warna), className: 'pin-wrap', iconSize: [28, 38], iconAnchor: [14, 37], popupAnchor: [0, -34] }) });
  m.bindPopup(() => popup(f), { maxWidth: Math.min(300, window.innerWidth - 60) });
  f._m = m;
}

/* ---------------- Filter ---------------- */

function isiDropdown(id, label, nilai) {
  $(id).innerHTML = `<option value="">${label}</option>` + nilai.map(v => `<option>${esc(v)}</option>`).join('');
}
const urut = a => [...new Set(a)].sort((x, y) => x.localeCompare(y, 'id'));

function siapkanFilter() {
  isiDropdown('fKat', 'Semua kategori', urut(semua.map(f => f.kategori_afiliasi)));
  isiDropdown('fKab', 'Semua Kab/Kota', urut(WIL.map(w => w.label)));
  isiDropdown('fFase', 'Semua fase', ['Pra bencana', 'Saat bencana / kedaruratan', 'Paska bencana']);
  isiDropdown('fAhli', 'Semua keahlian', urut(semua.flatMap(f => f.bidang_keahlian)));
}

function terapkan(zoom = true) {
  const q = $('fSearch').value.trim().toLowerCase(), j = $('fJenis').value, kt = $('fKat').value,
    kb = $('fKab').value, fs = $('fFase').value, ah = $('fAhli').value;
  filterAktif = !!(q || j || kt || kb || fs || ah);
  tampil = semua.filter(f =>
    (!q || f._cari.includes(q)) && (!j || f.jenis_keanggotaan === j) && (!kt || f.kategori_afiliasi === kt) &&
    (!kb || f.kabupaten_kota === kb) && (!fs || f.fase_kerja_pb.includes(fs)) && (!ah || f.bidang_keahlian.includes(ah)));
  cluster.clearLayers();
  cluster.addLayers(tampil.map(f => f._m));
  if (zoom && filterAktif && tampil.length) map.fitBounds(L.latLngBounds(tampil.map(f => [f.latitude, f.longitude])), { padding: [40, 40], maxZoom: 13 });
  ringkas(); daftar(); if ($('drawer').classList.contains('open')) grafik();
}

function ringkas() {
  $('kTotal').textContent = tampil.length;
  $('kOrg').textContent = tampil.filter(f => f.jenis_keanggotaan === ORG).length;
  $('kInd').textContent = tampil.filter(f => f.jenis_keanggotaan === IND).length;
  $('kKab').textContent = new Set(tampil.map(f => f.kabupaten_kota)).size;
}

function daftar() {
  $('listCount').textContent = tampil.length;
  const ul = $('resultList'); ul.innerHTML = '';
  tampil.forEach(f => {
    const li = document.createElement('li');
    li.innerHTML = `${pinSVG(f.jenis_keanggotaan === ORG ? COL.org : COL.ind, 16, 22)}<div>${esc(f.nama_anggota)}<small>${esc(f.kategori_afiliasi)} · ${esc(f.kabupaten_kota)}</small></div>`;
    li.onclick = () => {
      if (window.matchMedia('(max-width:760px)').matches) $('sidebar').classList.add('hidden');   // HP: tutup panel agar peta terlihat
      map.flyTo([f.latitude, f.longitude], 15, { duration: 1 });
      cluster.zoomToShowLayer(f._m, () => f._m.openPopup());
    };
    ul.appendChild(li);
  });
}

/* ---------------- Grafik ---------------- */

const hitung = (arr) => { const m = {}; arr.forEach(x => m[x] = (m[x] || 0) + 1); return Object.entries(m).sort((a, b) => b[1] - a[1]); };

function gambar(id, cfg) {
  if (charts[id]) { charts[id].data = cfg.data; charts[id].update(); return; }
  cfg.options = Object.assign({ responsive: true, maintainAspectRatio: false }, cfg.options);
  charts[id] = new Chart($(id), cfg);
}

function grafik() {
  const o = tampil.filter(f => f.jenis_keanggotaan === ORG).length;
  gambar('chJenis', { type: 'doughnut', data: { labels: ['Organisasi/Lembaga', 'Individu'], datasets: [{ data: [o, tampil.length - o], backgroundColor: [COL.org, COL.ind] }] }, options: { plugins: { legend: { position: 'bottom' } } } });
  const kat = hitung(tampil.map(f => f.kategori_afiliasi));
  gambar('chKat', { type: 'bar', data: { labels: kat.map(x => x[0]), datasets: [{ label: 'Anggota', data: kat.map(x => x[1]), backgroundColor: '#0b2a4a' }] }, options: { indexAxis: 'y', plugins: { legend: { display: false } } } });
  const kab = hitung(tampil.map(f => f.kabupaten_kota)).slice(0, 10);
  gambar('chKab', { type: 'bar', data: { labels: kab.map(x => x[0]), datasets: [{ label: 'Anggota', data: kab.map(x => x[1]), backgroundColor: '#f97316' }] }, options: { plugins: { legend: { display: false } } } });
  const fase = hitung(tampil.filter(f => f.jenis_keanggotaan === ORG).flatMap(f => f.fase_kerja_pb));
  gambar('chFase', { type: 'bar', data: { labels: fase.map(x => x[0]), datasets: [{ label: 'Organisasi', data: fase.map(x => x[1]), backgroundColor: '#0d9488' }] }, options: { plugins: { legend: { display: false } } } });
}

/* ---------------- Ekspor ---------------- */

function unduh(nama, isi, tipe) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([isi], { type: tipe }));
  a.download = nama; a.click(); URL.revokeObjectURL(a.href);
}
const sel = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
function ekspor(format) {
  if (!tampil.length) return alert('Tidak ada data untuk diekspor.');
  const rows = tampil.map(f => ({
    jenis_keanggotaan: f.jenis_keanggotaan, nama_anggota: f.nama_anggota, kategori_afiliasi: f.kategori_afiliasi,
    bidang_keahlian: f.bidang_keahlian.join('; '), fase_kerja_pb: f.fase_kerja_pb.join('; '), kabupaten_kota: f.kabupaten_kota,
    alamat: f.alamat, keterangan: JSON.stringify(f.keterangan_tambahan), longitude: f.longitude, latitude: f.latitude
  }));
  if (format === 'csv') {
    const h = Object.keys(rows[0]);
    unduh('anggota_fprb_terfilter.csv', [h.join(','), ...rows.map(r => h.map(k => sel(r[k])).join(','))].join('\n'), 'text/csv;charset=utf-8');
  } else {
    const geo = { type: 'FeatureCollection', features: tampil.map(f => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [f.longitude, f.latitude] },
      properties: { jenis_keanggotaan: f.jenis_keanggotaan, nama_anggota: f.nama_anggota, kategori_afiliasi: f.kategori_afiliasi, bidang_keahlian: f.bidang_keahlian, fase_kerja_pb: f.fase_kerja_pb, kabupaten_kota: f.kabupaten_kota, alamat: f.alamat, keterangan_tambahan: f.keterangan_tambahan } })) };
    unduh('anggota_fprb_terfilter.geojson', JSON.stringify(geo, null, 2), 'application/geo+json');
  }
}

/* ---------------- Lokasi saya & cetak ---------------- */

function lokasiSaya() {
  if (!navigator.geolocation) return alert('Browser Anda tidak mendukung geolokasi.');
  const tb = $('btnLoc'); tb.disabled = true;
  navigator.geolocation.getCurrentPosition(p => {
    tb.disabled = false;
    const ll = [p.coords.latitude, p.coords.longitude];
    if (penandaSaya) penandaSaya.remove();
    penandaSaya = L.layerGroup([
      L.circle(ll, { radius: p.coords.accuracy, color: '#2563eb', weight: 1, fillOpacity: .1 }),
      L.marker(ll, { icon: L.divIcon({ html: '<div class="me" style="width:16px;height:16px"></div>', className: '', iconSize: [16, 16], iconAnchor: [8, 8] }) }).bindPopup('Lokasi Anda (akurasi ±' + Math.round(p.coords.accuracy) + ' m)')
    ]).addTo(map);
    map.flyTo(ll, 14);
  }, e => {
    tb.disabled = false;
    alert(e.code === 1 ? 'Izin lokasi ditolak. Aktifkan izin lokasi pada browser Anda.' : 'Lokasi tidak dapat ditentukan.');
  }, { enableHighAccuracy: true, timeout: 15000 });
}

function cetakPeta() {
  map.invalidateSize();
  setTimeout(() => window.print(), 300);   // beri waktu peta menyesuaikan ukuran halaman cetak
}

/* ---------------- Inisialisasi ---------------- */


function tampilkanError(pesan) {
  const e = $('errorBox'); e.hidden = false;
  e.innerHTML = `<b><i class="fa-solid fa-triangle-exclamation"></i> Data tidak dapat ditampilkan</b><br>${esc(pesan)}`;
}

async function mulai() {
  iniPeta();
  if (window.matchMedia('(max-width:760px)').matches) $('sidebar').classList.add('hidden');   // HP: panel filter tertutup di awal
  window.addEventListener('resize', () => map.invalidateSize());
  $('btnSidebar').onclick = () => { $('sidebar').classList.toggle('hidden'); setTimeout(() => map.invalidateSize(), 300); };
  $('btnStat').onclick = () => { $('drawer').classList.add('open'); grafik(); };
  $('btnCloseDrawer').onclick = () => $('drawer').classList.remove('open');
  $('btnCsv').onclick = () => ekspor('csv');
  $('btnGeo').onclick = () => ekspor('geojson');
  $('btnReset').onclick = () => { ['fSearch', 'fJenis', 'fKat', 'fKab', 'fFase', 'fAhli'].forEach(i => $(i).value = ''); terapkan(false); map.setView(CONFIG.CENTER, CONFIG.ZOOM); };
  ['fJenis', 'fKat', 'fKab', 'fFase', 'fAhli'].forEach(i => $(i).addEventListener('change', () => terapkan()));
  let t; $('fSearch').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => terapkan(), 250); });
  $('btnLoc').onclick = lokasiSaya;
  $('btnPrint').onclick = cetakPeta;
  $('btnRefresh').onclick = () => muatData(false);
  window.addEventListener('beforeprint', () => map.invalidateSize());
  await muatData(true);
  $('loading').classList.add('off');
  if (CONFIG.AUTO_REFRESH_MENIT > 0) {
    setInterval(() => { if (!map._popup && !document.hidden) muatData(false); }, CONFIG.AUTO_REFRESH_MENIT * 60000);
  }
}

/* Muat (atau muat ulang) data; filter yang sedang aktif dipertahankan */
async function muatData(awal) {
  if (sedangMuat) return;
  sedangMuat = true; $('btnRefresh').classList.add('spin');
  try {
    const mentah = await ambilData();
    const baru = mentah.map(normalisasi).filter(Boolean);
    if (!baru.length) throw new Error('Tidak ada baris dengan koordinat valid. Periksa kolom Longitude (X) dan Latitude (Y).');
    baru.forEach(buatMarker);
    semua = baru;
    const ids = ['fKat', 'fKab', 'fFase', 'fAhli'], simpan = ids.map(i => $(i).value);
    siapkanFilter();
    ids.forEach((i, k) => { $(i).value = simpan[k]; if ($(i).value !== simpan[k]) $(i).value = ''; });
    terapkan(false);
    $('errorBox').hidden = true;
    $('updTime').textContent = 'Diperbarui ' + new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const abaikan = mentah.length - semua.length;
    if (abaikan) console.warn(`${abaikan} baris diabaikan karena koordinat tidak valid.`);
  } catch (err) {
    console.error(err);
    // pada muat ulang otomatis, data lama tetap ditampilkan; pesan hanya muncul bila belum ada data
    if (awal || !semua.length) tampilkanError(err.message || String(err));
  } finally {
    sedangMuat = false; $('btnRefresh').classList.remove('spin');
    if (awal) $('loading').classList.add('off');
  }
}
mulai();

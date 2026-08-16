// ============================================================
// NOVA TOPUP — App Logic (Firebase Auth + Firestore)
// ============================================================
import { db, auth, DEFAULTS } from './config.js';
import {
  onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, GoogleAuthProvider, signInWithPopup, updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc,
  collection, query, where, orderBy, onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ---------------- STATE ----------------
const state = {
  settings: { ...DEFAULTS },
  products: [],
  paymentMethods: [],
  ranks: [],
  currentUser: null,   // Firebase Auth user
  userDoc: null,       // Firestore users/{uid} data
  activeProduct: null,
  selectedPackage: null,
  currentView: 'home',
  unsubUser: null,
};

// ---------------- HELPERS ----------------
function money(n) { return `${state.settings.currency || '৳'}${Math.round(n || 0).toLocaleString()}`; }
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
function orderNo() { return 'NT' + Date.now().toString(36).toUpperCase(); }
function randomPin() { return String(Math.floor(100000 + Math.random() * 900000)); }
function fmtDate(ts) {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ', ' +
         d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

// ---------------- SETTINGS / THEME ----------------
async function loadSettings() {
  try {
    const snap = await getDoc(doc(db, 'settings', 'site'));
    if (snap.exists()) state.settings = { ...DEFAULTS, ...snap.data() };
  } catch (e) { console.warn('Using default settings (Firestore not reachable yet):', e.message); }

  const s = state.settings;
  document.documentElement.style.setProperty('--primary', s.colorPrimary || DEFAULTS.colorPrimary);
  document.documentElement.style.setProperty('--secondary', s.colorSecondary || DEFAULTS.colorSecondary);
  document.documentElement.style.setProperty('--accent', s.colorAccent || DEFAULTS.colorAccent);
  document.documentElement.style.setProperty('--bg', s.colorBg || DEFAULTS.colorBg);
  document.title = s.siteName || DEFAULTS.siteName;
  document.getElementById('brandMark').textContent = (s.logoText || 'N').charAt(0);
  document.getElementById('brandName').innerHTML = (s.logoText || 'NOVA TOPUP').replace(/(TOPUP)$/i, '<span>$1</span>');
  document.getElementById('footerText').textContent = s.footerText || '';
  document.getElementById('helplineText').textContent = `Help Line [${s.helplineHours || '9AM-12AM'}]`;
  document.getElementById('copyrightText').innerHTML = `© ${new Date().getFullYear()} ${s.siteName || 'Nova TopUp'} · All Rights Reserved`;
  document.getElementById('socFb').href = s.facebookLink || '#';
  document.getElementById('socIg').href = s.instagramLink || '#';
  document.getElementById('socYt').href = s.youtubeLink || '#';
  document.getElementById('socMail').href = 'mailto:' + (s.supportEmail || '');

  document.getElementById('contactCard').innerHTML = `
    <a href="${s.telegramLink || '#'}" target="_blank" style="display:flex; align-items:center; gap:12px; padding:16px; border-bottom:1px solid var(--border);">
      <div style="width:38px;height:38px;border-radius:11px;background:var(--surface-2);display:flex;align-items:center;justify-content:center;">✈️</div>
      <span style="font-size:13.5px;">Chat with us on Telegram support</span>
    </a>
    <a href="mailto:${s.supportEmail || ''}" style="display:flex; align-items:center; gap:12px; padding:16px;">
      <div style="width:38px;height:38px;border-radius:11px;background:var(--surface-2);display:flex;align-items:center;justify-content:center;">✉️</div>
      <span style="font-size:13.5px;">Email our support team</span>
    </a>`;

  const notice = await getDocs(collection(db, 'notices')).catch(() => null);
  if (notice) {
    const active = notice.docs.map(d => d.data()).find(n => n.status === 'active');
    if (active) {
      document.getElementById('noticeTitle').textContent = '📢 ' + (active.title || 'NOTICE');
      document.getElementById('noticeBody').textContent = active.body || '';
      setTimeout(() => document.getElementById('noticeModal').classList.add('show'), 900);
    }
  }

  const banners = await getDocs(collection(db, 'banners')).catch(() => null);
  if (banners) {
    const b = banners.docs.map(d => d.data()).filter(x => x.status === 'active').sort((a,z)=>(a.sortOrder||0)-(z.sortOrder||0))[0];
    if (b) {
      document.getElementById('bannerSlot').innerHTML = `
        <div class="promo-banner">
          <h2>${b.title || ''}</h2>
          <p>${b.subtitle || ''}</p>
          ${b.linkUrl ? `<a class="promo-chip" href="${b.linkUrl}" target="_blank">✈️ ${b.linkLabel || 'Learn more'}</a>` : ''}
        </div>`;
    }
  }
}

// ---------------- CATALOG DATA ----------------
async function loadCatalog() {
  const [prodSnap, pmSnap, rankSnap] = await Promise.all([
    getDocs(collection(db, 'products')),
    getDocs(collection(db, 'paymentMethods')),
    getDocs(collection(db, 'ranks')),
  ]);
  state.products = prodSnap.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(p => p.status === 'active').sort((a,z) => (a.sortOrder||0)-(z.sortOrder||0));
  state.paymentMethods = pmSnap.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(p => p.status === 'active').sort((a,z) => (a.sortOrder||0)-(z.sortOrder||0));
  state.ranks = rankSnap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a,z) => (a.sortOrder||0)-(z.sortOrder||0));

  renderProductGrid();
  loadRecentOrders();
}

function renderProductGrid() {
  const grid = document.getElementById('prodGrid');
  if (!state.products.length) {
    grid.innerHTML = `<p style="grid-column:1/-1; color:var(--text-muted); font-size:13px;">No products yet — add some from the admin panel.</p>`;
    return;
  }
  grid.innerHTML = state.products.map(p => `
    <div class="prod-card" style="cursor:pointer;" onclick="UI.openProduct('${p.id}')">
      <div class="prod-thumb">${p.icon || '💎'}</div>
      <div class="prod-label">${p.name}</div>
    </div>`).join('');
}

async function loadRecentOrders() {
  try {
    const snap = await getDocs(query(collection(db, 'orders'), where('status', '==', 'completed')));
    const rows = snap.docs.map(d => d.data()).sort((a,z) => (z.createdAt?.seconds||0)-(a.createdAt?.seconds||0)).slice(0, 6);
    if (!rows.length) return;
    document.getElementById('recentTitle').style.display = 'flex';
    const box = document.getElementById('recentOrders');
    box.style.display = 'block';
    box.innerHTML = rows.map(r => `
      <div style="display:flex; align-items:center; gap:11px; padding:12px 16px; border-bottom:1px solid var(--border);">
        <div class="avatar" style="border-radius:11px;">${(r.customerName||'U').charAt(0).toUpperCase()}</div>
        <div style="flex:1;">
          <div style="font-size:13px; font-weight:700;">${r.customerName || 'Customer'}</div>
          <div style="font-size:11.5px; color:var(--text-muted);">${r.packageName} — ${money(r.price)}</div>
        </div>
        <span class="badge badge-ok">✓ Done</span>
      </div>`).join('');
  } catch (e) { /* fine if empty / no perms yet */ }
}

// ---------------- AUTH ----------------
const Auth = {
  async login(email, pass) {
    try {
      await signInWithEmailAndPassword(auth, email, pass);
      UI.go('home');
    } catch (e) { toast(friendlyAuthError(e)); }
  },
  async register(name, email, pass) {
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      await updateProfile(cred.user, { displayName: name });
      await ensureUserDoc(cred.user, name);
      UI.go('home');
    } catch (e) { toast(friendlyAuthError(e)); }
  },
  async googleLogin() {
    try {
      const provider = new GoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      await ensureUserDoc(cred.user, cred.user.displayName || 'Player');
      UI.go('home');
    } catch (e) { toast(friendlyAuthError(e)); }
  },
  async logout() {
    await signOut(auth);
    toast('Logged out');
    UI.go('home');
  }
};
window.Auth = Auth;

function friendlyAuthError(e) {
  const code = e.code || '';
  if (code.includes('wrong-password') || code.includes('invalid-credential')) return 'Incorrect email or password.';
  if (code.includes('user-not-found')) return 'No account found with that email.';
  if (code.includes('email-already-in-use')) return 'An account with that email already exists.';
  if (code.includes('weak-password')) return 'Password should be at least 6 characters.';
  return 'Something went wrong. Please try again.';
}

async function ensureUserDoc(user, name) {
  const ref = doc(db, 'users', user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      name: name || user.displayName || 'Player',
      email: user.email,
      walletBalance: 0,
      totalSpend: 0,
      weeklySpend: 0,
      supportPin: randomPin(),
      rankId: state.ranks[0]?.id || '',
      status: 'active',
      createdAt: serverTimestamp(),
    });
  }
}

// Real-time auth + user doc listener — this is what makes wallet top-ups
// and order status changes feel "instant" the moment an admin approves them.
onAuthStateChanged(auth, async (user) => {
  state.currentUser = user;
  if (state.unsubUser) { state.unsubUser(); state.unsubUser = null; }

  if (user) {
    await ensureUserDoc(user, user.displayName);
    state.unsubUser = onSnapshot(doc(db, 'users', user.uid), (snap) => {
      state.userDoc = snap.exists() ? { id: snap.id, ...snap.data() } : null;
      renderTopbar();
      if (state.currentView === 'account') renderAccount();
    });
  } else {
    state.userDoc = null;
    renderTopbar();
  }
  UI.renderNav();
});

function renderTopbar() {
  const slot = document.getElementById('topbarRight');
  if (state.currentUser && state.userDoc) {
    slot.innerHTML = `
      <div class="wallet-pill">💳 ${money(state.userDoc.walletBalance)}</div>
      <div class="avatar" style="cursor:pointer;" onclick="UI.go('account')">${(state.userDoc.name||'U').charAt(0).toUpperCase()}</div>`;
  } else {
    slot.innerHTML = `<button class="btn btn-primary btn-sm" onclick="UI.go('login')">Login</button>`;
  }
}

// ---------------- VIEW ROUTING ----------------
const UI = {
  go(view) {
    if (['orders','codes','addmoney','account'].includes(view) && !state.currentUser) {
      toast('Please login first');
      view = 'login';
    }
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById('view-' + view);
    if (!target) return;
    target.classList.add('active');
    state.currentView = view;
    UI.renderNav();
    document.getElementById('siteFooter').style.display = ['home','account','orders','codes'].includes(view) ? 'block' : 'none';
    document.querySelector('.main').scrollTo({ top: 0 });
    UI.closeSidebar();

    if (view === 'orders') renderOrders();
    if (view === 'codes') renderCodes();
    if (view === 'account') renderAccount();
    if (view === 'addmoney') renderAddMoney();
  },

  renderNav() {
    const loggedIn = !!state.currentUser;
    const items = loggedIn
      ? [['home','🏠','Home'], ['orders','🛍️','Orders'], ['__fab','+',''], ['codes','🎫','Codes'], ['account','👤','Account']]
      : [['home','🏠','Home'], ['tutorial','▶️','Tutorial'], ['topup','▦','TopUp'], ['contact','🎧','Contact']];

    document.getElementById('bottomnav').innerHTML = items.map(([key,icon,label]) => {
      if (key === '__fab') return `<div class="nav-fab" onclick="UI.go('addmoney')">+</div>`;
      const target = key === 'topup' ? 'home' : key;
      const active = state.currentView === target ? 'active' : '';
      return `<div class="nav-item ${active}" onclick="UI.go('${target}')">
                <div style="font-size:18px;">${icon}</div><div>${label}</div>
              </div>`;
    }).join('');

    const sbItems = loggedIn
      ? [['home','🏠','Home'],['orders','🛍️','My Orders'],['addmoney','💳','Add Money'],['codes','🎫','My Codes'],['account','👤','My Account'],['contact','🎧','Contact Us']]
      : [['home','🏠','Home'],['tutorial','▶️','Tutorial'],['contact','🎧','Contact Us']];
    let sbHtml = sbItems.map(([key,icon,label]) =>
      `<div class="sb-item ${state.currentView===key?'active':''}" onclick="UI.go('${key}')">${icon} <span>${label}</span></div>`).join('');
    sbHtml += loggedIn
      ? `<div class="sb-item" onclick="Auth.logout(); UI.closeSidebar();">🚪 <span>Logout</span></div>`
      : `<div class="sb-item" onclick="UI.go('login')">🔑 <span>Login</span></div>`;
    document.getElementById('sbNav').innerHTML = sbHtml;
    document.getElementById('sbName').textContent = loggedIn ? (state.userDoc?.name || 'Player') : 'Guest';
    document.getElementById('sbSub').textContent = loggedIn ? 'Member' : 'Not logged in';
    document.getElementById('sbAva').textContent = loggedIn ? (state.userDoc?.name||'U').charAt(0).toUpperCase() : 'N';
  },

  openSidebar() { document.getElementById('sidebar').classList.add('show'); document.getElementById('sbBackdrop').classList.add('show'); },
  closeSidebar() { document.getElementById('sidebar').classList.remove('show'); document.getElementById('sbBackdrop').classList.remove('show'); },

  async openProduct(productId) {
    const product = state.products.find(p => p.id === productId);
    if (!product) return;
    state.activeProduct = product;
    document.getElementById('pdThumb').textContent = product.icon || '💎';
    document.getElementById('pdTitle').textContent = product.name;
    document.getElementById('pdDelivery').textContent = '⚡ ' + (product.deliveryNote || '2-second delivery');
    document.getElementById('pdDesc').textContent = product.description || '';

    const pkgSnap = await getDocs(collection(db, 'products', productId, 'packages'));
    const packages = pkgSnap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(p => p.status === 'active').sort((a,z) => (a.sortOrder||0)-(z.sortOrder||0));

    document.getElementById('packGrid').innerHTML = packages.length ? packages.map((pk, i) => `
      <label class="pack-card ${i===0?'sel':''}" data-price="${pk.price}" data-name="${pk.name}" data-id="${pk.id}">
        <input type="radio" name="package" value="${pk.id}" ${i===0?'checked':''} style="display:none;" onchange="UI.selectPack(this)">
        <div class="nm">${pk.name}</div><div class="pr">BDT ${pk.price}</div>
      </label>`).join('') : `<p style="grid-column:1/-1; font-size:13px; color:var(--text-muted);">No packages configured yet.</p>`;

    state.selectedPackage = packages[0] || null;

    document.getElementById('productPayGrid').innerHTML = state.paymentMethods.map((m, i) => `
      <label class="pay-card ${i===0?'sel':''}" data-method='${JSON.stringify(m).replace(/'/g,"&apos;")}'>
        <input type="radio" name="pmethod" value="${m.id}" ${i===0?'checked':''} style="display:none;" onchange="UI.selectProductPay(this)">
        <b style="color:${m.logoColor||'#4f46e5'}">${m.name}</b>
        <div class="sub">${m.receiveNumber ? 'Instant Pay' : 'Wallet Pay'}</div>
      </label>`).join('');

    updateWalletNote();
    UI.go('product');
  },

  selectPack(el) {
    document.querySelectorAll('.pack-card').forEach(c => c.classList.remove('sel'));
    el.closest('.pack-card').classList.add('sel');
    const card = el.closest('.pack-card');
    state.selectedPackage = { id: card.dataset.id, name: card.dataset.name, price: Number(card.dataset.price) };
    updateWalletNote();
  },

  selectProductPay(el) {
    document.querySelectorAll('#productPayGrid .pay-card').forEach(c => c.classList.remove('sel'));
    el.closest('.pay-card').classList.add('sel');
    const method = JSON.parse(el.closest('.pay-card').dataset.method.replace(/&apos;/g,"'"));
    document.getElementById('orderTxnField').style.display = method.receiveNumber ? 'block' : 'none';
  },
};
window.UI = UI;

function updateWalletNote() {
  const box = document.getElementById('walletBalanceNote');
  const bal = state.userDoc?.walletBalance || 0;
  const need = state.selectedPackage?.price || 0;
  box.innerHTML = `ℹ️ Your wallet balance: <b style="color:var(--text); font-family:var(--font-mono);">${money(bal)}</b><br>ℹ️ This package costs <b style="color:var(--text); font-family:var(--font-mono);">${money(need)}</b>`;
}

// ---------------- ORDER SUBMIT ----------------
document.getElementById('orderForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.currentUser) { UI.go('login'); return; }
  const product = state.activeProduct;
  const pkg = state.selectedPackage;
  const playerId = document.getElementById('playerIdInput').value.trim();
  const methodEl = document.querySelector('#productPayGrid input:checked');
  if (!product || !pkg || !playerId || !methodEl) { toast('Please fill in all fields.'); return; }
  const method = state.paymentMethods.find(m => m.id === methodEl.value);
  const txnId = document.getElementById('orderTxnInput').value.trim();

  if (method.receiveNumber && !txnId) { toast('Please enter your Transaction ID.'); return; }
  if (!method.receiveNumber && (state.userDoc?.walletBalance || 0) < pkg.price) {
    toast('Insufficient wallet balance — please add money first.');
    return;
  }

  const btn = document.getElementById('buyBtn');
  btn.disabled = true; btn.textContent = 'Placing order…';
  try {
    await addDoc(collection(db, 'orders'), {
      orderNo: orderNo(),
      userId: state.currentUser.uid,
      customerName: state.userDoc?.name || state.currentUser.email,
      productId: product.id,
      packageId: pkg.id,
      productName: product.name,
      packageName: pkg.name,
      playerId,
      price: pkg.price,
      paymentMethod: method.name,
      transactionId: txnId || null,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
    toast('Order placed! Track it from My Orders.');
    UI.go('orders');
  } catch (err) {
    toast('Could not place order: ' + err.message);
  }
  btn.disabled = false; btn.textContent = 'Buy Now';
});

// ---------------- ORDERS LIST ----------------
async function renderOrders() {
  const box = document.getElementById('ordersList');
  box.innerHTML = `<div class="spinner"></div>`;
  const snap = await getDocs(query(collection(db, 'orders'), where('userId', '==', state.currentUser.uid)));
  const orders = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a,z) => (z.createdAt?.seconds||0)-(a.createdAt?.seconds||0));

  if (!orders.length) {
    box.innerHTML = `<div class="empty-card"><p>No order data found!</p><button class="btn btn-primary" onclick="UI.go('home')">Order Now</button></div>`;
    return;
  }
  box.innerHTML = orders.map(o => `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:flex-start;">
        <div>
          <b style="font-size:14px;">${o.productName}</b><br>
          <span style="font-size:12px; color:var(--text-muted);">${o.packageName} · ID: ${o.playerId}</span>
        </div>
        ${o.status==='completed' ? '<span class="badge badge-ok">✓ Done</span>'
          : o.status==='cancelled' ? '<span class="badge badge-bad">✕ Cancelled</span>'
          : '<span class="badge badge-pending">⏳ Pending</span>'}
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:12px; font-size:12px; color:var(--text-muted);">
        <span>${o.orderNo} · ${fmtDate(o.createdAt)}</span>
        <b style="color:var(--text); font-family:var(--font-mono);">${money(o.price)}</b>
      </div>
      ${o.status==='cancelled' && o.cancelReason ? `<div style="margin-top:10px; font-size:12px; color:#c11c1c; background:#fff0f0; padding:9px 12px; border-radius:9px;">Reason: ${o.cancelReason}</div>` : ''}
    </div>`).join('');
}

// ---------------- REDEEM CODES ----------------
document.getElementById('redeemForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = document.getElementById('redeemInput').value.trim().toUpperCase();
  if (!code) return;
  try {
    const ref = doc(db, 'redeemCodes', code);
    const snap = await getDoc(ref);
    if (!snap.exists()) { toast('Invalid code.'); return; }
    const data = snap.data();
    if (data.status !== 'active') { toast('This code has already been used or is disabled.'); return; }

    await updateDoc(ref, { status: 'reserved', reservedBy: state.currentUser.uid, reservedAt: serverTimestamp() });
    await addDoc(collection(db, 'walletRequests'), {
      userId: state.currentUser.uid,
      amount: data.amount,
      method: 'Redeem Code',
      transactionId: code,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
    toast(`Code accepted! ${money(data.amount)} will be added to your wallet shortly.`);
    document.getElementById('redeemInput').value = '';
    renderCodes();
  } catch (err) { toast('Could not redeem code: ' + err.message); }
});

async function renderCodes() {
  const box = document.getElementById('codesList');
  const snap = await getDocs(query(collection(db, 'redeemCodes'), where('reservedBy', '==', state.currentUser.uid))).catch(() => null);
  const items = snap ? snap.docs.map(d => d.data()) : [];
  if (!items.length) {
    box.innerHTML = `<div class="empty-card"><p>No code data found!</p><button class="btn btn-primary" onclick="UI.go('home')">Order Now</button></div>`;
    return;
  }
  box.innerHTML = items.map(c => `
    <div class="card" style="display:flex; justify-content:space-between; align-items:center;">
      <div><b style="font-family:var(--font-mono);">${c.transactionId||''}</b></div>
      <span class="badge badge-ok">+${money(c.amount)}</span>
    </div>`).join('');
}

// ---------------- ADD MONEY ----------------
function renderAddMoney() {
  const grid = document.getElementById('topupPayGrid');
  const manual = state.paymentMethods.filter(m => m.receiveNumber);
  if (!manual.length) {
    grid.innerHTML = `<p style="grid-column:1/-1; font-size:13px; color:var(--text-muted);">No manual payment methods configured yet.</p>`;
    return;
  }
  grid.innerHTML = manual.map((m, i) => `
    <label class="pay-card ${i===0?'sel':''}" data-method='${JSON.stringify(m).replace(/'/g,"&apos;")}'>
      <input type="radio" name="addmoney-method" value="${m.id}" ${i===0?'checked':''} style="display:none;" onchange="selectTopupMethod(this)">
      <b style="color:${m.logoColor||'#4f46e5'}">${m.name}</b>
      <div class="sub">Instant Pay</div>
    </label>`).join('');
  showMethodDetail(manual[0]);
}
function showMethodDetail(m) {
  document.getElementById('methodDetailBox').style.display = 'block';
  document.getElementById('methodNumber').textContent = m.receiveNumber;
  document.getElementById('methodInstr').textContent = m.instructions || '';
  document.getElementById('txnField').style.display = 'block';
}
window.selectTopupMethod = function (el) {
  document.querySelectorAll('#topupPayGrid .pay-card').forEach(c => c.classList.remove('sel'));
  el.closest('.pay-card').classList.add('sel');
  showMethodDetail(JSON.parse(el.closest('.pay-card').dataset.method.replace(/&apos;/g,"'")));
};

document.getElementById('addMoneyForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const amount = Number(document.getElementById('amountInput').value);
  const methodEl = document.querySelector('#topupPayGrid input:checked');
  const txn = document.getElementById('txnInput').value.trim();
  if (!amount || amount <= 0 || !methodEl || !txn) { toast('Please fill in all fields.'); return; }
  const method = state.paymentMethods.find(m => m.id === methodEl.value);
  try {
    await addDoc(collection(db, 'walletRequests'), {
      userId: state.currentUser.uid,
      amount, method: method.name, transactionId: txn,
      status: 'pending', createdAt: serverTimestamp(),
    });
    toast('Request submitted! Your wallet will be credited once verified.');
    UI.go('account');
  } catch (err) { toast('Could not submit request: ' + err.message); }
});

// ---------------- ACCOUNT ----------------
async function renderAccount() {
  const box = document.getElementById('accountContent');
  if (!state.userDoc) { box.innerHTML = `<div class="spinner"></div>`; return; }
  const u = state.userDoc;
  const ranks = state.ranks;
  let idx = ranks.findIndex(r => r.id === u.rankId);
  if (idx < 0) idx = 0;
  const current = ranks[idx] || { name: 'Bronze', icon: '🥉', minSpend: 0, maxSpend: 100 };
  const next = ranks[idx + 1];
  const spend = u.totalSpend || 0;
  const min = current.minSpend || 0;
  const max = current.maxSpend != null ? current.maxSpend : min + 100;
  const progress = max > min ? Math.min(100, Math.max(0, ((spend - min) / (max - min)) * 100)) : 100;

  const ordersSnap = await getDocs(query(collection(db, 'orders'), where('userId', '==', state.currentUser.uid))).catch(() => null);
  const orderCount = ordersSnap ? ordersSnap.size : 0;

  box.innerHTML = `
    <div class="card" style="text-align:center; padding:26px 20px;">
      <div class="avatar" style="width:76px; height:76px; border-radius:22px; font-size:28px; margin:0 auto 14px;">${(u.name||'U').charAt(0).toUpperCase()}</div>
      <h2 style="font-family:var(--font-display); font-size:20px; font-weight:800;">${u.name}</h2>
      <span class="badge badge-ok" style="margin:10px 0;">✓ Verified</span>
      <div style="font-size:12px; color:var(--text-muted); font-family:var(--font-mono);">🛡️ Support PIN: ${u.supportPin}</div>
      <div style="display:flex; align-items:center; justify-content:center; gap:10px; background:var(--surface-2); border-radius:13px; padding:12px; margin-top:16px;">
        <div style="font-size:20px;">${current.icon}</div>
        <div style="text-align:left;"><b style="font-size:13px;">${current.name} Member</b><br><small style="color:var(--text-muted); font-size:10.5px;">Current Rank</small></div>
      </div>
    </div>

    <div class="card">
      <span style="font-size:12.5px; color:var(--text-muted);">💳 Wallet Balance</span>
      <div style="font-family:var(--font-display); font-size:32px; font-weight:800; color:var(--primary); margin:4px 0 14px;">
        <span style="font-size:16px; color:var(--text-muted);">Tk</span> ${Math.round(u.walletBalance||0).toLocaleString()}
      </div>
      <button class="btn btn-accent btn-block" onclick="UI.go('addmoney')">Add Money</button>
    </div>

    <div class="card" style="text-align:center;">
      <div style="font-size:30px;">${current.icon}</div>
      <div style="font-size:11px; color:var(--text-muted); font-family:var(--font-mono); margin-top:6px;">LEVEL ${idx+1}</div>
      <div style="font-family:var(--font-display); font-size:26px; font-weight:800; margin:4px 0;">${current.name}</div>
      <div style="height:7px; background:var(--surface-2); border-radius:999px; overflow:hidden; margin:14px 0 6px;">
        <div style="height:100%; width:${progress}%; background:linear-gradient(90deg,var(--primary),var(--secondary)); border-radius:999px;"></div>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:10.5px; color:var(--text-faint); font-family:var(--font-mono);">
        <span>${money(min)} – ${current.maxSpend!=null ? money(current.maxSpend) : '∞'}</span><span>${Math.round(progress)}%</span>
      </div>
      ${next ? `<div style="font-size:12px; color:var(--accent); margin-top:10px;">✨ Need ${money(Math.max(0,next.minSpend-spend))} more to unlock ${next.name}</div>`
             : `<div style="font-size:12px; color:var(--accent); margin-top:10px;">🏆 You've reached the top rank!</div>`}
    </div>

    <div class="stat-grid">
      <div class="stat-box"><div class="lab">Orders</div><div class="val">${orderCount}</div></div>
      <div class="stat-box"><div class="lab">Total Spend</div><div class="val">${money(u.totalSpend)}</div></div>
      <div class="stat-box"><div class="lab">Weekly Spend</div><div class="val">${money(u.weeklySpend)}</div></div>
      <div class="stat-box"><div class="lab">Rank</div><div class="val" style="font-size:16px;">${current.name}</div></div>
    </div>

    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:14px;">
        <div><span style="color:var(--primary); font-size:11px; font-weight:800; letter-spacing:1px; text-transform:uppercase;">Rank Journey</span>
          <h3 style="font-family:var(--font-display); font-size:17px;">Your Path</h3></div>
        <span style="font-family:var(--font-mono); color:var(--text-muted); font-size:12px;">${idx+1}/${ranks.length}</span>
      </div>
      ${ranks.map((r,i) => `
        <div style="display:flex; align-items:center; gap:12px; padding:10px 0; ${i<ranks.length-1?'border-bottom:1px solid var(--border);':''}">
          <div style="width:36px; height:36px; border-radius:11px; background:var(--surface-2); display:flex; align-items:center; justify-content:center; font-size:16px; ${i===idx?'box-shadow:0 0 0 3px #e0e3ff;':''}">${r.icon}</div>
          <div style="flex:1;"><b style="font-size:13.5px; display:block;">${r.name}</b><span style="font-size:11px; color:var(--text-muted); font-family:var(--font-mono);">${money(r.minSpend)}${r.maxSpend!=null?' – '+money(r.maxSpend):'+'}</span></div>
          ${i===idx ? '<span class="badge badge-ok">✓ Current</span>' : i<idx ? '<span class="badge badge-ok">✓ Unlocked</span>' : '<span class="badge" style="background:var(--surface-2); color:var(--text-faint);">🔒 Locked</span>'}
        </div>`).join('')}
    </div>

    <div class="section-pad">
      <div class="card" style="display:flex; align-items:center; gap:12px;">
        <div style="width:36px;height:36px;border-radius:11px;background:var(--surface-2);display:flex;align-items:center;justify-content:center;">👤</div>
        <div><div style="font-size:10px; color:var(--text-muted); text-transform:uppercase; letter-spacing:1px;">Name</div><div style="font-family:var(--font-mono); font-weight:700;">${u.name}</div></div>
      </div>
      <div class="card" style="display:flex; align-items:center; gap:12px;">
        <div style="width:36px;height:36px;border-radius:11px;background:var(--surface-2);display:flex;align-items:center;justify-content:center;">🪪</div>
        <div><div style="font-size:10px; color:var(--text-muted); text-transform:uppercase; letter-spacing:1px;">User ID</div><div style="font-family:var(--font-mono); font-weight:700;">${state.currentUser.uid.slice(0,8).toUpperCase()}</div></div>
      </div>
      <button class="btn btn-ghost btn-block" onclick="Auth.logout()">Logout</button>
    </div>`;
}

// ---------------- FORM BINDINGS ----------------
document.getElementById('loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  Auth.login(document.getElementById('loginEmail').value, document.getElementById('loginPassword').value);
});
document.getElementById('registerForm').addEventListener('submit', (e) => {
  e.preventDefault();
  Auth.register(
    document.getElementById('regName').value.trim(),
    document.getElementById('regEmail').value.trim(),
    document.getElementById('regPassword').value
  );
});

// ---------------- BOOT ----------------
(async function boot() {
  await loadSettings();
  await loadCatalog();
  UI.renderNav();
})();

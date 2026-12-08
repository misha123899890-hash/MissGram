const socket = io();
let currentUser = null;
let allChats = [];
let allUsers = [];
let activeChat = null;
let tempPhone = '';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3500);
}

function setTheme(theme) {
  document.body.className = theme === 'dark' ? '' : theme;
  localStorage.setItem('missgram_theme', theme);
}
setTheme(localStorage.getItem('missgram_theme') || 'dark');

function logout() {
  localStorage.removeItem('missgram_phone');
  document.cookie = "missgram_phone=; max-age=0; path=/";
  location.reload();
}

// --- АВТОРИЗАЦИЯ ---
function requestCode() {
  tempPhone = document.getElementById('inp-phone').value.trim();
  socket.emit('request_code', { phone: tempPhone });
}

socket.on('code_sent', ({ phone, demoCode }) => {
  tempPhone = phone;
  document.getElementById('step-phone').classList.add('hidden');
  document.getElementById('step-code').classList.remove('hidden');
  document.getElementById('code-phone-title').textContent = phone;
  toast('Код: ' + demoCode);
});

function verifyCode() {
  socket.emit('verify_code', { phone: tempPhone, code: document.getElementById('inp-code').value, deviceId: navigator.userAgent });
}

socket.on('need_register', ({ phone }) => {
  tempPhone = phone;
  document.getElementById('step-code').classList.add('hidden');
  document.getElementById('step-reg').classList.remove('hidden');
});

function completeRegister() {
  socket.emit('complete_register', {
    phone: tempPhone,
    firstName: document.getElementById('inp-fname').value,
    lastName: document.getElementById('inp-lname').value,
    username: document.getElementById('inp-uname').value,
    password: document.getElementById('inp-reg-pass').value,
    deviceId: navigator.userAgent
  });
}

socket.on('auth_err', (msg) => toast('⚠️ ' + msg));
socket.on('toast_err', (msg) => toast('⚠️ ' + msg));
socket.on('toast_ok', (msg) => toast(msg));
socket.on('account_frozen', () => document.getElementById('frozen-screen').classList.remove('hidden'));
socket.on('banned', () => { toast('Аккаунт заблокирован'); setTimeout(() => location.reload(), 2000); });

socket.on('auth_ok', ({ user, chats, users }) => {
  currentUser = user;
  allChats = chats;
  allUsers = users;
  localStorage.setItem('missgram_phone', user.phone);
  document.cookie = `missgram_phone=${user.phone}; max-age=${365*24*60*60}; path=/; SameSite=Lax`;
  document.getElementById('auth-screen').classList.add('hidden');
  updateUI();
});

socket.on('user_updated', (user) => { currentUser = user; updateUI(); });
socket.on('users_updated', (users) => { allUsers = users; renderContacts(); });

// --- ОТРИСОВКА ПРОФИЛЯ ---
function updateUI() {
  if (!currentUser) return;
  
  const avatarEl = document.getElementById('prof-avatar');
  if (currentUser.avatar) {
    avatarEl.style.backgroundImage = `url(${currentUser.avatar})`;
    avatarEl.textContent = '';
  } else {
    avatarEl.style.backgroundImage = 'none';
    avatarEl.textContent = (currentUser.firstName || 'U').charAt(0).toUpperCase();
  }

  document.getElementById('prof-name').textContent = `${currentUser.firstName} ${currentUser.lastName || ''}`.trim();
  document.getElementById('prof-uname').textContent = '@' + currentUser.username;
  document.getElementById('prof-phone').textContent = currentUser.phone;
  document.getElementById('prof-stars').textContent = currentUser.stars;
  document.getElementById('prof-ton').textContent = currentUser.ton;
  document.getElementById('prof-level').textContent = currentUser.level || 1;
  
  const xpPercent = ((currentUser.xp || 0) / ((currentUser.level || 1) * 100)) * 100;
  document.getElementById('prof-xp-bar').style.width = Math.min(xpPercent, 100) + '%';

  const badges = document.getElementById('prof-badges');
  badges.innerHTML = '';
  if (currentUser.role === 'dev') badges.innerHTML += '<span class="badge badge-dev">👑 Dev</span>';
  else if (currentUser.role === 'admin') badges.innerHTML += '<span class="badge badge-admin">🛡️ Admin</span>';
  if (currentUser.premium) badges.innerHTML += '<span class="badge badge-premium">⭐ Premium</span>';
  if (currentUser.verified) badges.innerHTML += '<span class="badge badge-verified">✔️</span>';

  const devPanel = document.getElementById('dev-panel');
  if (currentUser.role === 'dev' || currentUser.role === 'admin') devPanel.classList.remove('hidden');
  else devPanel.classList.add('hidden');

  renderChats();
  renderContacts();
  renderGifts();
}

function switchTab(tab) {
  const tabs = ['chats', 'contacts', 'settings', 'profile'];
  tabs.forEach(t => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
    document.getElementById('nav-' + t).classList.toggle('active', t === tab);
  });
}

function saveProfile() {
  socket.emit('update_profile', {
    phone: currentUser.phone,
    firstName: document.getElementById('set-fname').value,
    lastName: document.getElementById('set-lname').value,
    username: document.getElementById('set-uname').value,
    bio: document.getElementById('set-bio').value,
    avatar: currentUser.avatar
  });
  toast('Профиль обновлен');
}

// --- ЧАТЫ ---
function renderChats() {
  const list = document.getElementById('chats-list');
  list.innerHTML = '';
  allChats.forEach(c => {
    const item = el('div', 'chat-item');
    item.onclick = () => openChat(c);
    const av = el('div', 'avatar', (c.title || 'C').charAt(0));
    if (c.avatar) { av.style.backgroundImage = `url(${c.avatar})`; av.textContent = ''; }
    const info = el('div', 'chat-info');
    info.innerHTML = `<div class="chat-top"><div class="chat-name">${c.title}</div><div class="chat-time">${c.lastTime || ''}</div></div><div class="chat-last">${c.lastMessage || 'Нет сообщений'}</div>`;
    item.append(av, info);
    list.appendChild(item);
  });
}

function renderContacts() {
  const list = document.getElementById('contacts-list');
  list.innerHTML = '';
  allUsers.filter(u => u.phone !== currentUser.phone).forEach(u => {
    const item = el('div', 'chat-item');
    item.onclick = () => socket.emit('open_private_chat', { myPhone: currentUser.phone, targetUsername: u.username });
    const av = el('div', 'avatar', (u.firstName || 'U').charAt(0));
    if (u.avatar) { av.style.backgroundImage = `url(${u.avatar})`; av.textContent = ''; }
    const info = el('div', 'chat-info');
    info.innerHTML = `<div class="chat-top"><div class="chat-name">${u.firstName} ${u.lastName || ''}</div></div><div class="chat-last">@${u.username}</div>`;
    item.append(av, info);
    list.appendChild(item);
  });
}

function openChat(chat) {
  activeChat = chat;
  document.getElementById('room-title').textContent = chat.title;
  document.getElementById('chat-room').classList.remove('hidden');
  socket.emit('load_messages', { chatId: chat.chatId });
}

function closeChat() {
  activeChat = null;
  document.getElementById('chat-room').classList.add('hidden');
}

socket.on('chat_messages', ({ chatId, messages }) => {
  if (!activeChat || activeChat.chatId !== chatId) return;
  const area = document.getElementById('messages-area');
  area.innerHTML = '';
  messages.forEach(appendMessage);
});

socket.on('new_message', (msg) => {
  if (activeChat && activeChat.chatId === msg.chatId) appendMessage(msg);
});

function appendMessage(m) {
  const area = document.getElementById('messages-area');
  const b = el('div', 'bubble ' + (m.senderPhone === currentUser.phone ? 'out' : 'in'));
  b.dataset.msgId = m._id;
  
  if (m.senderPhone !== currentUser.phone) {
    b.appendChild(el('div', 'bubble-sender', m.senderName));
  }
  
  b.append(el('div', '', m.text), el('div', 'bubble-meta', m.time));
  
  const reactions = el('div', 'reactions-bar');
  if (m.reactions) {
    Object.keys(m.reactions).forEach(emoji => {
      const r = el('div', 'reaction-btn', `${emoji} ${m.reactions[emoji]}`);
      r.onclick = () => socket.emit('add_reaction', { msgId: m._id, reaction: emoji });
      reactions.appendChild(r);
    });
  }
  const addReactionBtn = el('div', 'reaction-btn', '❤️');
  addReactionBtn.onclick = () => socket.emit('add_reaction', { msgId: m._id, reaction: '❤️' });
  reactions.appendChild(addReactionBtn);
  
  b.appendChild(reactions);
  area.appendChild(b);
  area.scrollTop = area.scrollHeight;
}

socket.on('reaction_updated', ({ msgId, reactions }) => {
  const bubble = document.querySelector(`.bubble[data-msg-id="${msgId}"]`);
  if (bubble) {
    let reactionsBar = bubble.querySelector('.reactions-bar');
    if (!reactionsBar) { reactionsBar = el('div', 'reactions-bar'); bubble.appendChild(reactionsBar); }
    reactionsBar.innerHTML = '';
    Object.keys(reactions).forEach(emoji => {
      const r = el('div', 'reaction-btn', `${emoji} ${reactions[emoji]}`);
      r.onclick = () => socket.emit('add_reaction', { msgId, reaction: emoji });
      reactionsBar.appendChild(r);
    });
  }
});

function sendMessage() {
  const inp = document.getElementById('msg-input');
  if (!activeChat || !inp.value.trim()) return;
  socket.emit('send_message', { chatId: activeChat.chatId, senderPhone: currentUser.phone, text: inp.value });
  inp.value = '';
}

// --- NFT И МАГАЗИН ---
function renderGifts() {
  const gifts = currentUser.gifts || [];
  document.getElementById('my-gifts-count').textContent = gifts.length;
  const myGrid = document.getElementById('my-gifts-grid');
  myGrid.innerHTML = '';
  gifts.forEach(g => {
    const card = el('div', 'nft-card');
    card.style.background = g.bg;
    card.innerHTML = `<div class="nft-ribbon">#${g.number}</div><div class="nft-emoji">${g.emoji}</div><div>${g.name}</div>`;
    if (g.isOnSale) {
      card.innerHTML += `<div style="color: #f59e0b; margin-top: 5px; font-weight: bold;">На продаже</div>`;
    } else {
      const btn = el('button', 'tg-btn', 'Продать');
      btn.style.cssText = 'margin-top: 8px; font-size: 12px; padding: 6px;';
      btn.onclick = () => {
        const price = prompt('Цена:');
        if (!price) return;
        const currency = prompt('Валюта (stars/ton):', 'stars');
        socket.emit('sell_nft', { phone: currentUser.phone, giftId: g.id, price: Number(price), currency });
      };
      card.appendChild(btn);
    }
    myGrid.appendChild(card);
  });
}

function openMarket() {
  const h = el('div', '', '🛒 Рынок NFT');
  h.style.cssText = 'font-size:18px; font-weight:700; margin-bottom:14px;';
  
  let marketHtml = '';
  allUsers.forEach(u => {
    if (u.gifts && u.gifts.length > 0) {
      u.gifts.forEach(g => {
        if (g.isOnSale) {
          marketHtml += `<div style="background: ${g.bg}; padding: 12px; border-radius: 12px; margin-bottom: 10px;">
            <div style="font-weight: 700;">${g.emoji} ${g.name}</div>
            <div style="margin-top: 4px;">Цена: ${g.price} ${g.currency}</div>
            <button class="tg-btn" style="margin-top: 8px; padding: 8px;" onclick="socket.emit('buy_market_nft', { buyerPhone: currentUser.phone, sellerPhone: '${u.phone}', giftId: '${g.id}' }); closeModal();">Купить</button>
          </div>`;
        }
      });
    }
  });

  const list = el('div');
  list.innerHTML = marketHtml || '<div style="color:var(--text-sec)">Пока никто не продает NFT</div>';
  showModal([h, list]);
}

// --- МАГАЗИН АВАТАРОК ---
function openAvatarPicker() {
  const h = el('div', '', 'Выберите аватарку');
  h.style.cssText = 'font-size:18px; font-weight:700; margin-bottom:14px; text-align:center;';
  
  const grid = el('div');
  grid.style.cssText = 'display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;';
  
  const avatars = [
    'https://i.postimg.cc/NjTTpsvg/9b652fe11b2ccf7521b93408c0f85457.jpg',
    'https://i.postimg.cc/RZffXSxN/9fb22e6864d97e911556cdab466903a3.jpg',
    'https://i.postimg.cc/43gc0DXf/a9399d55b3dc77b7435cf5abaae8fb33.jpg',
    'https://i.postimg.cc/T3mmCdvY/c07998f6a8d1adec5d9af689d990f25f.jpg',
    'https://i.postimg.cc/rpk4HBqF/fb3384b6cb5396e267b6825d56db62f0.jpg'
  ];
  
  avatars.forEach(url => {
    const img = el('img');
    img.src = url;
    img.style.cssText = 'width: 80px; height: 80px; border-radius: 50%; object-fit: cover; cursor: pointer; border: 2px solid var(--border); transition: 0.2s;';
    img.onclick = () => {
      socket.emit('update_profile', { phone: currentUser.phone, avatar: url });
      closeModal();
      toast('Аватарка обновлена!');
    };
    grid.appendChild(img);
  });
  
  showModal([h, grid]);
}

// --- ПАНЕЛЬ РАЗРАБОТЧИКА ---
function openDevAdminPanel() {
  const h = el('div', '', '👑 Управление пользователями');
  h.style.cssText = 'font-size:18px; font-weight:700; margin-bottom:14px; text-align:center;';
  
  const select = el('select', 'tg-input');
  select.innerHTML = '<option value="">Выберите пользователя...</option>';
  allUsers.forEach(u => {
    select.innerHTML += `<option value="${u.username}">${u.firstName} (@${u.username})</option>`;
  });

  const actions = el('div');
  actions.style.cssText = 'display: flex; flex-direction: column; gap: 8px; margin-top: 15px;';
  
  const btnBan = el('button', 'tg-btn', '🚫 Забанить навсегда');
  btnBan.style.background = '#ef4444';
  btnBan.onclick = () => {
    const reason = prompt('Причина бана:');
    if (reason && select.value) socket.emit('admin_ban', { adminPass: 'misha777', targetUsername: select.value, reason });
  };

  const btnFreeze = el('button', 'tg-btn', '❄️ Заморозить/Разморозить');
  btnFreeze.style.background = '#3b82f6';
  btnFreeze.onclick = () => {
    if (!select.value) return;
    const freeze = confirm('Нажмите ОК для заморозки, Отмена — разморозить');
    socket.emit('admin_freeze', { adminPass: 'misha777', targetUsername: select.value, freeze });
  };

  const btnPremium = el('button', 'tg-btn', '⭐ Выдать Premium');
  btnPremium.style.background = '#8b5cf6';
  btnPremium.onclick = () => {
    if (!select.value) return;
    const premium = confirm('Выдать Premium?');
    socket.emit('admin_set_role', { adminPass: 'misha777', targetUsername: select.value, premium });
  };

  const btnVerified = el('button', 'tg-btn', '✔️ Выдать Верификацию');
  btnVerified.style.background = '#2ea6ff';
  btnVerified.onclick = () => {
    if (!select.value) return;
    const verified = confirm('Выдать галочку?');
    socket.emit('admin_set_role', { adminPass: 'misha777', targetUsername: select.value, verified });
  };

  actions.append(btnBan, btnFreeze, btnPremium, btnVerified);
  showModal([h, select, actions]);
}

function toggleMaintenanceMode() {
  socket.emit('admin_toggle_maintenance', { adminPass: 'misha777' });
}

socket.on('maintenance_status', (isActive) => {
  if (isActive && currentUser && currentUser.role !== 'dev' && currentUser.role !== 'admin') {
    document.getElementById('maintenance-screen').classList.remove('hidden');
  } else {
    document.getElementById('maintenance-screen').classList.add('hidden');
  }
});

// --- ИГРЫ ---
function openWheelGame() {
  const h = el('div', '', '🎰 Колесо Фортуны');
  h.style.cssText = 'font-size:18px; font-weight:700; margin-bottom:14px; text-align:center;';
  const sub = el('div', '', 'Стоимость спина: 500 ⭐. Призы до 100 000 ⭐!');
  sub.style.cssText = 'font-size:14px; color:var(--text-sec); margin-bottom:20px; text-align:center;';

  const wheelWrap = el('div', 'wheel-container');
  wheelWrap.id = 'fortune-wheel';
  wheelWrap.style.background = 'conic-gradient(#2ea6ff 0deg 45deg, #1d4ed8 45deg 90deg, #10b981 90deg 135deg, #ef4444 135deg 180deg, #f59e0b 180deg 225deg, #8b5cf6 225deg 270deg, #ec4899 270deg 315deg, #14b8a6 315deg 360deg)';
  wheelWrap.innerHTML = '<div class="wheel-pointer"></div><div class="wheel-center">SPIN</div>';

  const btn = el('button', 'tg-btn', 'Крутить за 500 ⭐');
  btn.style.marginTop = '20px';
  btn.onclick = () => {
    if (currentUser.stars < 500) return toast('Недостаточно Stars!');
    btn.disabled = true; btn.textContent = 'Крутим...';
    const wheel = document.getElementById('fortune-wheel');
    wheel.style.transform = `rotate(${360 * 5 + Math.random() * 360}deg)`;
    socket.emit('spin_wheel', { playerPhone: currentUser.phone });
  };

  showModal([h, sub, wheelWrap, btn]);
}

socket.on('wheel_result', () => {
  setTimeout(() => {
    const btn = document.querySelector('.modal-card button');
    if (btn) { btn.disabled = false; btn.textContent = 'Крутить за 500 ⭐'; }
  }, 4000);
});

function openSportsBet() {
  const h = el('div', '', '🏆 Ставки на спорт');
  h.style.cssText = 'font-size:18px; font-weight:700; margin-bottom:14px;';
  const btn1 = el('button', 'tg-btn', '⚽ Реал - Барселона (х2)');
  btn1.style.marginBottom = '10px';
  btn1.onclick = () => {
    const amount = prompt('Сумма ставки?');
    if (amount) socket.emit('place_bet', { playerPhone: currentUser.phone, amount: Number(amount), match: 'Реал-Барса', coef: 2.0 });
    closeModal();
  };
  showModal([h, btn1]);
}

function openNewChatModal() {
  const target = prompt('Введите @username:');
  if (target) socket.emit('open_private_chat', { myPhone: currentUser.phone, targetUsername: target });
}

function showModal(nodes) {
  const box = document.getElementById('modal-content');
  box.innerHTML = '';
  nodes.forEach(n => box.appendChild(n));
  document.getElementById('modal-backdrop').classList.remove('hidden');
}
function closeModal() { document.getElementById('modal-backdrop').classList.add('hidden'); }

window.addEventListener('DOMContentLoaded', () => {
  let savedPhone = localStorage.getItem('missgram_phone');
  if (!savedPhone) {
    const match = document.cookie.match(new RegExp('(^| )missgram_phone=([^;]+)'));
    if (match) savedPhone = match[2];
  }
  if (savedPhone) socket.emit('auto_login', { phone: savedPhone });
});

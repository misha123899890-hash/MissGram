const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const users = {};
const messages = [];

const htmlPage = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>MissGram</title>
<style>
  body { margin: 0; font-family: -apple-system, sans-serif; background: #0e1621; color: #fff; }
  .box { max-width: 480px; margin: 0 auto; padding: 16px; }
  input, button { width: 100%; padding: 12px; margin: 6px 0; border-radius: 10px; border: none; box-sizing: border-box; font-size: 15px; }
  input { background: #17212b; color: #fff; border: 1px solid #2b5278; }
  button { background: #2b5278; color: #fff; font-weight: bold; cursor: pointer; }
  .card { background: #17212b; padding: 14px; border-radius: 12px; margin-bottom: 12px; }
  .tabs { display: flex; gap: 6px; margin-bottom: 12px; }
  .tabs button { padding: 8px; font-size: 13px; }
  #chatBox { height: 280px; overflow-y: auto; background: #0e1621; padding: 10px; border-radius: 10px; margin-bottom: 8px; border: 1px solid #17212b; }
  .msg { background: #182533; padding: 8px 12px; border-radius: 10px; margin-bottom: 6px; }
  .hidden { display: none; }
</style>
</head>
<body>
<div class="box">
  <div id="authScreen" class="card">
    <h2>MissGram</h2>
    <p>Вход по любому виртуальному номеру</p>
    <input id="phone" placeholder="Номер (например +888 777 77 77)">
    <input id="username" placeholder="Свободный @username">
    <input id="pass" type="password" placeholder="Пароль или код (например 12345)">
    <button onclick="login()">Войти / Регистрация</button>
  </div>

  <div id="appScreen" class="hidden">
    <div class="card">
      <b id="uName">@user</b> (<span id="uPhone"></span>)<br><br>
      ⭐ Звёзды: <b id="uStars">0</b> | 💎 TON: <b id="uTon">0</b>
    </div>

    <div class="tabs">
      <button onclick="showTab('chatTab')">💬 Чат</button>
      <button onclick="showTab('shopTab')">🎁 Подарки</button>
      <button onclick="showTab('adminTab')">⚙️ Накрутка</button>
    </div>

    <div id="chatTab" class="card">
      <div id="chatBox"></div>
      <input id="msgInput" placeholder="Написать сообщение всем...">
      <button onclick="sendMsg()">Отправить</button>
    </div>

    <div id="shopTab" class="card hidden">
      <h3>Магазин NFT-подарков</h3>
      <div class="msg">🐸 <b>Plush Pepe</b> — 5000 ⭐ <button onclick="buyGift('🐸 Plush Pepe', 5000)">Купить</button></div>
      <div class="msg">🧢 <b>Durov's Cap</b> — 2500 ⭐ <button onclick="buyGift('🧢 Durov Cap', 2500)">Купить</button></div>
      <div class="msg">💎 <b>Astral Shard</b> — 1000 ⭐ <button onclick="buyGift('💎 Astral Shard', 1000)">Купить</button></div>
      <h4>Мои подарки в профиле:</h4>
      <div id="myGifts">Пока пусто</div>
    </div>

    <div id="adminTab" class="card hidden">
      <h3>Выдать себе баланс</h3>
      <input id="addStars" type="number" placeholder="Сколько звёзд добавить">
      <input id="addTon" type="number" placeholder="Сколько TON добавить">
      <button onclick="addBalance()">Начислить себе</button>
    </div>
  </div>
</div>

<script src="/socket.io/socket.io.js"></script>
<script>
  const socket = io();
  let me = null;

  function login() {
    const phone = document.getElementById('phone').value.trim();
    const username = document.getElementById('username').value.trim() || '@user';
    const pass = document.getElementById('pass').value.trim();
    if (!phone || !pass) return alert('Введите номер и пароль');
    socket.emit('auth', { phone, username, pass });
  }

  socket.on('auth_ok', (data) => {
    me = data.user;
    document.getElementById('authScreen').classList.add('hidden');
    document.getElementById('appScreen').classList.remove('hidden');
    updateUI();
    document.getElementById('chatBox').innerHTML = '';
    data.messages.forEach(renderMsg);
  });

  socket.on('auth_err', (msg) => alert(msg));

  function updateUI() {
    document.getElementById('uName').innerText = me.username;
    document.getElementById('uPhone').innerText = me.phone;
    document.getElementById('uStars').innerText = me.stars;
    document.getElementById('uTon').innerText = me.ton;
    document.getElementById('myGifts').innerHTML = me.gifts.length ? me.gifts.join('<br>') : 'Пока пусто';
  }

  function showTab(id) {
    ['chatTab', 'shopTab', 'adminTab'].forEach(t => document.getElementById(t).classList.add('hidden'));
    document.getElementById(id).classList.remove('hidden');
  }

  function sendMsg() {
    const text = document.getElementById('msgInput').value.trim();
    if (!text) return;
    socket.emit('msg', { sender: me.username, text });
    document.getElementById('msgInput').value = '';
  }

  socket.on('new_msg', renderMsg);

  function renderMsg(m) {
    const box = document.getElementById('chatBox');
    box.innerHTML += '<div class="msg"><b>' + m.sender + ':</b> ' + m.text + '</div>';
    box.scrollTop = box.scrollHeight;
  }

  function addBalance() {
    const stars = Number(document.getElementById('addStars').value || 0);
    const ton = Number(document.getElementById('addTon').value || 0);
    socket.emit('add_balance', { phone: me.phone, stars, ton });
  }

  function buyGift(name, price) {
    if (me.stars < price) return alert('Не хватает звёзд! Зайдите во вкладку Накрутка.');
    socket.emit('buy_gift', { phone: me.phone, name, price });
  }

  socket.on('user_updated', (u) => {
    if (me && u.phone === me.phone) { me = u; updateUI(); }
  });
</script>
</body>
</html>`;

app.get('/', (req, res) => res.send(htmlPage));

io.on('connection', (socket) => {
  socket.on('auth', ({ phone, username, pass }) => {
    if (!users[phone]) {
      users[phone] = { phone, username, pass, stars: 1000, ton: 10, gifts: [] };
    } else if (users[phone].pass !== pass) {
      return socket.emit('auth_err', 'Неверный пароль от этого номера');
    }
    socket.emit('auth_ok', { user: users[phone], messages });
  });

  socket.on('msg', (m) => {
    messages.push(m);
    if (messages.length > 100) messages.shift();
    io.emit('new_msg', m);
  });

  socket.on('add_balance', ({ phone, stars, ton }) => {
    if (users[phone]) {
      users[phone].stars += stars;
      users[phone].ton += ton;
      socket.emit('user_updated', users[phone]);
    }
  });

  socket.on('buy_gift', ({ phone, name, price }) => {
    if (users[phone] && users[phone].stars >= price) {
      users[phone].stars -= price;
      users[phone].gifts.push(name);
      socket.emit('user_updated', users[phone]);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('MissGram running on port ' + PORT));

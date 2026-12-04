const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_SECRET = 'misha777';
const users = {};
const messages = [];

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

function getPublicUsers() {
  return Object.values(users).map(u => ({ username: u.username, giftsCount: u.gifts.length }));
}

io.on('connection', (socket) => {
  socket.on('auth', ({ phone, username, pass }) => {
    if (!users[phone]) {
      const taken = Object.values(users).some(u => u.username.toLowerCase() === username.toLowerCase());
      if (taken) return socket.emit('auth_err', 'Этот @username уже занят');
      users[phone] = { phone, username, pass, stars: 0, ton: 0, gifts: [] };
      io.emit('users_list', getPublicUsers());
    } else if (users[phone].pass !== pass) {
      return socket.emit('auth_err', 'Неверный код-пароль');
    }
    socket.emit('auth_ok', { user: users[phone], users: getPublicUsers(), messages });
  });

  socket.on('msg', (m) => {
    messages.push(m);
    if (messages.length > 300) messages.shift();
    io.emit('new_msg', m);
  });

  socket.on('buy_gift', ({ phone, name, price }) => {
    if (users[phone] && users[phone].stars >= price) {
      users[phone].stars -= price;
      users[phone].gifts.push(name);
      socket.emit('user_updated', users[phone]);
      io.emit('users_list', getPublicUsers());
    }
  });

  socket.on('admin_check', (p) => {
    if (p === ADMIN_SECRET) socket.emit('admin_ok');
    else socket.emit('auth_err', 'Неверный пароль админа');
  });

  socket.on('admin_give', ({ adminPass, targetUsername, stars, ton }) => {
    if (adminPass !== ADMIN_SECRET) return;
    const target = Object.values(users).find(u => u.username.toLowerCase() === targetUsername.toLowerCase());
    if (target) {
      target.stars += stars;
      target.ton += ton;
      io.emit('user_updated', target);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('MissGram running on ' + PORT));

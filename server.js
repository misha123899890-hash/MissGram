const express = require('express');
const http = require('http');
const path = require('path');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_SECRET = 'misha777';

// Подключение к облачной базе MongoDB
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('✅ База данных MongoDB успешно подключена!'))
  .catch(err => console.error('❌ Ошибка подключения к MongoDB:', err));

// Схема пользователя в базе данных
const userSchema = new mongoose.Schema({
  phone: { type: String, unique: true, required: true },
  username: { type: String, required: true },
  pass: { type: String, required: true },
  stars: { type: Number, default: 0 },
  ton: { type: Number, default: 0 },
  gifts: { type: [String], default: [] }
});

// Схема сообщения в базе данных
const messageSchema = new mongoose.Schema({
  user: String,
  username: String,
  text: String,
  time: String,
  createdAt: { type: Date, default: Date.now }
}, { strict: false });

const User = mongoose.model('User', userSchema);
const Message = mongoose.model('Message', messageSchema);

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

async function getPublicUsers() {
  const allUsers = await User.find({}, 'username gifts');
  return allUsers.map(u => ({ username: u.username, giftsCount: u.gifts.length }));
}

io.on('connection', (socket) => {
  // Вход или регистрация
  socket.on('auth', async ({ phone, username, pass }) => {
    try {
      let user = await User.findOne({ phone });
      
      if (!user) {
        const taken = await User.findOne({ username: new RegExp(`^${username}$`, 'i') });
        if (taken) return socket.emit('auth_err', 'Этот @username уже занят');
        
        user = await User.create({ phone, username, pass, stars: 0, ton: 0, gifts: [] });
        io.emit('users_list', await getPublicUsers());
      } else if (user.pass !== pass) {
        return socket.emit('auth_err', 'Неверный код-пароль');
      }

      const recentMessages = await Message.find().sort({ _id: -1 }).limit(300);
      recentMessages.reverse();

      socket.emit('auth_ok', {
        user: user.toObject(),
        users: await getPublicUsers(),
        messages: recentMessages
      });
    } catch (err) {
      console.error('Ошибка авторизации:', err);
      socket.emit('auth_err', 'Ошибка сервера при входе');
    }
  });

  // Отправка сообщения в общий чат
  socket.on('msg', async (m) => {
    try {
      const savedMsg = await Message.create(m);
      io.emit('new_msg', savedMsg.toObject());
    } catch (err) {
      console.error('Ошибка сохранения сообщения:', err);
    }
  });

  // Покупка подарка
  socket.on('buy_gift', async ({ phone, name, price }) => {
    try {
      const user = await User.findOne({ phone });
      if (user && user.stars >= price) {
        user.stars -= price;
        user.gifts.push(name);
        await user.save();
        
        socket.emit('user_updated', user.toObject());
        io.emit('users_list', await getPublicUsers());
      }
    } catch (err) {
      console.error('Ошибка покупки подарка:', err);
    }
  });

  // Проверка пароля админа
  socket.on('admin_check', (p) => {
    if (p === ADMIN_SECRET) socket.emit('admin_ok');
    else socket.emit('auth_err', 'Неверный пароль админа');
  });

  // Начисление баланса админом
  socket.on('admin_give', async ({ adminPass, targetUsername, stars, ton }) => {
    try {
      if (adminPass !== ADMIN_SECRET) return;
      const target = await User.findOne({ username: new RegExp(`^${targetUsername}$`, 'i') });
      if (target) {
        target.stars += Number(stars) || 0;
        target.ton += Number(ton) || 0;
        await target.save();
        
        io.emit('user_updated', target.toObject());
      }
    } catch (err) {
      console.error('Ошибка начисления баланса:', err);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('MissGram running on ' + PORT));
        

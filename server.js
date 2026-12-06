const express = require('express');
const http = require('http');
const path = require('path');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_PASSWORDS = [
  'misha777',
  'X7#kL9!pQ2',
  'm4$Vz8@Wn1',
  'R5*tY2&hJ9',
  'b3!Nc7^Fk4',
  'P9@wX1$qL6',
  'v2%Hm5*Tz8'
];
mongoose.connect(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 45000,
})
.then(() => console.log('✅ MongoDB подключена!'))
.catch(err => console.error('❌ Ошибка MongoDB:', err));

mongoose.connection.on('disconnected', () => {
  console.log('⚠️ MongoDB отключена. Переподключаюсь...');
  setTimeout(() => mongoose.connect(process.env.MONGODB_URI), 3000);
});

/* ==================== СХЕМЫ ==================== */

const giftItemSchema = new mongoose.Schema({
  id: String, name: String, emoji: String,
  bg: String, bgName: String, number: Number, from: String
}, { _id: false });

const userSchema = new mongoose.Schema({
  phone: { type: String, unique: true, required: true },
  firstName: { type: String, default: 'User' },
  lastName: { type: String, default: '' },
  username: { type: String, unique: true, sparse: true },
  bio: { type: String, default: '' },
  password: { type: String, default: '' },
  stars: { type: Number, default: 500 },
  ton: { type: Number, default: 0 },
  gifts: { type: [giftItemSchema], default: [] },
  frozen: { type: Boolean, default: false }
});

const chatSchema = new mongoose.Schema({
  chatId: { type: String, unique: true, required: true },
  type: { type: String, enum: ['global', 'private', 'group', 'channel'], required: true },
  title: String,
  username: { type: String, sparse: true },
  ownerPhone: String,
  participants: [String],
  lastMessage: { type: String, default: '' },
  lastTime: { type: String, default: '' }
});

const messageSchema = new mongoose.Schema({
  chatId: { type: String, required: true, index: true },
  senderPhone: String, senderName: String, senderUsername: String,
  text: String, time: String, createdAt: { type: Date, default: Date.now }
});

const auditSchema = new mongoose.Schema({
  actorPhone: String,
  action: String,
  targetPhone: String,
  amount: Number,
  meta: Object,
  createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);
const Chat = mongoose.model('Chat', chatSchema);
const Message = mongoose.model('Message', messageSchema);
const Audit = mongoose.model('Audit', auditSchema);

/* ==================== NFT ФОНЫ ==================== */

const NFT_BACKGROUNDS = [
  { name: 'Onyx Black', css: 'linear-gradient(135deg, #1c1c1e 0%, #3a3a3c 100%)' },
  { name: 'Cyber Neon', css: 'linear-gradient(135deg, #00c6ff 0%, #0072ff 100%)' },
  { name: 'Royal Gold', css: 'linear-gradient(135deg, #f7971e 0%, #ffd200 100%)' },
  { name: 'Cosmic Purple', css: 'linear-gradient(135deg, #8e2de2 0%, #4a00e0 100%)' },
  { name: 'Emerald Mint', css: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)' },
  { name: 'Crimson Rose', css: 'linear-gradient(135deg, #ff416c 0%, #ff4b2b 100%)' }
];

/* ==================== ГЛОБАЛЬНЫЙ ЧАТ ==================== */

async function ensureGlobalChat() {
  const exists = await Chat.findOne({ chatId: 'global' });
  if (!exists) {
    await Chat.create({
      chatId: 'global', type: 'global', title: 'MissGram Official',
      username: 'missgram', participants: [],
      lastMessage: 'Добро пожаловать в MissGram!', lastTime: '12:00'
    });
  }
}
ensureGlobalChat();

/* ==================== HTTP ==================== */

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

/* ==================== ХЕЛПЕРЫ ==================== */

const pendingCodes = {};

function normalizePhone(phone) {
  return String(phone || '').replace(/[^\d+]/g, '');
}

async function getUserChats(phone) {
  return await Chat.find({
    $or: [{ type: { $in: ['global', 'group', 'channel'] } }, { participants: phone }]
  }).lean();
}

async function publicUsers() {
  return await User.find({}, 'phone firstName lastName username gifts bio frozen').lean();
}

/* ==================== SOCKET.IO ==================== */

io.on('connection', (socket) => {

  /* -------- АВТОРИЗАЦИЯ -------- */

  socket.on('request_code', ({ phone }) => {
    const cleanPhone = normalizePhone(phone);
    if (cleanPhone.length < 5) return socket.emit('auth_err', 'Введите корректный номер');
    const code = Math.floor(10000 + Math.random() * 90000).toString();
    pendingCodes[cleanPhone] = code;
    socket.emit('code_sent', { phone: cleanPhone, demoCode: code });
  });

  socket.on('verify_code', async ({ phone, code }) => {
    const cleanPhone = normalizePhone(phone);
    const cleanCode = String(code || '').trim();

    if (!pendingCodes[cleanPhone] || pendingCodes[cleanPhone] !== cleanCode) {
      return socket.emit('auth_err', 'Неверный код из SMS');
    }
    delete pendingCodes[cleanPhone];

    const user = await User.findOne({ phone: cleanPhone });
    if (user) {
      if (user.frozen) return socket.emit('account_frozen');
      if (user.password) {
        io.to(cleanPhone).emit('toast_err', '⚠️ Кто-то пытается войти в ваш аккаунт!');
        return socket.emit('need_password', { phone: cleanPhone });
      }
      socket.join(cleanPhone);
      const chats = await getUserChats(cleanPhone);
      const users = await publicUsers();
      socket.emit('auth_ok', { user: user.toObject(), chats, users });
    } else {
      socket.emit('need_register', { phone: cleanPhone });
    }
  });

  socket.on('auto_login', async ({ phone }) => {
  if (!phone) return;
  
  try {
    // Ждем 2 секунды, чтобы MongoDB успела проснуться на Render
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    const user = await User.findOne({ phone });
    
    if (user) {
      if (user.get('frozen')) return socket.emit('account_frozen');
      socket.join(phone);
      const chats = await getUserChats(phone);
      const users = await User.find({}, 'phone firstName lastName username gifts bio frozen').lean();
      socket.emit('auth_ok', { user: user.toObject(), chats, users });
    } else {
      socket.emit('auto_login_failed');
    }
  } catch (err) {
    console.error("Ошибка автовхода:", err);
    socket.emit('auto_login_failed');
  }
});

  socket.on('auth_ok', ({ user, chats, users }) => {
  currentUser = user;
  allChats = chats;
  allUsers = users;
  
  // Сохраняем и телефон, и ID для надежности
  localStorage.setItem('missgram_phone', user.phone);
  localStorage.setItem('missgram_userid', user._id);
  
  document.getElementById('auth-screen').classList.add('hidden');
  updateUI();
});

  socket.on('complete_register', async ({ phone, firstName, lastName, username, password }) => {
    try {
      const cleanUser = (username || '').replace(/^@/, '').trim();
      const cleanPass = (password || '').trim();
      if (!firstName || cleanUser.length < 3) return socket.emit('auth_err', 'Имя и @username от 3 букв');
      if (cleanPass.length < 4) return socket.emit('auth_err', 'Придумайте пароль от 4 символов');
      const taken = await User.findOne({ username: new RegExp(`^${cleanUser}$`, 'i') });
      if (taken) return socket.emit('auth_err', 'Этот @username уже занят');

      const user = await User.create({
        phone, firstName: firstName.trim(), lastName: (lastName || '').trim(),
        username: cleanUser, password: cleanPass, stars: 500, ton: 0, gifts: [], frozen: false
      });
      socket.join(phone);
      const chats = await getUserChats(phone);
      const users = await publicUsers();
      io.emit('users_updated', users);
      socket.emit('auth_ok', { user: user.toObject(), chats, users });
    } catch (e) { socket.emit('auth_err', 'Ошибка регистрации'); }
  });

  /* -------- ЧАТЫ И СООБЩЕНИЯ -------- */

  socket.on('load_messages', async ({ chatId }) => {
    const msgs = await Message.find({ chatId }).sort({ _id: -1 }).limit(200).lean();
    socket.emit('chat_messages', { chatId, messages: msgs.reverse() });
  });

  socket.on('send_message', async ({ chatId, senderPhone, text }) => {
    try {
      const user = await User.findOne({ phone: senderPhone });
      const chat = await Chat.findOne({ chatId });
      if (!user || !chat || !text.trim()) return;
      if (user.frozen) return socket.emit('account_frozen');
      if (chat.type === 'channel' && chat.ownerPhone !== senderPhone) {
        return socket.emit('toast_err', 'В каналы может писать только создатель');
      }
      const time = new Date().toTimeString().slice(0, 5);
      const msg = await Message.create({
        chatId, senderPhone,
        senderName: `${user.firstName} ${user.lastName}`.trim(),
        senderUsername: user.username, text: text.trim(), time
      });
      chat.lastMessage = text.trim(); chat.lastTime = time;
      await chat.save();
      io.emit('new_message', msg.toObject());
      io.emit('chat_preview_updated', { chatId, lastMessage: chat.lastMessage, lastTime: time });
    } catch (e) { console.error(e); }
  });

  socket.on('open_private_chat', async ({ myPhone, targetUsername }) => {
    const me = await User.findOne({ phone: myPhone });
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (!me || !target) return socket.emit('toast_err', 'Пользователь не найден');
    if (me.phone === target.phone) return socket.emit('toast_err', 'Нельзя создать чат с собой');
    const pair = [me.phone, target.phone].sort();
    const chatId = `pm_${pair[0]}_${pair[1]}`;
    let chat = await Chat.findOne({ chatId });
    if (!chat) {
      chat = await Chat.create({
        chatId, type: 'private', title: `${target.firstName} ${target.lastName}`.trim(),
        participants: pair, lastMessage: 'Чат создан', lastTime: new Date().toTimeString().slice(0, 5)
      });
    }
    io.to(me.phone).emit('chat_created', chat.toObject());
    io.to(target.phone).emit('chat_created', chat.toObject());
    socket.emit('force_open_chat', chat.toObject());
  });

  socket.on('create_community', async ({ ownerPhone, type, title, username }) => {
    if (!title || title.trim().length < 2) return socket.emit('toast_err', 'Введите название');
    const cleanUname = (username || '').replace(/^@/, '').trim();
    if (cleanUname) {
      const taken = await Chat.findOne({ username: new RegExp(`^${cleanUname}$`, 'i') });
      if (taken) return socket.emit('toast_err', 'Этот @username канала уже занят');
    }
    const chat = await Chat.create({
      chatId: `${type}_${Date.now()}`, type, title: title.trim(),
      username: cleanUname || undefined, ownerPhone,
      participants: [ownerPhone], lastMessage: type === 'channel' ? 'Канал создан' : 'Группа создана',
      lastTime: new Date().toTimeString().slice(0, 5)
    });
    io.emit('chat_created', chat.toObject());
    socket.emit('force_open_chat', chat.toObject());
  });

  /* -------- МАГАЗИН / ПОДАРКИ -------- */

  socket.on('buy_gift', async ({ buyerPhone, targetUsername, name, emoji, price }) => {
    const buyer = await User.findOne({ phone: buyerPhone });
    if (!buyer || buyer.stars < price) return socket.emit('toast_err', 'Недостаточно Stars');
    let receiver = buyer;
    if (targetUsername && targetUsername.trim()) {
      const found = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
      if (!found) return socket.emit('toast_err', 'Получатель не найден');
      receiver = found;
    }
    const randomBg = NFT_BACKGROUNDS[Math.floor(Math.random() * NFT_BACKGROUNDS.length)];
    const nftItem = {
      id: Date.now().toString(), name, emoji, bg: randomBg.css, bgName: randomBg.name,
      number: Math.floor(1 + Math.random() * 9999),
      from: receiver.phone === buyer.phone ? 'Куплено в магазине' : `Подарок от @${buyer.username}`
    };
    buyer.stars -= price;
    if (receiver.phone === buyer.phone) {
      buyer.gifts.unshift(nftItem);
      await buyer.save();
    } else {
      await buyer.save();
      receiver.gifts.unshift(nftItem);
      await receiver.save();
      io.to(receiver.phone).emit('user_updated', receiver.toObject());
      io.to(receiver.phone).emit('toast_ok', `🎁 Вам подарили ${emoji} ${name} #${nftItem.number}!`);
    }
    socket.emit('user_updated', buyer.toObject());
    socket.emit('gift_minted', nftItem);
    io.emit('users_updated', await publicUsers());
  });

  /* -------- ПРОФИЛЬ -------- */

  socket.on('update_profile', async ({ phone, firstName, lastName, username, bio }) => {
    const user = await User.findOne({ phone });
    if (!user) return;
    const cleanUser = (username || '').replace(/^@/, '').trim();
    if (cleanUser && cleanUser.toLowerCase() !== user.username.toLowerCase()) {
      const taken = await User.findOne({ username: new RegExp(`^${cleanUser}$`, 'i') });
      if (taken) return socket.emit('toast_err', 'Этот @username уже занят');
      user.username = cleanUser;
    }
    if (firstName) user.firstName = firstName.trim();
    user.lastName = (lastName || '').trim();
    user.bio = (bio || '').trim();
    await user.save();
    socket.emit('user_updated', user.toObject());
    socket.emit('toast_ok', 'Профиль обновлён');
    io.emit('users_updated', await publicUsers());
  });

  /* ==================== ПЕРЕВОДЫ (НОВОЕ) ==================== */

  // Перевод звёзд или TON
  socket.on('transfer_stars', async ({ fromPhone, toUsername, amount, asset }) => {
    try {
      const amt = Number(amount);
      if (!amt || amt <= 0) return socket.emit('toast_err', 'Сумма должна быть больше 0');
      if (asset !== 'stars' && asset !== 'ton') return socket.emit('toast_err', 'Неизвестная валюта');

      const sender = await User.findOne({ phone: fromPhone });
      if (!sender) return socket.emit('toast_err', 'Отправитель не найден');
      if (sender.frozen) return socket.emit('account_frozen');

      const cleanTarget = String(toUsername || '').replace(/^@/, '').trim();
      if (!cleanTarget) return socket.emit('toast_err', 'Введите @username получателя');
      if (cleanTarget.toLowerCase() === sender.username.toLowerCase())
        return socket.emit('toast_err', 'Нельзя перевести самому себе');

      const receiver = await User.findOne({ username: new RegExp(`^${cleanTarget}$`, 'i') });
      if (!receiver) return socket.emit('toast_err', 'Получатель не найден');
      if (receiver.frozen) return socket.emit('toast_err', 'Аккаунт получателя заморожен');

      if (sender[asset] < amt)
        return socket.emit('toast_err', `Недостаточно ${asset === 'stars' ? 'Stars' : 'TON'}`);

      sender[asset] -= amt;
      receiver[asset] += amt;

      await sender.save();
      await receiver.save();

      socket.emit('user_updated', sender.toObject());
      io.to(receiver.phone).emit('user_updated', receiver.toObject());
      io.to(receiver.phone).emit('toast_ok',
        `💰 Вам перевели ${amt} ${asset === 'stars' ? '⭐ Stars' : 'TON'} от @${sender.username}`);
      socket.emit('toast_ok', `Отправлено ${amt} → @${receiver.username}`);

      io.emit('users_updated', await publicUsers());
    } catch (e) {
      console.error(e);
      socket.emit('toast_err', 'Ошибка перевода');
    }
  });

  // Передача NFT другому юзеру
  socket.on('transfer_nft', async ({ fromPhone, toUsername, giftId }) => {
    try {
      const sender = await User.findOne({ phone: fromPhone });
      if (!sender) return socket.emit('toast_err', 'Отправитель не найден');
      if (sender.frozen) return socket.emit('account_frozen');

      const cleanTarget = String(toUsername || '').replace(/^@/, '').trim();
      if (!cleanTarget) return socket.emit('toast_err', 'Введите @username получателя');

      const receiver = await User.findOne({ username: new RegExp(`^${cleanTarget}$`, 'i') });
      if (!receiver) return socket.emit('toast_err', 'Получатель не найден');
      if (receiver.phone === sender.phone) return socket.emit('toast_err', 'Нельзя подарить себе');
      if (receiver.frozen) return socket.emit('toast_err', 'Аккаунт получателя заморожен');

      const idx = sender.gifts.findIndex(g => g.id === giftId);
      if (idx === -1) return socket.emit('toast_err', 'NFT не найден в вашей коллекции');

      const gift = sender.gifts[idx];
      sender.gifts.splice(idx, 1);
      receiver.gifts.unshift({ ...gift.toObject(), from: `Подарок от @${sender.username}` });

      await sender.save();
      await receiver.save();

      socket.emit('user_updated', sender.toObject());
      io.to(receiver.phone).emit('user_updated', receiver.toObject());
      io.to(receiver.phone).emit('toast_ok',
        `🎁 Вам подарили ${gift.emoji} ${gift.name} #${gift.number}!`);
      socket.emit('toast_ok', `NFT ${gift.name} отправлен @${receiver.username}`);

      io.emit('users_updated', await publicUsers());
    } catch (e) {
      console.error(e);
      socket.emit('toast_err', 'Ошибка подарка');
    }
  });

  /* ==================== АДМИНКА ==================== */

  socket.on('admin_check', (p) => {
    if (p === ADMIN_SECRET) socket.emit('admin_ok');
    else socket.emit('toast_err', 'Неверный пароль администратора');
  });

  socket.on('admin_give', async ({ adminPass, adminPhone, targetUsername, stars, ton }) => {
    if (adminPass !== ADMIN_SECRET) return;
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (!target) return socket.emit('toast_err', 'Пользователь не найден');

    const addStars = Number(stars) || 0;
    const addTon = Number(ton) || 0;
    target.stars += addStars;
    target.ton += addTon;
    await target.save();

    await Audit.create({
      actorPhone: adminPhone || 'admin',
      action: 'grant',
      targetPhone: target.phone,
      amount: addStars,
      meta: { stars: addStars, ton: addTon }
    });

    io.to(target.phone).emit('user_updated', target.toObject());
    socket.emit('toast_ok', `Начислено @${target.username}`);
  });

  socket.on('admin_freeze', async ({ adminPass, adminPhone, targetUsername, freeze }) => {
    if (adminPass !== ADMIN_SECRET) return;
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (!target) return socket.emit('toast_err', 'Пользователь не найден');
    target.frozen = !!freeze;
    await target.save();

    await Audit.create({
      actorPhone: adminPhone || 'admin',
      action: freeze ? 'freeze' : 'unfreeze',
      targetPhone: target.phone,
      meta: {}
    });

    if (freeze) io.to(target.phone).emit('account_frozen');
    socket.emit('toast_ok', freeze ? `❄️ Аккаунт @${target.username} заморожен` : `✅ Аккаунт @${target.username} разморожен`);
  });

  /* -------- ДИАГНОСТИКА -------- */

  socket.on('admin_diagnostics', async ({ adminPass }) => {
    if (adminPass !== ADMIN_SECRET) return socket.emit('toast_err', 'Неверный пароль администратора');

    // кто сколько выдал
    const grants = await Audit.aggregate([
      { $match: { action: 'grant' } },
      { $group: { _id: '$actorPhone', totalStars: { $sum: '$amount' }, ops: { $sum: 1 } } },
      { $sort: { totalStars: -1 } }
    ]);

    // кто кого заморозил
    const freezes = await Audit.find({ action: { $in: ['freeze', 'unfreeze'] } })
      .sort({ createdAt: -1 }).limit(200).lean();

    socket.emit('admin_diagnostics_data', { grants, freezes });
  });

});

/* ==================== СТАРТ ==================== */

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('MissGram 3.0 running on ' + PORT));

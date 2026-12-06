const express = require('express');
const http = require('http');
const path = require('path');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_SECRET = process.env.ADMIN_SECRET || 'misha777';
let isMaintenanceMode = false; 

mongoose.connect(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 45000,
})
.then(() => console.log('✅ MongoDB подключена!'))
.catch(err => console.error('❌ Ошибка MongoDB:', err));

mongoose.connection.on('disconnected', () => {
  setTimeout(() => mongoose.connect(process.env.MONGODB_URI), 3000);
});

const giftItemSchema = new mongoose.Schema({
  id: String, name: String, emoji: String, bg: String, bgName: String, number: Number, from: String
}, { _id: false });

const userSchema = new mongoose.Schema({
  phone: { type: String, unique: true, required: true },
  deviceId: { type: String, default: '' }, // Для бана по устройству
  firstName: { type: String, default: 'User' },
  lastName: { type: String, default: '' },
  username: { type: String, unique: true, sparse: true },
  bio: { type: String, default: '' },
  password: { type: String, default: '' },
  stars: { type: Number, default: 500 },
  ton: { type: Number, default: 0 },
  gifts: { type: [giftItemSchema], default: [] },
  frozen: { type: Boolean, default: false },
  banned: { type: Boolean, default: false }, // Навсегда
  banReason: { type: String, default: '' },
  avatar: { type: String, default: '' }, 
  role: { type: String, default: 'user' }, // user, admin, dev
  verified: { type: Boolean, default: false },
  premium: { type: Boolean, default: false },
  lastSeen: { type: Date, default: Date.now }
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
  actorPhone: String, action: String, targetPhone: String,
  amount: Number, meta: Object, createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);
const Chat = mongoose.model('Chat', chatSchema);
const Message = mongoose.model('Message', messageSchema);
const Audit = mongoose.model('Audit', auditSchema);

const NFT_BACKGROUNDS = [
  { name: 'Onyx Black', css: 'linear-gradient(135deg, #1c1c1e 0%, #3a3a3c 100%)' },
  { name: 'Cyber Neon', css: 'linear-gradient(135deg, #00c6ff 0%, #0072ff 100%)' },
  { name: 'Royal Gold', css: 'linear-gradient(135deg, #f7971e 0%, #ffd200 100%)' },
  { name: 'Cosmic Purple', css: 'linear-gradient(135deg, #8e2de2 0%, #4a00e0 100%)' },
  { name: 'Emerald Mint', css: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)' },
  { name: 'Crimson Rose', css: 'linear-gradient(135deg, #ff416c 0%, #ff4b2b 100%)' }
];

async function ensureGlobalChat() {
  const exists = await Chat.findOne({ chatId: 'global' });
  if (!exists) {
    await Chat.create({
      chatId: 'global', type: 'global', title: 'MissGram Official',
      username: 'missgram', participants: [],
      lastMessage: 'Добро пожаловать!', lastTime: '12:00'
    });
  }
}
ensureGlobalChat();

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const pendingCodes = {};
function normalizePhone(phone) { return String(phone || '').replace(/[^\d+]/g, ''); }
async function getUserChats(phone) { return await Chat.find({ $or: [{ type: { $in: ['global', 'group', 'channel'] } }, { participants: phone }] }).lean(); }
async function publicUsers() { return await User.find({}, 'phone firstName lastName username gifts bio frozen banned role avatar verified premium lastSeen').lean(); }
io.on('connection', (socket) => {

  socket.on('request_code', ({ phone }) => {
    const cleanPhone = normalizePhone(phone);
    if (cleanPhone.length < 5) return socket.emit('auth_err', 'Введите корректный номер');
    const code = Math.floor(10000 + Math.random() * 90000).toString();
    pendingCodes[cleanPhone] = code;
    socket.emit('code_sent', { phone: cleanPhone, demoCode: code });
  });

  socket.on('verify_code', async ({ phone, code, deviceId }) => {
    const cleanPhone = normalizePhone(phone);
    const cleanCode = String(code || '').trim();
    if (!pendingCodes[cleanPhone] || pendingCodes[cleanPhone] !== cleanCode) return socket.emit('auth_err', 'Неверный код');

    delete pendingCodes[cleanPhone];
    const user = await User.findOne({ phone: cleanPhone });
    if (user) {
      if (user.banned) return socket.emit('auth_err', `Аккаунт заблокирован навсегда. Причина: ${user.banReason}`);
      if (user.frozen) return socket.emit('account_frozen');
      if (isMaintenanceMode && user.role !== 'dev' && user.role !== 'admin') return socket.emit('auth_err', 'MissGram временно приостановлен');
      
      if (deviceId) { user.deviceId = deviceId; }
      user.lastSeen = Date.now();
      await user.save();

      if (user.password) {
        io.to(cleanPhone).emit('toast_err', '⚠️ Кто-то пытается войти!');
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

  socket.on('verify_password', async ({ phone, password }) => {
    const cleanPhone = normalizePhone(phone);
    const user = await User.findOne({ phone: cleanPhone });
    if (!user) return socket.emit('auth_err', 'Пользователь не найден');
    if (user.banned) return socket.emit('auth_err', `Аккаунт заблокирован навсегда. Причина: ${user.banReason}`);
    if (user.password !== (password || '').trim()) return socket.emit('auth_err', 'Неверный пароль');
    if (user.frozen) return socket.emit('account_frozen');
    if (isMaintenanceMode && user.role !== 'dev' && user.role !== 'admin') return socket.emit('auth_err', 'Технические работы');
    
    user.lastSeen = Date.now();
    await user.save();

    socket.join(cleanPhone);
    const chats = await getUserChats(cleanPhone);
    const users = await publicUsers();
    socket.emit('auth_ok', { user: user.toObject(), chats, users });
  });

  socket.on('auto_login', async ({ phone }) => {
    if (!phone) return;
    try {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const user = await User.findOne({ phone });
      if (user) {
        if (user.banned) return socket.emit('auth_err', `Аккаунт заблокирован навсегда. Причина: ${user.banReason}`);
        if (user.frozen) return socket.emit('account_frozen');
        if (isMaintenanceMode && user.role !== 'dev' && user.role !== 'admin') return socket.emit('auth_err', 'Технические работы');
        
        user.lastSeen = Date.now();
        await user.save();

        socket.join(phone);
        const chats = await getUserChats(phone);
        const users = await publicUsers();
        socket.emit('auth_ok', { user: user.toObject(), chats, users });
      } else {
        socket.emit('auto_login_failed');
      }
    } catch (err) { socket.emit('auto_login_failed'); }
  });

  socket.on('complete_register', async ({ phone, firstName, lastName, username, password, deviceId }) => {
    try {
      const cleanUser = (username || '').replace(/^@/, '').trim();
      const cleanPass = (password || '').trim();
      if (!firstName || cleanUser.length < 3) return socket.emit('auth_err', 'Имя и @username от 3 букв');
      if (cleanPass.length < 4) return socket.emit('auth_err', 'Пароль от 4 символов');
      
      // Проверка на бан по устройству
      if (deviceId) {
        const bannedDevice = await User.findOne({ deviceId, banned: true });
        if (bannedDevice) return socket.emit('auth_err', 'Ваше устройство заблокировано навсегда.');
      }

      const taken = await User.findOne({ username: new RegExp(`^${cleanUser}$`, 'i') });
      if (taken) return socket.emit('auth_err', 'Этот @username уже занят');

      const user = await User.create({ phone, firstName: firstName.trim(), lastName: (lastName || '').trim(), username: cleanUser, password: cleanPass, deviceId: deviceId || '' });
      socket.join(phone);
      const chats = await getUserChats(phone);
      const users = await publicUsers();
      io.emit('users_updated', users);
      socket.emit('auth_ok', { user: user.toObject(), chats, users });
    } catch (e) { socket.emit('auth_err', 'Ошибка регистрации'); }
  });

  socket.on('load_messages', async ({ chatId }) => {
    const msgs = await Message.find({ chatId }).sort({ _id: -1 }).limit(200).lean();
    socket.emit('chat_messages', { chatId, messages: msgs.reverse() });
  });

  socket.on('send_message', async ({ chatId, senderPhone, text }) => {
    try {
      const user = await User.findOne({ phone: senderPhone });
      const chat = await Chat.findOne({ chatId });
      if (!user || !chat || !text.trim() || user.frozen || user.banned) return;
      if (chat.type === 'channel' && chat.ownerPhone !== senderPhone) return;
      
      user.lastSeen = Date.now();
      await user.save();

      const time = new Date().toTimeString().slice(0, 5);
      const msg = await Message.create({ chatId, senderPhone, senderName: `${user.firstName} ${user.lastName}`.trim(), senderUsername: user.username, text: text.trim(), time });
      chat.lastMessage = text.trim(); chat.lastTime = time;
      await chat.save();
      io.emit('new_message', msg.toObject());
      io.emit('chat_preview_updated', { chatId, lastMessage: chat.lastMessage, lastTime: time });
    } catch (e) {}
  });

  socket.on('open_private_chat', async ({ myPhone, targetUsername }) => {
    const me = await User.findOne({ phone: myPhone });
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (!me || !target || me.phone === target.phone) return;
    const pair = [me.phone, target.phone].sort();
    const chatId = `pm_${pair[0]}_${pair[1]}`;
    let chat = await Chat.findOne({ chatId });
    if (!chat) chat = await Chat.create({ chatId, type: 'private', title: `${target.firstName}`.trim(), participants: pair, lastMessage: 'Чат создан', lastTime: new Date().toTimeString().slice(0, 5) });
    io.to(me.phone).emit('chat_created', chat.toObject());
    io.to(target.phone).emit('chat_created', chat.toObject());
    socket.emit('force_open_chat', chat.toObject());
  });

  socket.on('create_community', async ({ ownerPhone, type, title, username }) => {
    const chat = await Chat.create({ chatId: `${type}_${Date.now()}`, type, title, participants: [ownerPhone], ownerPhone, lastMessage: 'Создано', lastTime: new Date().toTimeString().slice(0, 5) });
    io.emit('chat_created', chat.toObject());
    socket.emit('force_open_chat', chat.toObject());
  });
    socket.on('buy_gift', async ({ buyerPhone, targetUsername, name, emoji, price }) => {
    const buyer = await User.findOne({ phone: buyerPhone });
    if (!buyer || buyer.stars < price) return socket.emit('toast_err', 'Недостаточно Stars');
    let receiver = buyer;
    if (targetUsername) {
      const found = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
      if (found) receiver = found;
    }
    const randomBg = NFT_BACKGROUNDS[Math.floor(Math.random() * NFT_BACKGROUNDS.length)];
    const nftItem = { id: Date.now().toString(), name, emoji, bg: randomBg.css, bgName: randomBg.name, number: Math.floor(1 + Math.random() * 9999), from: receiver.phone === buyer.phone ? 'Куплено' : `От @${buyer.username}` };
    buyer.stars -= price;
    if (receiver.phone === buyer.phone) { buyer.gifts.unshift(nftItem); await buyer.save(); }
    else { await buyer.save(); receiver.gifts.unshift(nftItem); await receiver.save(); io.to(receiver.phone).emit('toast_ok', `🎁 Вам подарили ${name}!`); }
    socket.emit('user_updated', buyer.toObject());
    io.emit('users_updated', await publicUsers());
  });

  socket.on('update_profile', async ({ phone, firstName, lastName, username, bio, avatar }) => {
    const user = await User.findOne({ phone });
    if (!user) return;
    if (firstName) user.firstName = firstName;
    if (lastName) user.lastName = lastName;
    if (bio) user.bio = bio;
    if (avatar !== undefined) user.avatar = avatar;
    if (username) user.username = username;
    await user.save();
    socket.emit('user_updated', user.toObject());
    io.emit('users_updated', await publicUsers());
  });

  socket.on('transfer_stars', async ({ fromPhone, toUsername, amount, asset }) => {
    const amt = Number(amount);
    if (!amt || amt <= 0) return;
    const sender = await User.findOne({ phone: fromPhone });
    const receiver = await User.findOne({ username: new RegExp(`^${toUsername.replace(/^@/, '')}$`, 'i') });
    if (!sender || !receiver || sender[asset] < amt) return socket.emit('toast_err', 'Ошибка');
    sender[asset] -= amt; receiver[asset] += amt;
    await sender.save(); await receiver.save();
    socket.emit('user_updated', sender.toObject());
    io.to(receiver.phone).emit('user_updated', receiver.toObject());
    io.emit('users_updated', await publicUsers());
  });

  socket.on('transfer_nft', async ({ fromPhone, toUsername, giftId }) => {
    const sender = await User.findOne({ phone: fromPhone });
    const receiver = await User.findOne({ username: new RegExp(`^${toUsername.replace(/^@/, '')}$`, 'i') });
    if (!sender || !receiver) return;
    const idx = sender.gifts.findIndex(g => g.id === giftId);
    if (idx === -1) return;
    const gift = sender.gifts[idx];
    sender.gifts.splice(idx, 1);
    receiver.gifts.unshift(gift);
    await sender.save(); await receiver.save();
    io.to(receiver.phone).emit('user_updated', receiver.toObject());
    socket.emit('user_updated', sender.toObject());
    io.emit('users_updated', await publicUsers());
  });

  // --- ПАНЕЛЬ РАЗРАБОТЧИКА ---
  socket.on('admin_check', (p) => { if (p === ADMIN_SECRET) socket.emit('admin_ok'); else socket.emit('toast_err', 'Неверный пароль'); });
  
  socket.on('admin_give', async ({ adminPass, adminPhone, targetUsername, stars, ton }) => {
    if (adminPass !== ADMIN_SECRET) return;
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (target) { target.stars += (Number(stars)||0); target.ton += (Number(ton)||0); await target.save(); io.to(target.phone).emit('user_updated', target.toObject()); await Audit.create({ actorPhone: adminPhone||'admin', action: 'grant', targetPhone: target.phone, amount: Number(stars)||0 }); }
  });
  
  socket.on('admin_freeze', async ({ adminPass, adminPhone, targetUsername, freeze }) => {
    if (adminPass !== ADMIN_SECRET) return;
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (target) { target.frozen = !!freeze; await target.save(); await Audit.create({ actorPhone: adminPhone||'admin', action: freeze?'freeze':'unfreeze', targetPhone: target.phone }); }
  });

  socket.on('admin_ban', async ({ adminPass, adminPhone, targetUsername, reason }) => {
    if (adminPass !== ADMIN_SECRET) return;
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (target) { target.banned = true; target.banReason = reason; await target.save(); io.to(target.phone).emit('banned'); await Audit.create({ actorPhone: adminPhone||'admin', action: 'ban', targetPhone: target.phone, meta: { reason } }); }
  });

  socket.on('admin_set_role', async ({ adminPass, targetUsername, role, verified, premium }) => {
    if (adminPass !== ADMIN_SECRET) return socket.emit('toast_err', 'Неверный пароль');
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (!target) return socket.emit('toast_err', 'Пользователь не найден');
    if (role) target.role = role;
    if (verified !== undefined) target.verified = verified;
    if (premium !== undefined) target.premium = premium;
    await target.save();
    io.to(target.phone).emit('user_updated', target.toObject());
    io.emit('users_updated', await publicUsers());
    socket.emit('toast_ok', `Данные @${target.username} обновлены`);
  });

  socket.on('admin_diagnostics', async ({ adminPass }) => {
    if (adminPass !== ADMIN_SECRET) return;
    const grants = await Audit.aggregate([{ $match: { action: 'grant' } }, { $group: { _id: '$actorPhone', totalStars: { $sum: '$amount' }, ops: { $sum: 1 } } }]);
    const freezes = await Audit.find({ action: { $in: ['freeze', 'unfreeze', 'ban'] } }).sort({ createdAt: -1 }).limit(50).lean();
    socket.emit('admin_diagnostics_data', { grants, freezes });
  });

  socket.on('admin_toggle_maintenance', async ({ adminPass }) => {
    if (adminPass !== ADMIN_SECRET) return socket.emit('toast_err', 'Неверный пароль');
    isMaintenanceMode = !isMaintenanceMode;
    io.emit('maintenance_status', isMaintenanceMode);
    socket.emit('toast_ok', isMaintenanceMode ? 'Режим обновления ВКЛ' : 'Режим обновления ВЫКЛ');
  });

  // --- ИГРЫ ---
  // Колесо Фортуны (от 500 до 100 000)
  socket.on('spin_wheel', async ({ playerPhone }) => {
    try {
      const cost = 500;
      const user = await User.findOne({ phone: playerPhone });
      if (!user || user.stars < cost) return socket.emit('toast_err', 'Недостаточно Stars (нужно 500)');

      user.stars -= cost;

      const wheelSectors = [
        0, 0, 0, 0, 0, 0, 0, 0, 
        500, 500, 500, 1000, 1000, 2000, 5000, 10000, 100000
      ];
      
      const randomIndex = Math.floor(Math.random() * wheelSectors.length);
      const winAmount = wheelSectors[randomIndex];

      if (winAmount > 0) {
        user.stars += winAmount;
        io.to(user.phone).emit('toast_ok', `🎉 Вы выиграли ${winAmount} Stars!`);
      } else {
        io.to(user.phone).emit('toast_err', `😔 Вы ничего не выиграли...`);
      }

      await user.save();
      io.to(user.phone).emit('user_updated', user.toObject());
      socket.emit('wheel_result', { index: randomIndex, winAmount });

    } catch (e) { console.error(e); }
  });

  // Ставки на спорт
  socket.on('place_bet', async ({ playerPhone, amount, match, coef }) => {
    try {
      const user = await User.findOne({ phone: playerPhone });
      if (!user || user.stars < amount) return socket.emit('toast_err', 'Недостаточно звезд');
      user.stars -= amount;
      const isWin = Math.random() < 0.55; 
      let winAmount = 0;
      if (isWin) {
        winAmount = Math.floor(amount * coef);
        user.stars += winAmount;
        io.to(user.phone).emit('toast_ok', `🎉 Вы выиграли! +${winAmount} Stars`);
      } else {
        io.to(user.phone).emit('toast_err', `😔 Вы проиграли ставку...`);
      }
      await user.save();
      io.to(user.phone).emit('user_updated', user.toObject());
      await Audit.create({ actorPhone: user.phone, action: `bet_${isWin ? 'win' : 'lose'}`, targetPhone: user.phone, amount: isWin ? winAmount : amount, meta: { match, coef } });
    } catch (e) { console.error(e); }
  });

  socket.on('disconnect', async () => {
    // Можно добавить логику обновления lastSeen при выходе
  });

});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('MissGram running on ' + PORT));
  

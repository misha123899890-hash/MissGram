const express = require('express');
const http = require('http');
const path = require('path');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Новая система админов
const ADMINS = ['misha777']; 
let isMaintenanceMode = false; 

mongoose.connect(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 45000,
})
.then(() => console.log('✅ MongoDB (New Era) подключена!'))
.catch(err => console.error('❌ Ошибка MongoDB:', err));

// --- НОВЫЕ СХЕМЫ ---

const giftItemSchema = new mongoose.Schema({
  id: String, name: String, emoji: String, bg: String, bgName: String, number: Number, from: String,
  isOnSale: { type: Boolean, default: false }, price: { type: Number, default: 0 }, currency: { type: String, default: 'stars' }
}, { _id: false });

const userSchema = new mongoose.Schema({
  phone: { type: String, unique: true, required: true },
  deviceId: { type: String, default: '' },
  firstName: { type: String, default: 'User' }, lastName: { type: String, default: '' },
  username: { type: String, unique: true, sparse: true }, bio: { type: String, default: '' },
  password: { type: String, default: '' },
  stars: { type: Number, default: 500 }, ton: { type: Number, default: 0 },
  gifts: { type: [giftItemSchema], default: [] },
  frozen: { type: Boolean, default: false }, banned: { type: Boolean, default: false }, banReason: { type: String, default: '' },
  avatar: { type: String, default: '' }, role: { type: String, default: 'user' },
  verified: { type: Boolean, default: false }, premium: { type: Boolean, default: false },
  xp: { type: Number, default: 0 }, level: { type: Number, default: 1 },
  lastSeen: { type: Date, default: Date.now },
  hidePhone: { type: Boolean, default: false }
});

const chatSchema = new mongoose.Schema({
  chatId: { type: String, unique: true, required: true }, 
  type: { type: String, enum: ['global', 'private', 'group', 'channel'], required: true },
  title: String, avatar: String, username: { type: String, sparse: true }, ownerPhone: String, participants: [String],
  lastMessage: { type: String, default: '' }, lastTime: { type: String, default: '' }
});

const messageSchema = new mongoose.Schema({
  chatId: { type: String, required: true, index: true },
  senderPhone: String, senderName: String, senderUsername: String,
  text: String, time: String, createdAt: { type: Date, default: Date.now },
  reactions: { type: Object, default: {} },
  isRead: { type: Boolean, default: false }
});

const auditSchema = new mongoose.Schema({ actorPhone: String, action: String, targetPhone: String, amount: Number, meta: Object, createdAt: { type: Date, default: Date.now } });

const User = mongoose.model('User', userSchema);
const Chat = mongoose.model('Chat', chatSchema);
const Message = mongoose.model('Message', messageSchema);
const Audit = mongoose.model('Audit', auditSchema);

const NFT_BACKGROUNDS = [
  { name: 'Onyx', css: 'linear-gradient(135deg, #1c1c1e 0%, #3a3a3c 100%)' },
  { name: 'Neon', css: 'linear-gradient(135deg, #00c6ff 0%, #0072ff 100%)' },
  { name: 'Gold', css: 'linear-gradient(135deg, #f7971e 0%, #ffd200 100%)' },
  { name: 'Cosmic', css: 'linear-gradient(135deg, #8e2de2 0%, #4a00e0 100%)' },
  { name: 'Mint', css: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)' },
  { name: 'Rose', css: 'linear-gradient(135deg, #ff416c 0%, #ff4b2b 100%)' }
];

async function init() {
  if (!await Chat.findOne({ chatId: 'global' })) {
    await Chat.create({ chatId: 'global', type: 'global', title: 'MissGram Global', avatar: 'https://i.postimg.cc/NjTTpsvg/9b652fe11b2ccf7521b93408c0f85457.jpg', participants: [], lastMessage: 'Добро пожаловать в новую эру!', lastTime: '12:00' });
  }
}
init();

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const pendingCodes = {};
function normalizePhone(phone) { return String(phone || '').replace(/[^\d+]/g, ''); }
async function getUserChats(phone) { return await Chat.find({ $or: [{ type: { $in: ['global', 'group', 'channel'] } }, { participants: phone }] }).sort({ updatedAt: -1 }).lean(); }
async function publicUsers() { return await User.find({}, 'phone firstName lastName username gifts bio frozen banned role avatar verified premium lastSeen level').lean(); }
io.on('connection', (socket) => {

  // --- АВТОРИЗАЦИЯ ---
  socket.on('request_code', ({ phone }) => {
    const cleanPhone = normalizePhone(phone);
    if (cleanPhone.length < 5) return socket.emit('auth_err', 'Введите корректный номер');
    const code = Math.floor(10000 + Math.random() * 90000).toString();
    pendingCodes[cleanPhone] = code;
    socket.emit('code_sent', { phone: cleanPhone, demoCode: code });
  });

  socket.on('verify_code', async ({ phone, code, deviceId }) => {
    const cleanPhone = normalizePhone(phone);
    if (!pendingCodes[cleanPhone] || pendingCodes[cleanPhone] !== String(code).trim()) return socket.emit('auth_err', 'Неверный код');
    delete pendingCodes[cleanPhone];
    
    const user = await User.findOne({ phone: cleanPhone });
    if (user) {
      if (user.banned) return socket.emit('auth_err', `Забанен навсегда. Причина: ${user.banReason}`);
      if (user.frozen) return socket.emit('account_frozen');
      if (isMaintenanceMode && !ADMINS.includes(user.username)) return socket.emit('auth_err', 'Технические работы');

      user.deviceId = deviceId || user.deviceId;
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
    if (user.banned) return socket.emit('auth_err', `Забанен навсегда. Причина: ${user.banReason}`);
    if (user.password !== (password || '').trim()) return socket.emit('auth_err', 'Неверный пароль');
    if (user.frozen) return socket.emit('account_frozen');
    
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
      await new Promise(r => setTimeout(r, 1500)); // Ждем базу
      const user = await User.findOne({ phone });
      if (user) {
        if (user.banned) return socket.emit('auth_err', `Забанен навсегда`);
        if (user.frozen) return socket.emit('account_frozen');
        user.lastSeen = Date.now();
        await user.save();
        socket.join(phone);
        const chats = await getUserChats(phone);
        const users = await publicUsers();
        socket.emit('auth_ok', { user: user.toObject(), chats, users });
      } else socket.emit('auto_login_failed');
    } catch (err) { socket.emit('auto_login_failed'); }
  });

  socket.on('complete_register', async ({ phone, firstName, lastName, username, password, deviceId }) => {
    try {
      if (deviceId && await User.findOne({ deviceId, banned: true })) return socket.emit('auth_err', 'Устройство заблокировано.');
      if (await User.findOne({ username: new RegExp(`^${username}$`, 'i') })) return socket.emit('auth_err', 'Username занят');
      
      const user = await User.create({ phone, firstName, lastName, username, password, deviceId });
      socket.join(phone);
      const chats = await getUserChats(phone);
      const users = await publicUsers();
      io.emit('users_updated', users);
      socket.emit('auth_ok', { user: user.toObject(), chats, users });
    } catch (e) { socket.emit('auth_err', 'Ошибка'); }
  });

  // --- ЧАТЫ ---
  socket.on('load_messages', async ({ chatId }) => {
    const msgs = await Message.find({ chatId }).sort({ _id: -1 }).limit(100).lean();
    socket.emit('chat_messages', { chatId, messages: msgs.reverse() });
  });

  socket.on('send_message', async ({ chatId, senderPhone, text }) => {
    const user = await User.findOne({ phone: senderPhone });
    const chat = await Chat.findOne({ chatId });
    if (!user || !chat || !text.trim() || user.frozen) return;
    
    // Начисление XP
    user.xp += 15;
    if (user.xp >= user.level * 100) { 
      user.level += 1; user.xp = 0; 
      io.to(user.phone).emit('toast_ok', `🎉 Новый уровень: ${user.level}!`); 
    }
    user.lastSeen = Date.now();
    await user.save();

    const time = new Date().toTimeString().slice(0, 5);
    const msg = await Message.create({ chatId, senderPhone, senderName: `${user.firstName} ${user.lastName}`.trim(), senderUsername: user.username, text: text.trim(), time });
    chat.lastMessage = text.trim(); chat.lastTime = time;
    await chat.save();
    io.emit('new_message', msg.toObject());
  });

  socket.on('add_reaction', async ({ msgId, reaction }) => {
    const msg = await Message.findById(msgId);
    if (!msg) return;
    if (!msg.reactions) msg.reactions = {};
    if (!msg.reactions[reaction]) msg.reactions[reaction] = 0;
    msg.reactions[reaction] += 1;
    await msg.save();
    io.emit('reaction_updated', { msgId, reactions: msg.reactions });
  });

  socket.on('open_private_chat', async ({ myPhone, targetUsername }) => {
    const me = await User.findOne({ phone: myPhone });
    const target = await User.findOne({ username: targetUsername.replace(/^@/, '') });
    if (!me || !target || me.phone === target.phone) return;
    const pair = [me.phone, target.phone].sort();
    const chatId = `pm_${pair[0]}_${pair[1]}`;
    let chat = await Chat.findOne({ chatId });
    if (!chat) chat = await Chat.create({ chatId, type: 'private', title: target.firstName, participants: pair, lastMessage: 'Чат создан', lastTime: new Date().toTimeString().slice(0, 5) });
    io.to(me.phone).emit('chat_created', chat.toObject());
    io.to(target.phone).emit('chat_created', chat.toObject());
    socket.emit('force_open_chat', chat.toObject());
  });
    // --- РЫНОК NFT ---
  socket.on('sell_nft', async ({ phone, giftId, price, currency }) => {
    const user = await User.findOne({ phone });
    if (!user) return;
    const idx = user.gifts.findIndex(g => g.id === giftId);
    if (idx === -1) return;
    user.gifts[idx].isOnSale = true;
    user.gifts[idx].price = Number(price);
    user.gifts[idx].currency = currency;
    await user.save();
    io.emit('users_updated', await publicUsers());
    socket.emit('toast_ok', `Выставлено за ${price} ${currency}`);
  });

  socket.on('buy_market_nft', async ({ buyerPhone, sellerPhone, giftId }) => {
    const seller = await User.findOne({ phone: sellerPhone });
    const buyer = await User.findOne({ phone: buyerPhone });
    if (!seller || !buyer) return;
    const idx = seller.gifts.findIndex(g => g.id === giftId);
    if (idx === -1 || !seller.gifts[idx].isOnSale) return socket.emit('toast_err', 'Уже продано');
    
    const gift = seller.gifts[idx];
    if (buyer[gift.currency] < gift.price) return socket.emit('toast_err', 'Недостаточно средств');
    
    buyer[gift.currency] -= gift.price;
    seller[gift.currency] += gift.price;
    seller.gifts.splice(idx, 1);
    gift.isOnSale = false;
    buyer.gifts.unshift(gift);
    await buyer.save(); await seller.save();
    
    io.to(buyer.phone).emit('toast_ok', `Куплено за ${gift.price} ${gift.currency}`);
    io.to(seller.phone).emit('toast_ok', `Продан ${gift.name}!`);
    io.emit('users_updated', await publicUsers());
  });

  // --- АДМИНКА ---
  socket.on('admin_check', (p) => { if (p === 'misha777') socket.emit('admin_ok'); else socket.emit('toast_err', 'Неверный пароль'); });
  
  socket.on('admin_give', async ({ adminPass, targetUsername, stars }) => {
    if (adminPass !== 'misha777') return;
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (target) { target.stars += (Number(stars)||0); await target.save(); io.to(target.phone).emit('user_updated', target.toObject()); }
  });

  socket.on('admin_freeze', async ({ adminPass, targetUsername, freeze }) => {
    if (adminPass !== 'misha777') return;
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (target) { target.frozen = !!freeze; await target.save(); }
  });

  socket.on('admin_ban', async ({ adminPass, targetUsername, reason }) => {
    if (adminPass !== 'misha777') return;
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (target) { target.banned = true; target.banReason = reason; await target.save(); io.to(target.phone).emit('banned'); }
  });

  socket.on('admin_set_role', async ({ adminPass, targetUsername, role, verified, premium }) => {
    if (adminPass !== 'misha777') return socket.emit('toast_err', 'Неверный пароль');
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

  socket.on('admin_toggle_maintenance', async ({ adminPass }) => {
    if (adminPass !== 'misha777') return socket.emit('toast_err', 'Неверный пароль');
    isMaintenanceMode = !isMaintenanceMode;
    io.emit('maintenance_status', isMaintenanceMode);
    socket.emit('toast_ok', isMaintenanceMode ? 'Режим обновления ВКЛ' : 'Режим обновления ВЫКЛ');
  });

  // --- ИГРЫ ---
  socket.on('spin_wheel', async ({ playerPhone }) => {
    const cost = 500;
    const user = await User.findOne({ phone: playerPhone });
    if (!user || user.stars < cost) return socket.emit('toast_err', 'Недостаточно Stars (нужно 500)');

    user.stars -= cost;
    const wheelSectors = [0, 0, 0, 0, 0, 0, 0, 0, 500, 500, 500, 1000, 1000, 2000, 5000, 10000, 100000];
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
  });

});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('MissGram New Era running on ' + PORT));

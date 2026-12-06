const express = require('express');
const http = require('http');
const path = require('path');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_SECRET = process.env.ADMIN_SECRET || 'misha777';
let isMaintenanceMode = false; // Режим обновления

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
  firstName: { type: String, default: 'User' },
  lastName: { type: String, default: '' },
  username: { type: String, unique: true, sparse: true },
  bio: { type: String, default: '' },
  password: { type: String, default: '' },
  stars: { type: Number, default: 500 },
  ton: { type: Number, default: 0 },
  gifts: { type: [giftItemSchema], default: [] },
  frozen: { type: Boolean, default: false },
  avatar: { type: String, default: '' }, 
  role: { type: String, default: 'user' } // user, admin, dev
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

// Красивые градиенты для NFT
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
async function publicUsers() { return await User.find({}, 'phone firstName lastName username gifts bio frozen role avatar').lean(); }
io.on('connection', (socket) => {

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
    if (!pendingCodes[cleanPhone] || pendingCodes[cleanPhone] !== cleanCode) return socket.emit('auth_err', 'Неверный код');

    delete pendingCodes[cleanPhone];
    const user = await User.findOne({ phone: cleanPhone });
    if (user) {
      if (user.frozen) return socket.emit('account_frozen');
      if (isMaintenanceMode && user.role !== 'dev' && user.role !== 'admin') {
        return socket.emit('auth_err', 'MissGram временно приостановлен в связи с обновлениями');
      }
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
    if (user.password !== (password || '').trim()) return socket.emit('auth_err', 'Неверный пароль');
    if (user.frozen) return socket.emit('account_frozen');
    if (isMaintenanceMode && user.role !== 'dev' && user.role !== 'admin') return socket.emit('auth_err', 'Технические работы');
    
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
        if (user.frozen) return socket.emit('account_frozen');
        if (isMaintenanceMode && user.role !== 'dev' && user.role !== 'admin') {
            return socket.emit('auth_err', 'MissGram временно приостановлен в связи с обновлениями');
        }
        socket.join(phone);
        const chats = await getUserChats(phone);
        const users = await publicUsers();
        socket.emit('auth_ok', { user: user.toObject(), chats, users });
      } else {
        socket.emit('auto_login_failed');
      }
    } catch (err) { socket.emit('auto_login_failed'); }
  });

  socket.on('complete_register', async ({ phone, firstName, lastName, username, password }) => {
    try {
      const cleanUser = (username || '').replace(/^@/, '').trim();
      const cleanPass = (password || '').trim();
      if (!firstName || cleanUser.length < 3) return socket.emit('auth_err', 'Имя и @username от 3 букв');
      if (cleanPass.length < 4) return socket.emit('auth_err', 'Пароль от 4 символов');
      const taken = await User.findOne({ username: new RegExp(`^${cleanUser}$`, 'i') });
      if (taken) return socket.emit('auth_err', 'Этот @username уже занят');

      const user = await User.create({ phone, firstName: firstName.trim(), lastName: (lastName || '').trim(), username: cleanUser, password: cleanPass });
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
      if (!user || !chat || !text.trim() || user.frozen) return;
      if (chat.type === 'channel' && chat.ownerPhone !== senderPhone) return;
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

  // Админка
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

  socket.on('admin_diagnostics', async ({ adminPass }) => {
    if (adminPass !== ADMIN_SECRET) return;
    const grants = await Audit.aggregate([{ $match: { action: 'grant' } }, { $group: { _id: '$actorPhone', totalStars: { $sum: '$amount' }, ops: { $sum: 1 } } }]);
    const freezes = await Audit.find({ action: { $in: ['freeze', 'unfreeze'] } }).sort({ createdAt: -1 }).limit(50).lean();
    socket.emit('admin_diagnostics_data', { grants, freezes });
  });

  socket.on('admin_toggle_maintenance', async ({ adminPass }) => {
    if (adminPass !== ADMIN_SECRET) return socket.emit('toast_err', 'Неверный пароль');
    isMaintenanceMode = !isMaintenanceMode;
    io.emit('maintenance_status', isMaintenanceMode);
    socket.emit('toast_ok', isMaintenanceMode ? 'Режим обновления ВКЛ' : 'Режим обновления ВЫКЛ');
  });

  socket.on('admin_set_role', async ({ adminPass, targetUsername, role }) => {
    if (adminPass !== ADMIN_SECRET) return socket.emit('toast_err', 'Неверный пароль');
    const target = await User.findOne({ username: new RegExp(`^${targetUsername.replace(/^@/, '')}$`, 'i') });
    if (!target) return socket.emit('toast_err', 'Пользователь не найден');
    target.role = role;
    await target.save();
    io.to(target.phone).emit('user_updated', target.toObject());
    io.emit('users_updated', await publicUsers());
    socket.emit('toast_ok', `Тег обновлен на ${role}`);
  });

  // СТАВКИ НА СПОРТ
  socket.on('place_bet', async ({ playerPhone, amount, match, coef }) => {
    try {
      const user = await User.findOne({ phone: playerPhone });
      if (!user || user.stars < amount) return socket.emit('toast_err', 'Недостаточно звезд');

      user.stars -= amount;
      const isWin = Math.random() < 0.55; // 55% шанс победы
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

});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('MissGram running on ' + PORT)); 
<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>MissGram</title>
<script src="/socket.io/socket.io.js"></script>
<style>
  :root {
    --bg: #0c1118; --bg-sec: rgba(26, 35, 48, 0.78); --bg-solid: #161f2c;
    --bg-hover: rgba(42, 56, 76, 0.7); --border: rgba(255, 255, 255, 0.08);
    --text: #ffffff; --text-sec: #8a9bb0; --accent: #2ea6ff;
    --msg-in: #1b2534; --msg-out: #2563eb; --input-bg: rgba(255, 255, 255, 0.07);
  }
  body.light { --bg: #f2f4f7; --bg-sec: rgba(255, 255, 255, 0.85); --bg-solid: #ffffff; --bg-hover: rgba(0, 0, 0, 0.05); --border: rgba(0, 0, 0, 0.08); --text: #000000; --text-sec: #6c7883; --accent: #007aff; --msg-in: #ffffff; --msg-out: #d9fdd3; --input-bg: rgba(0, 0, 0, 0.06); }
  body.gold { --bg: #1a160e; --bg-sec: rgba(44, 38, 23, 0.8); --bg-solid: #2a2317; --bg-hover: rgba(70, 60, 35, 0.7); --border: rgba(255, 215, 0, 0.15); --text: #f5e6c8; --text-sec: #b8a77d; --accent: #d4af37; --msg-in: #3a301e; --msg-out: #a67c00; --input-bg: rgba(255, 215, 0, 0.08); }
  body.pink { --bg: #1a0f14; --bg-sec: rgba(45, 25, 35, 0.8); --bg-solid: #2d1923; --bg-hover: rgba(70, 40, 55, 0.7); --border: rgba(255, 105, 180, 0.15); --text: #ffe4f0; --text-sec: #c48da8; --accent: #ff69b4; --msg-in: #3d1f2d; --msg-out: #c2185b; --input-bg: rgba(255, 105, 180, 0.08); }
  body.gray { --bg: #1c1c1c; --bg-sec: rgba(40, 40, 40, 0.8); --bg-solid: #2a2a2a; --bg-hover: rgba(70, 70, 70, 0.7); --border: rgba(255, 255, 255, 0.1); --text: #e0e0e0; --text-sec: #999999; --accent: #a0a0a0; --msg-in: #333333; --msg-out: #555555; --input-bg: rgba(255, 255, 255, 0.05); }

  * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif; -webkit-tap-highlight-color: transparent; }
  body { background: var(--bg); color: var(--text); height: 100dvh; display: flex; flex-direction: column; overflow: hidden; transition: background 0.3s; }
  .hidden { display: none !important; }
  
  #toast { position: fixed; top: 16px; left: 50%; transform: translateX(-50%) translateY(-140px); background: rgba(24, 34, 48, 0.92); backdrop-filter: blur(18px); color: #fff; padding: 12px 20px; border-radius: 16px; box-shadow: 0 10px 30px rgba(0,0,0,0.45); z-index: 9999; font-size: 14px; font-weight: 500; transition: transform 0.35s cubic-bezier(0.2, 0.9, 0.3, 1); max-width: 90vw; text-align: center; border: 1px solid rgba(255,255,255,0.12); }
  #toast.show { transform: translateX(-50%) translateY(0); }
  
  .screen-overlay { position: fixed; inset: 0; background: var(--bg); z-index: 500; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px; }
  .plane-badge { width: 96px; height: 96px; border-radius: 28px; background: #05070a; display: flex; align-items: center; justify-content: center; margin-bottom: 22px; box-shadow: 0 12px 35px rgba(46, 166, 255, 0.25); border: 1px solid rgba(255,255,255,0.1); }
  .auth-box { width: 100%; max-width: 340px; text-align: center; }
  .tg-input { width: 100%; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 15px; outline: none; margin-bottom: 12px; }
  .tg-input:focus { border-color: var(--accent); }
  .tg-btn { width: 100%; padding: 14px; border-radius: 14px; border: none; background: var(--accent); color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; box-shadow: 0 4px 16px rgba(46, 166, 255, 0.3); }
  
  .ios-header { height: 54px; background: rgba(12, 17, 24, 0.85); backdrop-filter: blur(20px); display: flex; align-items: center; justify-content: space-between; padding: 0 16px; flex-shrink: 0; z-index: 20; border-bottom: 1px solid var(--border); }
  .header-action { background: none; border: none; color: var(--accent); font-size: 16px; font-weight: 500; cursor: pointer; }
  .header-brand { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 700; }
  .search-wrap { padding: 8px 16px 12px; }
  .search-bar { background: var(--input-bg); border: none; border-radius: 12px; padding: 9px 14px; color: var(--text); font-size: 15px; width: 100%; outline: none; text-align: center; }
  .search-bar:focus { text-align: left; }
  .content { flex: 1; overflow-y: auto; padding-bottom: 92px; }
  .chat-item { display: flex; align-items: center; padding: 10px 16px; gap: 12px; cursor: pointer; }
  .chat-item:active { background: var(--bg-hover); }
  .avatar { width: 52px; height: 52px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 20px; color: #fff; background: linear-gradient(135deg, #2ea6ff, #1d4ed8); background-size: cover; background-position: center; }
  .chat-info { flex: 1; min-width: 0; border-bottom: 1px solid var(--border); padding-bottom: 10px; }
  .chat-item:last-child .chat-info { border-bottom: none; }
  .chat-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
  .chat-name { font-weight: 600; font-size: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chat-time { font-size: 13px; color: var(--text-sec); }
  .chat-last { font-size: 14px; color: var(--text-sec); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  
  .prof-hero { text-align: center; padding: 20px 16px 14px; }
  .prof-actions { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; padding: 0 16px; margin-top: 16px; }
  .prof-pill-btn { background: var(--bg-sec); backdrop-filter: blur(14px); border: 1px solid var(--border); border-radius: 14px; padding: 10px 6px; color: var(--text); font-size: 12px; font-weight: 500; display: flex; flex-direction: column; align-items: center; gap: 5px; cursor: pointer; }
  .prof-pill-btn span:first-child { font-size: 18px; color: var(--accent); }
  .ios-group { background: var(--bg-sec); backdrop-filter: blur(16px); margin: 14px 16px; border-radius: 16px; border: 1px solid var(--border); overflow: hidden; }
  .ios-row { display: flex; align-items: center; padding: 13px 16px; gap: 14px; cursor: pointer; border-bottom: 1px solid var(--border); font-size: 15px; }
  .ios-row:last-child { border-bottom: none; }
  .ios-row:active { background: var(--bg-hover); }
  .ios-icon { width: 30px; height: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 16px; color: #fff; flex-shrink: 0; }
  
  /* 3D NFT */
  .nft-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; padding: 12px 16px; }
  .nft-card { border-radius: 20px; padding: 20px 10px; text-align: center; position: relative; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.1); cursor: pointer; transition: transform 0.2s, box-shadow 0.2s; box-shadow: 0 10px 20px rgba(0,0,0,0.3); }
  .nft-card:active { transform: scale(0.95); }
  .nft-card::before { content: ''; position: absolute; top: -50%; left: -50%; width: 200%; height: 200%; background: linear-gradient(to bottom right, rgba(255,255,255,0.2) 0%, rgba(255,255,255,0) 40%, rgba(255,255,255,0) 100%); transform: rotate(30deg); pointer-events: none; }
  .nft-ribbon { position: absolute; top: 10px; right: -24px; background: rgba(0,0,0,0.45); padding: 2px 26px; transform: rotate(38deg); font-size: 10px; font-weight: 700; color: #fff; }
  .nft-emoji { font-size: 60px; display: inline-block; margin: 10px 0; animation: floatNft 3s ease-in-out infinite; filter: drop-shadow(0px 15px 15px rgba(0,0,0,0.5)); }
  @keyframes floatNft { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
  
  .floating-nav { position: fixed; bottom: 14px; left: 16px; right: 16px; height: 62px; background: rgba(24, 32, 44, 0.85); backdrop-filter: blur(22px); border-radius: 31px; border: 1px solid rgba(255,255,255,0.12); display: flex; justify-content: space-around; align-items: center; z-index: 90; box-shadow: 0 10px 30px rgba(0,0,0,0.45); padding: 0 8px; }
  .nav-pill { flex: 1; height: 48px; border-radius: 24px; border: none; background: transparent; color: var(--text-sec); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; font-size: 10px; font-weight: 500; cursor: pointer; }
  .nav-pill.active { background: rgba(46, 166, 255, 0.16); color: var(--accent); font-weight: 600; }
  .nav-pill span:first-child { font-size: 20px; }
  
  .full-view { position: fixed; inset: 0; background: var(--bg); z-index: 150; display: flex; flex-direction: column; }
  .messages-area { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 8px; background-image: radial-gradient(rgba(46, 166, 255, 0.08) 1px, transparent 0); background-size: 22px 22px; }
  .bubble { max-width: 78%; padding: 9px 13px; border-radius: 18px; font-size: 15px; line-height: 1.38; word-wrap: break-word; }
  .bubble.in { align-self: flex-start; background: var(--msg-in); border-bottom-left-radius: 5px; border: 1px solid var(--border); }
  .bubble.out { align-self: flex-end; background: var(--msg-out); color: #fff; border-bottom-right-radius: 5px; }
  .bubble-sender { font-size: 12px; font-weight: 600; color: var(--accent); margin-bottom: 2px; cursor: pointer; }
  .bubble-meta { font-size: 10px; opacity: 0.65; text-align: right; margin-top: 3px; }
  .chat-input-bar { background: rgba(16, 22, 32, 0.9); backdrop-filter: blur(18px); padding: 10px 12px; display: flex; gap: 8px; align-items: center; border-top: 1px solid var(--border); }
  .send-btn { width: 40px; height: 40px; border-radius: 50%; border: none; background: var(--accent); color: #fff; font-size: 18px; cursor: pointer; flex-shrink: 0; }
  
  .modal-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,0.65); backdrop-filter: blur(6px); z-index: 300; display: flex; align-items: center; justify-content: center; padding: 18px; }
  .modal-card { background: var(--bg-solid); width: 100%; max-width: 360px; border-radius: 22px; padding: 20px; border: 1px solid var(--border); box-shadow: 0 20px 50px rgba(0,0,0,0.5); }
</style>
</head>
<body>
<div id="toast"></div>

<div id="maintenance-screen" class="screen-overlay hidden" style="z-index: 9999;">
  <div class="plane-badge" style="font-size:44px;">🛠</div>
  <div class="auth-box">
    <div style="font-size:22px; font-weight:700; margin-bottom:10px;">Технические работы</div>
    <div style="font-size:14px; color:var(--text-sec); margin-bottom:20px;">MissGram временно приостановлен в связи с обновлениями. Мы скоро вернемся!</div>
  </div>
</div>

<div id="frozen-screen" class="screen-overlay hidden" style="z-index:800;">
  <div class="plane-badge" style="font-size:44px;">❄️</div>
  <div class="auth-box">
    <div style="font-size:22px; font-weight:700; margin-bottom:10px;">Аккаунт заморожен</div>
    <div style="font-size:14px; color:var(--text-sec); margin-bottom:20px;">Ваш аккаунт в MissGram был заморожен администратором.</div>
    <button class="tg-btn" onclick="logout()">Выйти</button>
  </div>
</div>

<div id="auth-screen" class="screen-overlay">
  <div class="plane-badge">
    <svg width="56" height="56" viewBox="0 0 24 24" fill="none">
      <defs>
        <linearGradient id="planeGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#1d4ed8"/>
        </linearGradient>
      </defs>
      <path d="M21.8 2.6L2.2 10.4C1.5 10.7 1.5 11.7 2.3 12L8.9 14.3L18.4 6.4L11.2 15.6L18.3 20.8C19 21.3 20 20.9 20.2 20L22.9 3.8C23.1 2.9 22.5 2.3 21.8 2.6Z" fill="url(#planeGrad)"/>
    </svg>
  </div>
  <div id="step-phone" class="auth-box">
    <div style="font-size:24px; font-weight:700; margin-bottom:8px;">MissGram</div>
    <div style="font-size:14px; color:var(--text-sec); margin-bottom:20px;">Введите номер телефона для входа или регистрации.</div>
    <input id="inp-phone" class="tg-input" type="text" inputmode="tel" value="+888 ">
    <button class="tg-btn" onclick="requestCode()">Продолжить</button>
  </div>
  <div id="step-code" class="auth-box hidden">
    <div style="font-size:22px; font-weight:700; margin-bottom:8px;" id="code-phone-title">+888...</div>
    <div style="font-size:14px; color:var(--text-sec); margin-bottom:18px;">Введите 5-значный код из уведомления сверху.</div>
    <input id="inp-code" class="tg-input" type="number" placeholder="Код из SMS">
    <button class="tg-btn" onclick="verifyCode()">Подтвердить код</button>
  </div>
  <div id="step-pass" class="auth-box hidden">
    <div style="font-size:22px; font-weight:700; margin-bottom:8px;">Облачный пароль</div>
    <div style="font-size:14px; color:var(--text-sec); margin-bottom:18px;">Этот номер защищён паролем. Введите его для входа.</div>
    <input id="inp-login-pass" class="tg-input" type="password" placeholder="Ваш облачный пароль">
    <button class="tg-btn" onclick="verifyPassword()">Войти в аккаунт</button>
  </div>
  <div id="step-reg" class="auth-box hidden">
    <div style="font-size:22px; font-weight:700; margin-bottom:8px;">Ваши данные</div>
    <div style="font-size:14px; color:var(--text-sec); margin-bottom:18px;">Укажите имя, @username и придумайте пароль.</div>
    <input id="inp-fname" class="tg-input" placeholder="Имя">
    <input id="inp-lname" class="tg-input" placeholder="Фамилия">
    <input id="inp-uname" class="tg-input" placeholder="@username">
    <input id="inp-reg-pass" class="tg-input" type="password" placeholder="Облачный пароль (от 4 символов)">
    <button class="tg-btn" onclick="completeRegister()">Начать общение</button>
    <div style="margin-top:20px; font-size:14px; color:var(--text-sec);">Наш Telegram: <a href="https://t.me/MissGram0303" target="_blank" style="color:var(--accent); text-decoration:none; font-weight:600;">@MissGram0303</a></div>
  </div>
</div>

<div id="tab-chats" class="content">
  <div class="ios-header">
    <button class="header-action" onclick="openNewChatModal()">Изм.</button>
    <div class="header-brand"><svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M21.8 2.6L2.2 10.4C1.5 10.7 1.5 11.7 2.3 12L8.9 14.3L18.4 6.4L11.2 15.6L18.3 20.8C19 21.3 20 20.9 20.2 20L22.9 3.8C23.1 2.9 22.5 2.3 21.8 2.6Z" fill="#2ea6ff"/></svg><span>MissGram</span></div>
    <button class="header-action" style="font-size:20px;" onclick="openNewChatModal()">✎</button>
  </div>
  <div class="search-wrap"><input id="chat-search" class="search-bar" placeholder="🔍 Поиск чатов" oninput="renderChats()"></div>
  <div id="chats-list"></div>
</div>

<div id="tab-contacts" class="content hidden">
  <div class="ios-header"><span style="width:40px;"></span><div class="header-brand"><span>Контакты</span></div><button class="header-action" style="font-size:22px;" onclick="openNewChatModal()">+</button></div>
  <div class="search-wrap"><input id="contact-search" class="search-bar" placeholder="🔍 Поиск по имени или @username" oninput="renderContacts()"></div>
  <div id="contacts-list"></div>
</div>

<div id="tab-settings" class="content hidden">
  <div class="ios-header"><span style="width:50px;"></span><div class="header-brand"><span>Настройки</span></div><button class="header-action" onclick="saveProfile()">Готово</button></div>
  <div class="ios-group" style="padding:16px;">
    <div style="font-size:12px; color:var(--text-sec); font-weight:600; margin-bottom:10px; text-transform:uppercase;">Редактировать профиль</div>
    <input id="set-fname" class="tg-input" placeholder="Имя">
    <input id="set-lname" class="tg-input" placeholder="Фамилия">
    <input id="set-uname" class="tg-input" placeholder="@username">
    <input id="set-bio" class="tg-input" placeholder="О себе (Bio)" style="margin-bottom:0;">
  </div>
  
  <div class="ios-group">
    <div style="font-size:12px; color:var(--text-sec); font-weight:600; padding:13px 16px 5px; text-transform:uppercase;">Игры и Фичи</div>
    <div class="ios-row" onclick="openSportsBet()"><div class="ios-icon" style="background:#10b981;">🏆</div><div style="flex:1; font-weight:500;">Ставки на спорт</div><div style="color:var(--accent); font-weight:600;">NEW</div></div>
    <div class="ios-row" onclick="toggleMaintenanceMode()"><div class="ios-icon" style="background:#f59e0b;">🛠</div><div style="flex:1;">Режим обновления</div><div style="color:var(--text-sec);">›</div></div>
    <div class="ios-row" onclick="openRoleModal()"><div class="ios-icon" style="background:#8b5cf6;">🏷</div><div style="flex:1;">Выдать тег пользователю</div><div style="color:var(--text-sec);">›</div></div>
  </div>

  <div class="ios-group">
    <div style="font-size:12px; color:var(--text-sec); font-weight:600; padding:13px 16px 5px; text-transform:uppercase;">Конфиденциальность</div>
    <div class="ios-row" onclick="togglePhoneVisibility()"><div class="ios-icon" style="background:#ef4444;">🔒</div><div style="flex:1;">Скрыть номер телефона</div><div style="font-size:18px;" id="set-phone-toggle">🔓</div></div>
  </div>

  <div class="ios-group">
    <div style="font-size:12px; color:var(--text-sec); font-weight:600; padding:13px 16px 5px; text-transform:uppercase;">Темы</div>
    <div class="ios-row" onclick="setTheme('dark')"><div class="ios-icon" style="background:#1c1c1e;">🌙</div><div style="flex:1;">Тёмная</div><span style="color:var(--accent);">›</span></div>
    <div class="ios-row" onclick="setTheme('light')"><div class="ios-icon" style="background:#f2f4f7; color:#000;">☀️</div><div style="flex:1;">Светлая</div><span style="color:var(--accent);">›</span></div>
    <div class="ios-row" onclick="setTheme('gold')"><div class="ios-icon" style="background:linear-gradient(135deg, #f7971e, #ffd200); color:#000;">👑</div><div style="flex:1;">Золотая</div><span style="color:var(--accent);">›</span></div>
    <div class="ios-row" onclick="setTheme('pink')"><div class="ios-icon" style="background:linear-gradient(135deg, #ff416c, #ff4b2b);">🌸</div><div style="flex:1;">Розовая</div><span style="color:var(--accent);">›</span></div>
    <div class="ios-row" onclick="setTheme('gray')"><div class="ios-icon" style="background:#555;">🩶</div><div style="flex:1;">Серая</div><span style="color:var(--accent);">›</span></div>
  </div>

  <div class="ios-group">
    <div class="ios-row" onclick="openAdminModal()"><div class="ios-icon" style="background:#2ea6ff;">🔐</div><div style="flex:1; font-weight:500;">Настройки MissGram (Админка)</div><div style="color:var(--text-sec);">›</div></div>
    <div class="ios-row" onclick="openAdminDiagnostics()"><div class="ios-icon" style="background:#8b5cf6;">🩺</div><div style="flex:1;">Диагностика проекта</div><div style="color:var(--text-sec);">›</div></div>
    <div class="ios-row" onclick="logout()"><div class="ios-icon" style="background:#ef4444;">🚪</div><div style="flex:1; color:#ef4444; font-weight:500;">Выйти из аккаунта</div></div>
  </div>
</div>

<div id="tab-profile" class="content hidden">
  <div class="ios-header"><span style="width:45px;"></span><div class="header-brand"><span>Профиль</span></div><button class="header-action" onclick="switchTab('settings')">Изм.</button></div>
  <div class="prof-hero">
    <div class="avatar" id="prof-avatar" style="width:92px; height:92px; font-size:36px; margin:0 auto 12px;">U</div>
    <div style="font-size:23px; font-weight:700;" id="prof-name">Имя</div>
    <div id="prof-role-badge" style="margin-top: 5px; display: none; font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 10px; display: inline-block;"></div>
    <div style="color:var(--accent); font-size:13px; margin-top:2px;">в сети</div>
    <div style="color:var(--text-sec); font-size:14px; margin-top:4px;" id="prof-sub">@username • +888</div>
    <div style="color:#a5b4fc; font-size:13px; margin-top:6px;" id="prof-bio"></div>
    
    <div style="padding: 0 16px; margin-top: 14px;">
      <div class="ios-group" style="margin: 0; pa
  <script>
const socket = io();
let currentUser = null;
let allChats = [];
let allUsers = [];
let activeChat = null;
let tempPhone = '';
let adminPassword = '';

const SHOP_ITEMS = [
  { name: 'Plush Pepe', emoji: '🐸', price: 10000 },
  { name: 'Heart Locket', emoji: '💖', price: 8500 },
  { name: 'Precious Peach', emoji: '🍑', price: 7500 },
  { name: 'Heroic Helmet', emoji: '🪖', price: 6000 },
  { name: 'Algorithm Cup', emoji: '🏆', price: 5500 },
  { name: 'Intelligence Cup', emoji: '🧠', price: 5000 },
  { name: 'Resistance Dog', emoji: '🐶', price: 4500 },
  { name: 'Snoop Dogg', emoji: '🐕', price: 4200 },
  { name: 'Snoop Cigar', emoji: '🚬', price: 3800 },
  { name: 'Westside Sign', emoji: '🤟', price: 3500 },
  { name: 'UFC Strike', emoji: '🥊', price: 3200 },
  { name: 'Durov\'s Cap', emoji: '🧢', price: 3000 },
  { name: 'Astral Shard', emoji: '🌌', price: 2500 },
  { name: 'Mini Oscar', emoji: '🏆', price: 2200 },
  { name: 'Perfume Bottle', emoji: '🧴', price: 1800 },
  { name: 'Ion Gem', emoji: '💎', price: 1500 },
  { name: 'Loot Bag', emoji: '💰', price: 1200 },
  { name: 'Sharp Tongue', emoji: '👅', price: 1000 },
  { name: 'Scared Cat', emoji: '🙀', price: 800 },
  { name: 'Voodoo Doll', emoji: '🧸', price: 600 },
  { name: 'Vintage Cigar', emoji: '💨', price: 400 }
];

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
const savedTheme = localStorage.getItem('missgram_theme') || 'dark';
setTheme(savedTheme);

function togglePhoneVisibility() {
  if (!currentUser) return;
  currentUser.hidePhone = !currentUser.hidePhone;
  updateUI();
}

function logout() {
  localStorage.removeItem('missgram_phone');
  document.cookie = "missgram_phone=; max-age=0; path=/";
  location.reload();
}

function requestCode() {
  tempPhone = document.getElementById('inp-phone').value.trim();
  socket.emit('request_code', { phone: tempPhone });
}

socket.on('code_sent', ({ phone, demoCode }) => {
  tempPhone = phone;
  document.getElementById('step-phone').classList.add('hidden');
  document.getElementById('step-code').classList.remove('hidden');
  document.getElementById('code-phone-title').textContent = phone;
  toast('Код MissGram: ' + demoCode);
});

function verifyCode() {
  socket.emit('verify_code', { phone: tempPhone, code: document.getElementById('inp-code').value });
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
    password: document.getElementById('inp-reg-pass').value
  });
}

socket.on('auth_err', (msg) => toast('⚠️ ' + msg));
socket.on('toast_err', (msg) => toast('⚠️ ' + msg));
socket.on('toast_ok', (msg) => toast(msg));
socket.on('account_frozen', () => document.getElementById('frozen-screen').classList.remove('hidden'));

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

function updateUI() {
  if (!currentUser) return;
  const fullName = (currentUser.firstName + ' ' + (currentUser.lastName || '')).trim();
  
  document.getElementById('prof-avatar').textContent = currentUser.firstName ? currentUser.firstName.charAt(0).toUpperCase() : 'U';
  document.getElementById('prof-name').textContent = fullName;
  document.getElementById('prof-sub').textContent = '@' + currentUser.username + (currentUser.hidePhone ? '' : ' • ' + currentUser.phone);
  document.getElementById('prof-bio').textContent = currentUser.bio || '';
  document.getElementById('prof-stars').textContent = currentUser.stars;
  document.getElementById('prof-ton').textContent = currentUser.ton;

  // Бейджи
  const roleBadge = document.getElementById('prof-role-badge');
  if (currentUser.role === 'dev') { roleBadge.style.display = 'inline-block'; roleBadge.textContent = '👑 Разработчик'; roleBadge.style.background = 'rgba(239, 68, 68, 0.2)'; roleBadge.style.color = '#ef4444'; }
  else if (currentUser.role === 'admin') { roleBadge.style.display = 'inline-block'; roleBadge.textContent = '🛡️ Админ'; roleBadge.style.background = 'rgba(46, 166, 255, 0.2)'; roleBadge.style.color = '#2ea6ff'; }
  else { roleBadge.style.display = 'none'; }

  document.getElementById('set-fname').value = currentUser.firstName;
  document.getElementById('set-lname').value = currentUser.lastName || '';
  document.getElementById('set-uname').value = currentUser.username;
  document.getElementById('set-bio').value = currentUser.bio || '';

  renderChats();
  renderContacts();
  renderGifts();
}
// ... (предыдущий код из Части 4.1) ...

function switchTab(tab) {
  const tabs = ['chats', 'contacts', 'settings', 'profile'];
  tabs.forEach(t => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
    document.getElementById('nav-' + t).classList.toggle('active', t === tab);
  });
}

function renderChats() {
  const q = (document.getElementById('chat-search').value || '').toLowerCase();
  const list = document.getElementById('chats-list');
  list.innerHTML = '';
  allChats.filter(c => (c.title || '').toLowerCase().includes(q)).forEach(c => {
    let title = c.title;
    if (c.type === 'private' && c.participants) {
      const otherPhone = c.participants.find(p => p !== currentUser.phone);
      const other = allUsers.find(u => u.phone === otherPhone);
      if (other) title = (other.firstName + ' ' + (other.lastName || '')).trim();
    }
    const badge = c.type === 'channel' ? '📢' : c.type === 'group' ? '👥' : c.chatId === 'global' ? '✈️' : '';
    const item = el('div', 'chat-item');
    item.onclick = () => openChat(c);
    const av = el('div', 'avatar', (title || 'C').charAt(0).toUpperCase());
    const info = el('div', 'chat-info');
    const top = el('div', 'chat-top');
    top.append(el('div', 'chat-name', badge + ' ' + title), el('div', 'chat-time', c.lastTime || ''));
    info.append(top, el('div', 'chat-last', c.lastMessage || 'Нет сообщений'));
    item.append(av, info);
    list.appendChild(item);
  });
}

function renderContacts() {
  const q = (document.getElementById('contact-search').value || '').toLowerCase();
  const list = document.getElementById('contacts-list');
  list.innerHTML = '';
  allUsers.filter(u => u.phone !== currentUser.phone && (u.firstName + ' ' + u.username).toLowerCase().includes(q)).forEach(u => {
    const item = el('div', 'chat-item');
    item.onclick = () => openUserProfile(u.username);
    const av = el('div', 'avatar', (u.firstName || 'U').charAt(0).toUpperCase());
    const info = el('div', 'chat-info');
    const top = el('div', 'chat-top');
    top.append(el('div', 'chat-name', u.firstName));
    info.append(top, el('div', 'chat-last', '@' + u.username));
    item.append(av, info);
    list.appendChild(item);
  });
}

function openChat(chat) {
  activeChat = chat;
  document.getElementById('room-title').textContent = chat.title || 'Чат';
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
  messages.forEach(m => {
    const b = el('div', 'bubble ' + (m.senderPhone === currentUser.phone ? 'out' : 'in'));
    b.append(el('div', '', m.text), el('div', 'bubble-meta', m.time));
    area.appendChild(b);
  });
  area.scrollTop = area.scrollHeight;
});

socket.on('new_message', (msg) => {
  if (activeChat && activeChat.chatId === msg.chatId) {
    const area = document.getElementById('messages-area');
    const b = el('div', 'bubble ' + (msg.senderPhone === currentUser.phone ? 'out' : 'in'));
    b.append(el('div', '', msg.text), el('div', 'bubble-meta', msg.time));
    area.appendChild(b);
    area.scrollTop = area.scrollHeight;
  }
});

function sendMessage() {
  const inp = document.getElementById('msg-input');
  if (!activeChat || !inp.value.trim()) return;
  socket.emit('send_message', { chatId: activeChat.chatId, senderPhone: currentUser.phone, text: inp.value });
  inp.value = '';
}

function renderGifts() {
  const gifts = currentUser.gifts || [];
  document.getElementById('my-gifts-count').textContent = gifts.length;
  const myGrid = document.getElementById('my-gifts-grid');
  myGrid.innerHTML = '';
  gifts.forEach(g => {
    const card = el('div', 'nft-card');
    card.style.background = g.bg;
    card.append(el('div', 'nft-ribbon', '#' + g.number), el('div', 'nft-emoji', g.emoji), el('div', '', g.name));
    myGrid.appendChild(card);
  });

  const shop = document.getElementById('shop-grid');
  shop.innerHTML = '';
  SHOP_ITEMS.forEach(item => {
    const card = el('div', 'nft-card');
    card.onclick = () => openBuyGiftModal(item);
    card.append(el('div', 'nft-emoji', item.emoji), el('div', '', item.name), el('div', '', '⭐ ' + item.price));
    shop.appendChild(card);
  });
}

function openBuyGiftModal(item) {
  const wrap = el('div'); wrap.style.textAlign = 'center';
  wrap.append(el('div', '', item.emoji), el('div', '', item.name));
  const btn = el('button', 'tg-btn', 'Купить');
  btn.onclick = () => { socket.emit('buy_gift', { buyerPhone: currentUser.phone, name: item.name, emoji: item.emoji, price: item.price }); closeModal(); };
  wrap.append(btn);
  showModal([wrap]);
}

function showModal(nodes) {
  const box = document.getElementById('modal-content');
  box.innerHTML = '';
  nodes.forEach(n => box.appendChild(n));
  document.getElementById('modal-backdrop').classList.remove('hidden');
}
function closeModal() { document.getElementById('modal-backdrop').classList.add('hidden'); }

// ИГРА: СТАВКИ НА СПОРТ
function openSportsBet() {
  const h = el('div', '', '🏆 Ставки на спорт');
  h.style.cssText = 'font-size:18px; font-weight:700; margin-bottom:14px;';
  
  const btn1 = el('button', 'tg-btn', '⚽ Реал Мадрид - Барселона (х2)');
  btn1.style.marginBottom = '10px';
  btn1.onclick = () => makeBet('Реал - Барса', 2.0);

  const btn2 = el('button', 'tg-btn', '🎮 NAVI - FaZe (х1.8)');
  btn2.style.marginBottom = '10px';
  btn2.onclick = () => makeBet('NAVI - FaZe', 1.8);

  showModal([h, btn1, btn2]);
}

function makeBet(matchName, coefficient) {
  const amount = prompt(`Сколько Stars на "${matchName}"? (Коэф: ${coefficient})`);
  if (!amount || isNaN(amount) || Number(amount) <= 0) return;
  socket.emit('place_bet', { playerPhone: currentUser.phone, amount: Number(amount), match: matchName, coef: coefficient });
  closeModal();
}

// АДМИНКА
function openRoleModal() {
  const pass = prompt('Введите пароль администратора:');
  if (pass !== 'misha777') return toast('Неверный пароль');
  const target = prompt('Введите @username пользователя:');
  if (!target) return;
  const role = prompt('Введите роль (dev / admin / user):');
  if (!role) return;
  socket.emit('admin_set_role', { adminPass: pass, targetUsername: target, role: role });
}

function toggleMaintenanceMode() {
  const pass = prompt('Введите пароль администратора:');
  if (pass !== 'misha777') return toast('Неверный пароль');
  socket.emit('admin_toggle_maintenance', { adminPass: pass });
}

socket.on('maintenance_status', (isActive) => {
  if (isActive && currentUser && currentUser.role !== 'dev' && currentUser.role !== 'admin') {
    document.getElementById('maintenance-screen').classList.remove('hidden');
  } else {
    document.getElementById('maintenance-screen').classList.add('hidden');
  }
});

// Запуск
window.addEventListener('DOMContentLoaded', () => {
  let savedPhone = localStorage.getItem('missgram_phone');
  if (!savedPhone) {
    const match = document.cookie.match(new RegExp('(^| )missgram_phone=([^;]+)'));
    if (match) savedPhone = match[2];
  }
  if (savedPhone) socket.emit('auto_login', { phone: savedPhone });
});
</script>
</body>
</html>

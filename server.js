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
);


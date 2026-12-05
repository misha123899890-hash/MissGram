const express = require('express');
const http = require('http');
const path = require('path');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_SECRET = 'misha777';

mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('✅ MongoDB подключена!'))
  .catch(err => console.error('❌ Ошибка MongoDB:', err));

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
  stars: { type: Number, default: 500 },
  ton: { type: Number, default: 0 },
  gifts: { type: [giftItemSchema], default: [] }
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

const User = mongoose.model('User', userSchema);
const Chat = mongoose.model('Chat', chatSchema);
const Message = mongoose.model('Message', messageSchema);
  

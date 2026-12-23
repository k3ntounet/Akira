'use strict';
/**
 * Environnement de test : base MongoDB dédiée (jamais la base de production).
 * Par défaut : instance locale sans authentification sur le port 27018 → TEST_MONGODB_URI pour changer.
 */
const os = require('os');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27018/akira_test';
process.env.JWT_SECRET = 'test-secret-0123456789-0123456789-0123456789';
process.env.BCRYPT_ROUNDS = '10';
process.env.LOG_DIR = path.join(os.tmpdir(), 'akira-test-logs');
process.env.SYNC_ENABLED = 'false';

const mongoose = require('mongoose');
const request = require('supertest');
const { connectDB } = require('../server/config/db');
const { createApp } = require('../server/app');
const userService = require('../server/services/auth/user.service');
const settings = require('../server/services/settings/settings.service');

const STRONG = 'Akira!Test#2026x';

async function setup() {
  if (!/test/i.test(process.env.MONGODB_URI)) throw new Error('Refus : la base de test doit contenir "test" dans son nom');
  await connectDB();
  await mongoose.connection.db.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  settings.invalidate();
  return createApp();
}

async function teardown() {
  await mongoose.connection.db.dropDatabase();
  await mongoose.disconnect();
}

async function createUser(username, role, extra = {}) {
  return userService.create({ username, password: STRONG, role, mustChangePassword: false, ...extra });
}

/** Ouvre une session et retourne un agent supertest qui conserve le cookie. */
async function loginAgent(app, username, password = STRONG) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').send({ username, password });
  if (res.status !== 200) throw new Error(`login ${username} -> ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, token: res.body.token };
}

module.exports = { setup, teardown, createUser, loginAgent, STRONG, request };

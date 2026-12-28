import express from 'express';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { pool } from '../db/index.js';

const router = express.Router();
const derive = promisify(scrypt);
const hashPassword = async (password) => {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return 'scrypt-v1:' + salt + ':' + key.toString('hex');
};

async function matches(password, stored) {
  if (!stored || stored.startsWith('!') || /^password[0-9]*$/i.test(stored)) return false;
  if (!stored.startsWith('scrypt-v1:')) return password === stored;
  if (!/^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored)) return false;
  const [, salt, hex] = stored.split(':');
  const key = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(key, Buffer.from(hex, 'hex'));
}

// Contact details are private. Keep the public directory limited to display fields.
router.get('/', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, name, role FROM users ORDER BY id ASC');
    return res.json({ success: true, users: rows });
  } catch {
    return res.status(503).json({ success: false, error: 'Directory unavailable.' });
  }
});

router.post('/', async (req, res) => {
  const { name, email, password, role, phone, city, occupation, organization, mode = 'signin' } = req.body || {};
  if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password.trim() ||
      password.length > 1024 || !['signin', 'signup'].includes(mode)) {
    return res.status(400).json({ success: false, error: 'Provide an email, password and valid account action.' });
  }
  const normalizedEmail = email.trim().toLowerCase();
  const secret = password.trim();
  try {
    if (mode === 'signin') {
      const { rows } = await pool.query('SELECT id, name, email, password, role, phone, city, occupation, organization, created_at FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
      const account = rows[0];
      if (!account || !await matches(secret, account.password)) {
        return res.status(401).json({ success: false, error: 'Invalid email or password.' });
      }
      if (!account.password.startsWith('scrypt-v1:')) {
        const updated = await pool.query('UPDATE users SET password = $1 WHERE id = $2 AND password = $3', [await hashPassword(secret), account.id, account.password]);
        if (!updated.rowCount) return res.status(401).json({ success: false, error: 'Please sign in again.' });
      }
      delete account.password;
      return res.json({ success: true, user: account, message: 'Signed in.' });
    }
    if (!['tenant', 'landlord'].includes(role) || secret.length < 12 || /^password[0-9]*$/i.test(secret)) {
      return res.status(400).json({ success: false, error: 'Choose a tenant or landlord role and a unique password of at least 12 characters.' });
    }
    const clean = v => typeof v === 'string' ? v.trim() || null : null;
    const { rows } = await pool.query(
      'INSERT INTO users (name, email, password, role, phone, city, occupation, organization) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, name, email, role, phone, city, occupation, organization, created_at',
      [clean(name) || normalizedEmail.split('@')[0], normalizedEmail, await hashPassword(secret), role, clean(phone), clean(city), clean(occupation), clean(organization)]
    );
    return res.status(201).json({ success: true, user: rows[0], message: 'Account created.' });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ success: false, error: 'Account already exists. Please sign in.' });
    return res.status(503).json({ success: false, error: 'Account service unavailable. Please try again later.' });
  }
});

export default router;

import { rateLimit } from 'express-rate-limit';
import express from 'express';
import { pool } from '../db/index.js';
import { memoryStore } from '../db/memoryStore.js';

const router = express.Router();
const routeLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Retry in a minute.' },
});

// GET /api/users - List all registered users
router.get('/', routeLimit, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, role, phone, city, occupation, organization, created_at FROM users ORDER BY id ASC'
    );
    return res.json({ success: true, users: result.rows });
  } catch (err) {
    const safeUsers = memoryStore.users.map(u => {
      const copy = { ...u };
      delete copy.password;
      return copy;
    });
    return res.json({ success: true, users: safeUsers });
  }
});

// POST /api/users - Strict Sign In & Create Account with Password Authentication
router.post('/', routeLimit, async (req, res) => {
  const { name, email, password, role, phone, city, occupation, organization, mode = 'signin' } = req.body;

  if (typeof password !== 'string' || !password.trim() || password.trim().startsWith('!locked') || /^password[0-9]*$/i.test(password.trim()) || !['signin', 'signup'].includes(mode)) {
    return res.status(400).json({ success: false, error: 'Use a valid account action and a non-default password.' });
  }
  if (typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({ success: false, error: 'Email address is required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();

  try {
    const checkResult = await pool.query(
      'SELECT id, name, email, password, role, phone, city, occupation, organization, created_at FROM users WHERE LOWER(email) = $1',
      [normalizedEmail]
    );
    const existing = checkResult.rows[0];

    // 1. SIGN IN MODE
    if (mode === 'signin') {
      if (!existing) {
        return res.status(404).json({
          success: false,
          error: `Account not found: '${email}' is not registered in the database. Please check your email or switch to 'Create Account'.`,
        });
      }

      if (!existing.password || existing.password !== password.trim()) {
        return res.status(401).json({
          success: false,
          error: 'Invalid password. Please check your password and try again.',
        });
      }

      const userObj = { ...existing };
      delete userObj.password;
      return res.json({ success: true, user: userObj, message: 'Signed in successfully with password authentication.' });
    }

    // 2. CREATE ACCOUNT MODE
    if (existing) {
      return res.status(409).json({ success: false, error: 'Account already exists. Please sign in.' });
    }

    if (!role) {
      return res.status(400).json({ success: false, error: 'Account role (Tenant or Landlord) is required for registration.' });
    }

    const insertResult = await pool.query(
      `INSERT INTO users (name, email, password, role, phone, city, occupation, organization)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, name, email, role, phone, city, occupation, organization, created_at`,
      [
        name?.trim() || email.split('@')[0],
        normalizedEmail,
        password.trim(),
        role,
        phone?.trim() || null,
        city?.trim() || null,
        occupation?.trim() || null,
        organization?.trim() || null,
      ]
    );

    return res.status(201).json({
      success: true,
      user: insertResult.rows[0],
      message: 'New user account registered and saved to database.',
    });
  } catch (err) {
    // Graceful memoryStore fallback
    console.warn('[RoofProof DB] User operation falling back to memory store:', err.message);
    const existingMem = memoryStore.users.find(u => u.email.toLowerCase() === normalizedEmail);

    if (mode === 'signin') {
      if (!existingMem) {
        return res.status(404).json({
          success: false,
          error: `Account not found: '${email}' is not registered. Please switch to 'Create Account'.`,
        });
      }
      if (!existingMem.password || existingMem.password !== password.trim()) {
        return res.status(401).json({ success: false, error: 'Invalid password.' });
      }
      const userObj = { ...existingMem };
      delete userObj.password;
      return res.json({ success: true, user: userObj });
    }

    if (existingMem) {
      return res.status(409).json({ success: false, error: 'Account already exists. Please sign in.' });
    }

    const newUser = {
      id: Date.now(),
      name: name?.trim() || email.split('@')[0],
      email: normalizedEmail,
      password: password.trim(),
      role: role || 'tenant',
      phone: phone?.trim() || null,
      city: city?.trim() || null,
      occupation: occupation?.trim() || null,
      organization: organization?.trim() || null,
      created_at: new Date().toISOString(),
    };
    memoryStore.users.push(newUser);
    const userObj = { ...newUser };
    delete userObj.password;
    return res.status(201).json({ success: true, user: userObj });
  }
});

export default router;

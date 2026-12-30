// src/app/api/auth/signup/route.ts
import { NextResponse } from 'next/server';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import crypto from 'crypto';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('FATAL: JWT_SECRET environment variable is missing in production.');
}
const effectiveSecret = JWT_SECRET || 'your-super-secure-jwt-secret-key';

const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours (matches JWT expiresIn)

const globalForPg = global as unknown as { authPgPool?: Pool };
const pool =
  globalForPg.authPgPool ||
  new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true },
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPg.authPgPool = pool;
}

function slugifyTenantId(rawName: string): string {
  const base = rawName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `tenant_${base || 'coaching'}_${suffix}`;
}

export async function POST(req: Request) {
  let dbClient;

  try {
    const body = await req.json().catch(() => ({}));
    const rawEmail = body.email ?? body.identifier;
    const { name, password, role, coachingName, organizationName, tenantId } = body;

    if (!name || !rawEmail || !password) {
      return NextResponse.json(
        { success: false, message: 'Name, email, and password parameters are strictly required.' },
        { status: 400 }
      );
    }

    const cleanEmail = String(rawEmail).trim().toLowerCase();
    const cleanName = String(name).trim();
    const requestedTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
    const coachingTitle = String(coachingName ?? organizationName ?? '').trim();

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return NextResponse.json(
        { success: false, message: 'Invalid email format provided.' },
        { status: 400 }
      );
    }

    if (String(password).length < 6) {
      return NextResponse.json(
        { success: false, message: 'Password must be at least 6 characters long.' },
        { status: 400 }
      );
    }

    const allowedRoles = ['student', 'coordinator', 'teacher', 'admin'];
    const assignedRole = allowedRoles.includes(role) ? role : 'admin';

    let hashedPassword: string;
    try {
      hashedPassword = await argon2.hash(String(password));
    } catch (hashErr) {
      console.error('Argon2 hashing error during signup:', hashErr);
      return NextResponse.json(
        { success: false, message: 'Internal security processing error.' },
        { status: 500 }
      );
    }

    dbClient = await pool.connect();
    await dbClient.query('BEGIN');

    const existingResult = await dbClient.query(
      'SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1',
      [cleanEmail]
    );

    if (existingResult.rows.length > 0) {
      await dbClient.query('ROLLBACK');
      return NextResponse.json(
        { success: false, message: 'User with this email already exists.' },
        { status: 409 }
      );
    }

    let resolvedTenantId = requestedTenantId;

    if (resolvedTenantId) {
      // If joining an existing coaching tenant, verify it exists (when tenants table is present)
      const tenantCheck = await dbClient.query(
        'SELECT id, is_active FROM tenants WHERE id = $1 LIMIT 1',
        [resolvedTenantId]
      );
      if (tenantCheck.rows.length === 0) {
        await dbClient.query('ROLLBACK');
        return NextResponse.json(
          { success: false, message: 'Specified coaching organization was not found.' },
          { status: 404 }
        );
      }
      if (tenantCheck.rows[0].is_active === false) {
        await dbClient.query('ROLLBACK');
        return NextResponse.json(
          { success: false, message: 'Specified coaching organization is inactive.' },
          { status: 403 }
        );
      }
    } else {
      // Create a new coaching tenant for self-serve institute signups
      resolvedTenantId = slugifyTenantId(coachingTitle || cleanName);
      const displayTenantName = coachingTitle || `${cleanName} Coaching`;

      await dbClient.query(
        `INSERT INTO tenants (id, name, plan, monthly_ai_quota, is_active)
         VALUES ($1, $2, 'starter', 500, TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [resolvedTenantId, displayTenantName]
      );
    }

    const userId = crypto.randomUUID();
    const insertResult = await dbClient.query(
      `INSERT INTO users (id, tenant_id, name, email, password, role, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
       RETURNING id, tenant_id, name, email, role`,
      [userId, resolvedTenantId, cleanName, cleanEmail, hashedPassword, assignedRole]
    );

    await dbClient.query('COMMIT');

    const newUser = insertResult.rows[0];
    const tenantStr = String(newUser.tenant_id);

    const tokenPayload = {
      userId: newUser.id,
      id: newUser.id,
      email: newUser.email,
      role: newUser.role,
      tenantId: tenantStr,
    };

    const token = jwt.sign(tokenPayload, effectiveSecret, { expiresIn: '12h' });

    const response = NextResponse.json(
      {
        success: true,
        message: 'Account created successfully.',
        expiresInSeconds: SESSION_TTL_SECONDS,
        tenantId: tenantStr,
        user: {
          id: newUser.id,
          name: newUser.name,
          email: newUser.email,
          role: newUser.role,
          tenantId: tenantStr,
        },
      },
      { status: 201 }
    );

    // Store JWT in HttpOnly cookie so XSS scripts cannot read it
    response.cookies.set('examvia_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });

    return response;
  } catch (error: any) {
    if (dbClient) {
      try {
        await dbClient.query('ROLLBACK');
      } catch {}
    }
    console.error('Signup route server error:', error?.message);
    return NextResponse.json(
      { success: false, message: 'Internal server error during registration.' },
      { status: 500 }
    );
  } finally {
    if (dbClient) dbClient.release();
  }
}

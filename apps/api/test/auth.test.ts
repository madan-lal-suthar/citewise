import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, resetDb, signUp } from './helpers.js';

beforeAll(resetDb);

describe('auth', () => {
  it('signs up, sets an httpOnly SameSite cookie and returns the user', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'Alice@Example.test', password: 'correct horse battery' });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('alice@example.test');
    expect(res.body.user).not.toHaveProperty('passwordHash');
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/cw_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('rejects a duplicate email (case-insensitive)', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'ALICE@example.test', password: 'correct horse battery' });
    expect(res.status).toBe(409);
  });

  it('validates input', async () => {
    const res = await request(app).post('/api/auth/signup').send({ email: 'nope', password: 'short' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('short'); // never echo submitted values
  });

  it('logs in with the right password only', async () => {
    const bad = await request(app).post('/api/auth/login').send({ email: 'alice@example.test', password: 'wrong password!!' });
    expect(bad.status).toBe(401);
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.test', password: 'wrong password!!' });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.message).toBe(bad.body.error.message); // no account enumeration via login

    const agent = request.agent(app);
    const ok = await agent.post('/api/auth/login').send({ email: 'alice@example.test', password: 'correct horse battery' });
    expect(ok.status).toBe(200);
    const me = await agent.get('/api/auth/me');
    expect(me.body.user.email).toBe('alice@example.test');
  });

  it('requires a session for /me and revokes it on logout', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Cookie', 'cw_session=forged')).status).toBe(401);

    const { agent } = await signUp();
    expect((await agent.get('/api/auth/me')).status).toBe(200);
    expect((await agent.post('/api/auth/logout')).status).toBe(204);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });
});

import type { FastifyInstance, FastifyReply } from 'fastify';
import { User } from '../models/User.js';
import bcrypt from 'bcryptjs';
import { signAuthToken } from '../utils/security.js';

export async function authRoute(fastify: FastifyInstance) {
  fastify.post('/api/auth/signup', async (req: any, reply: FastifyReply) => {
    const { name, email, password } = req.body || {};
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail || !password) return reply.code(400).send({ error: 'Email and password required' });

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) return reply.code(400).send({ error: 'User already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = new User({
      name: typeof name === 'string' ? name.trim() : '',
      email: normalizedEmail,
      password: hashedPassword,
    });
    await user.save();

    const userPayload = { id: String(user._id), email: user.email, name: user.name || normalizedEmail.split('@')[0] };
    const token = signAuthToken(userPayload);
    return reply.send({ success: true, token, user: userPayload });
  });

  fastify.post('/api/auth/login', async (req: any, reply: FastifyReply) => {
    const { email, password } = req.body || {};
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail || !password) return reply.code(400).send({ error: 'Email and password required' });

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) return reply.code(401).send({ error: 'Invalid credentials' });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return reply.code(401).send({ error: 'Invalid credentials' });

    const userPayload = { id: String(user._id), email: user.email, name: (user as any).name || user.email.split('@')[0] };
    const token = signAuthToken(userPayload);
    return reply.send({ success: true, token, user: userPayload });
  });
}

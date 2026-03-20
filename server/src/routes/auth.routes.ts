import { Router, Request, Response } from 'express';
import { signAuthToken } from '../auth/jwt';
import { ApiResponse } from '../types';

const router = Router();

/**
 * POST /api/v1/auth/login
 * Body: { username, password } — validated against env (no database).
 */
router.post('/login', (req: Request, res: Response) => {
  const username = typeof req.body?.username === 'string' ? req.body.username : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  const expectedUser = process.env.ADMIN_USERNAME ?? 'admin';
  const expectedPass = process.env.ADMIN_PASSWORD ?? 'admin@123';

  if (username === expectedUser && password === expectedPass) {
    const token = signAuthToken(username);
    res.json({
      success: true,
      data: { token },
    } as ApiResponse<{ token: string }>);
    return;
  }

  res.status(401).json({
    success: false,
    error: 'Invalid credentials',
  } as ApiResponse);
});

export default router;

import jwt from 'jsonwebtoken';

export const JWT_SECRET =
  process.env.JWT_SECRET || 'calliq-dev-jwt-secret-change-in-production';

export function signAuthToken(username: string): string {
  return jwt.sign({ sub: username }, JWT_SECRET, { expiresIn: '7d' });
}

export function verifyAuthToken(token: string): jwt.JwtPayload {
  return jwt.verify(token, JWT_SECRET) as jwt.JwtPayload;
}

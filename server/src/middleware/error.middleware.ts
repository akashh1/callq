import { Request, Response, NextFunction } from 'express';
import { ApiResponse } from '../types';

/**
 * Centralized error handling middleware
 */
export function errorHandler(
  err: Error | unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  console.error('Error:', err);

  const isDevelopment = process.env.NODE_ENV === 'development';
  const message = err instanceof Error ? err.message : 'Internal server error';
  const stack = err instanceof Error && isDevelopment ? err.stack : undefined;

  const response: ApiResponse = {
    success: false,
    error: message,
  };

  // Don't send stack traces in production
  if (stack && isDevelopment) {
    (response as any).stack = stack;
  }

  res.status(500).json(response);
}

/**
 * 404 handler for unknown routes
 */
export function notFoundHandler(req: Request, res: Response): void {
  const response: ApiResponse = {
    success: false,
    error: `Route ${req.method} ${req.path} not found`,
  };
  res.status(404).json(response);
}

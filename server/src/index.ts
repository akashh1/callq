import './load-env';
import express from 'express';
import cors from 'cors';
import path from 'path';
import callsRoutes from './routes/calls.routes';
import dashboardRoutes from './routes/dashboard.routes';
import authRoutes from './routes/auth.routes';
import { authenticate } from './middleware/auth.middleware';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';

const app = express();
const PORT = process.env.PORT || 3000;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:4200';

// CORS configuration
app.use(
  cors({
    origin: process.env.NODE_ENV === 'production' ? CLIENT_URL : ['http://localhost:4200', CLIENT_URL],
    credentials: true,
  })
);

// Body parsing middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve uploaded audio files
const uploadDir = process.env.UPLOAD_DIR || './uploads';
app.use('/uploads', express.static(path.resolve(uploadDir)));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API routes (auth is public; rest require JWT)
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/calls', authenticate, callsRoutes);
app.use('/api/v1/dashboard', authenticate, dashboardRoutes);

// 404 handler
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

// Start server
app.listen(PORT, () => {
  console.log(`🚀 CallIQ API server running on port ${PORT}`);
  console.log(`📁 Upload directory: ${path.resolve(uploadDir)}`);
  console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
});

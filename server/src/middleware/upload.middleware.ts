import multer from 'multer';
import path from 'path';
import fs from 'fs';

/**
 * Configure multer for audio file uploads
 */
const uploadDir = process.env.UPLOAD_DIR || './uploads';
const maxFileSizeMB = parseInt(process.env.MAX_FILE_SIZE_MB || '100', 10);
const maxFileSizeBytes = maxFileSizeMB * 1024 * 1024;

// Ensure upload directory exists
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // Generate unique filename with timestamp
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const ext = path.extname(file.originalname);
    cb(null, `call-${uniqueSuffix}${ext}`);
  },
});

const allowedMimes = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/x-m4a',
  'audio/webm',
  'video/mp4',
]);

/** Extension fallback when client sends wrong or empty MIME (e.g. curl on Windows) */
const allowedExtensions = new Set(['.mp3', '.wav', '.mp4', '.m4a', '.webm']);

const fileFilter = (req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const ext = path.extname(file.originalname).toLowerCase();
  const extOk = allowedExtensions.has(ext);
  const mime = file.mimetype || '';

  if (allowedMimes.has(mime)) {
    cb(null, true);
    return;
  }
  // curl / CLI often sends octet-stream or empty MIME even for valid audio files
  if (extOk && (mime === 'application/octet-stream' || mime === '')) {
    cb(null, true);
    return;
  }

  cb(
    new Error(
      `Invalid file type (${mime || 'unknown'}). Allowed extensions: ${[...allowedExtensions].join(', ')}`
    )
  );
};

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: maxFileSizeBytes,
  },
});

/**
 * Multer error handler middleware
 */
export function handleUploadError(
  err: Error | unknown,
  req: any,
  res: any,
  next: any
): void {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({
        success: false,
        error: `File size exceeds maximum allowed size of ${maxFileSizeMB}MB`,
      });
      return;
    }
    res.status(400).json({
      success: false,
      error: `Upload error: ${err.message}`,
    });
    return;
  }

  if (err instanceof Error) {
    res.status(400).json({
      success: false,
      error: err.message,
    });
    return;
  }

  next(err);
}

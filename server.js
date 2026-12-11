require('dotenv').config();
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const { google } = require('googleapis');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key-change-in-production';
const JWT_EXPIRES_IN = '7d';

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
}));
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
}));
app.use(express.json());
app.use(cookieParser());

// Rate limiting
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // limit each IP to 10 requests per windowMs
  message: { error: 'Too many login attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { error: 'Too many requests, please try again later' },
});

app.use('/api/auth', authLimiter);
app.use('/api', apiLimiter);

// In-memory user store (replace with database in production)
const users = new Map();

// Google Sheets setup
let sheets = null;
let auth = null;

async function initializeGoogleSheets() {
  try {
    if (!process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
      console.warn('Google Sheets not configured - GOOGLE_SERVICE_ACCOUNT_KEY missing');
      return false;
    }

    const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);

    auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });

    sheets = google.sheets({ version: 'v4', auth });

    // Verify connection
    await sheets.spreadsheets.get({
      spreadsheetId: process.env.GOOGLE_SHEETS_ID,
    });

    console.log('Google Sheets connected successfully');
    return true;
  } catch (error) {
    console.error('Google Sheets initialization failed:', error.message);
    return false;
  }
}

// Initialize or get user's column in the sheet
async function getOrCreateUserColumn(username) {
  if (!sheets) return null;

  try {
    const spreadsheetId = process.env.GOOGLE_SHEETS_ID;

    // Get current headers
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: 'A1:Z1',
    });

    const headers = response.data.values?.[0] || [];
    let userColIndex = headers.indexOf(username);

    if (userColIndex === -1) {
      // Add new column for user
      userColIndex = headers.length;
      const newHeaders = [...headers, username];

      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: 'A1',
        valueInputOption: 'RAW',
        requestBody: {
          values: [newHeaders],
        },
      });
      console.log(`Created new column for user: ${username}`);
    }

    return String.fromCharCode(65 + userColIndex); // Convert to column letter (A, B, C...)
  } catch (error) {
    console.error('Error getting/creating user column:', error);
    return null;
  }
}

// Find next empty row for a user's column
async function findNextEmptyRow(username, columnLetter) {
  if (!sheets) return null;

  try {
    const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
    const range = `${columnLetter}:${columnLetter}`;

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range,
    });

    const values = response.data.values || [];
    return values.length + 1; // Next empty row (1-indexed)
  } catch (error) {
    console.error('Error finding next empty row:', error);
    return null;
  }
}

// Write clock in/out to Google Sheets
async function writeToSheets(username, action, timestamp) {
  if (!sheets) return { success: false, error: 'Google Sheets not configured' };

  try {
    const columnLetter = await getOrCreateUserColumn(username);
    if (!columnLetter) return { success: false, error: 'Failed to get user column' };

    const row = await findNextEmptyRow(username, columnLetter);
    if (!row) return { success: false, error: 'Failed to find next row' };

    const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
    const range = `${columnLetter}${row}`;

    const dateStr = new Date(timestamp).toLocaleDateString();
    const timeStr = new Date(timestamp).toLocaleTimeString();
    const value = `${action} - ${dateStr} ${timeStr}`;

    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: 'RAW',
      requestBody: {
        values: [[value]],
      },
    });

    return { success: true, row, value };
  } catch (error) {
    console.error('Error writing to sheets:', error);
    return { success: false, error: error.message };
  }
}

// Authentication middleware
function authenticateToken(req, res, next) {
  const token = req.cookies.token;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
}

// Routes
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    if (username.length < 3 || username.length > 50) {
      return res.status(400).json({ error: 'Username must be 3-50 characters' });
    }

    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    // Check if user exists
    if (users.has(username.toLowerCase())) {
      return res.status(409).json({ error: 'Username already exists' });
    }

    // Hash password
    const saltRounds = 12;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Store user
    users.set(username.toLowerCase(), {
      username: username.toLowerCase(),
      password: hashedPassword,
      createdAt: new Date().toISOString(),
    });

    // Create JWT token
    const token = jwt.sign(
      { username: username.toLowerCase() },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    // Set secure cookie
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    // Initialize user column in Google Sheets
    await getOrCreateUserColumn(username.toLowerCase());

    res.status(201).json({
      message: 'Account created successfully',
      user: { username: username.toLowerCase() },
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Server error during registration' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const user = users.get(username.toLowerCase());

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const validPassword = await bcrypt.compare(password, user.password);

    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Create JWT token
    const token = jwt.sign(
      { username: user.username },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    // Set secure cookie
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    res.json({
      message: 'Login successful',
      user: { username: user.username },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Server error during login' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  });
  res.json({ message: 'Logged out successfully' });
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  res.json({ user: { username: req.user.username } });
});

// Clock in/out routes
app.post('/api/clock/in', authenticateToken, async (req, res) => {
  try {
    const username = req.user.username;
    const timestamp = new Date().toISOString();

    const result = await writeToSheets(username, 'CLOCK IN', timestamp);

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Failed to clock in' });
    }

    res.json({
      message: 'Clocked in successfully',
      timestamp,
      action: 'CLOCK IN',
    });
  } catch (error) {
    console.error('Clock in error:', error);
    res.status(500).json({ error: 'Server error during clock in' });
  }
});

app.post('/api/clock/out', authenticateToken, async (req, res) => {
  try {
    const username = req.user.username;
    const timestamp = new Date().toISOString();

    const result = await writeToSheets(username, 'CLOCK OUT', timestamp);

    if (!result.success) {
      return res.status(500).json({ error: result.error || 'Failed to clock out' });
    }

    res.json({
      message: 'Clocked out successfully',
      timestamp,
      action: 'CLOCK OUT',
    });
  } catch (error) {
    console.error('Clock out error:', error);
    res.status(500).json({ error: 'Server error during clock out' });
  }
});

// Get user's clock history from sheets
app.get('/api/clock/history', authenticateToken, async (req, res) => {
  try {
    if (!sheets) {
      return res.status(503).json({ error: 'Google Sheets not configured' });
    }

    const username = req.user.username;
    const columnLetter = await getOrCreateUserColumn(username);

    if (!columnLetter) {
      return res.status(500).json({ error: 'Failed to get user column' });
    }

    const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
    const range = `${columnLetter}:${columnLetter}`;

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range,
    });

    const values = response.data.values || [];
    const history = values
      .slice(1) // Skip header
      .filter(v => v[0])
      .map((v, i) => ({
        id: i + 1,
        entry: v[0],
      }));

    res.json({ history });
  } catch (error) {
    console.error('History error:', error);
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});

// Serve static files in production
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });
}

// Initialize and start server
async function startServer() {
  await initializeGoogleSheets();

  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  });
}

startServer().catch(console.error);
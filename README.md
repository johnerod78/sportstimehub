# Clock In/Out System

A secure employee time tracking system with Google Sheets integration. Each employee gets their own column in a shared Google Sheet for clock in/out records.

## Features

- **Secure Authentication**: bcrypt password hashing, JWT tokens, HttpOnly cookies
- **Google Sheets Integration**: Automatic column creation per user, real-time sync
- **No Employee IDs**: Simple username/password authentication
- **Responsive UI**: Works on desktop and mobile
- **Production Ready**: Helmet security, rate limiting, CORS protection

## Quick Start

### 1. Clone and Install

```bash
git clone <your-repo-url>
cd clock-in-out-system
npm install
```

### 2. Configure Environment

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

Required variables:
- `JWT_SECRET` - Generate with: `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`
- `GOOGLE_SERVICE_ACCOUNT_KEY` - See Google Sheets Setup below
- `GOOGLE_SHEETS_ID` - From your Google Sheet URL

### 3. Google Sheets Setup

1. **Create Google Cloud Project**
   - Go to [Google Cloud Console](https://console.cloud.google.com/)
   - Create a new project or select existing

2. **Enable Google Sheets API**
   - Navigate to APIs & Services > Library
   - Search "Google Sheets API" and enable it

3. **Create Service Account**
   - Go to IAM & Admin > Service Accounts
   - Create Service Account > Name it > Grant "Editor" role > Done
   - Click the service account > Keys > Add Key > Create New Key > JSON
   - Save the downloaded JSON file

4. **Create Google Sheet**
   - Create a new [Google Sheet](https://sheets.new)
   - Copy the Spreadsheet ID from URL: `https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit`

5. **Share Sheet with Service Account**
   - Open your sheet > Share
   - Add the service account email (from JSON: `client_email`)
   - Give "Editor" access

6. **Configure Environment**
   - Copy the ENTIRE JSON content from the service account key
   - Paste as single line in `.env` (newlines become `\n`):
   ```env
   GOOGLE_SERVICE_ACCOUNT_KEY={"type":"service_account","project_id":"...","private_key":"-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n",...}
   GOOGLE_SHEETS_ID=your-spreadsheet-id-here
   ```

### 4. Run Locally

```bash
npm run dev
```

Open http://localhost:3000

## Deployment to GitHub

### Manual Deployment (Recommended)

1. **Push to GitHub**
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/clock-in-out-system.git
   git push -u origin main
   ```

2. **Configure GitHub Secrets**
   Go to your repo > Settings > Secrets and variables > Actions > New repository secret:

   | Secret Name | Value |
   |-------------|-------|
   | `FRONTEND_URL` | Your production URL (e.g., `https://yourdomain.com`) |
   | `JWT_SECRET` | Your secure JWT secret (64+ chars) |
   | `GOOGLE_SERVICE_ACCOUNT_KEY` | Full JSON from service account |
   | `GOOGLE_SHEETS_ID` | Your spreadsheet ID |
   | `SERVER_HOST` | Your server IP/hostname |
   | `SERVER_USER` | SSH username (e.g., `ubuntu`) |
   | `SERVER_SSH_KEY` | Private SSH key for server access |
   | `SERVER_PORT` | SSH port (usually `22`) |

3. **Server Setup** (Ubuntu/Debian)
   ```bash
   # On your server
   sudo apt update && sudo apt install -y nodejs npm pm2 nginx
   cd /opt
   sudo git clone https://github.com/YOUR_USERNAME/clock-in-out-system.git
   sudo chown -R $USER:$USER clock-in-out
   cd clock-in-out
   npm ci --production
   pm2 start server.js --name clock-in-out
   pm2 startup
   pm2 save
   ```

4. **Configure Nginx** (Reverse Proxy)
   ```nginx
   server {
       listen 80;
       server_name yourdomain.com;

       location / {
           proxy_pass http://localhost:3000;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection 'upgrade';
           proxy_set_header Host $host;
           proxy_cache_bypass $http_upgrade;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       }
   }
   ```

5. **Enable HTTPS** (Let's Encrypt)
   ```bash
   sudo certbot --nginx -d yourdomain.com
   ```

6. **Trigger Deployment**
   - Go to Actions tab in GitHub
   - Click "Deploy to Production" > Run workflow

### Alternative: Deploy to Render/Railway/Fly.io

These platforms support Node.js with environment variables:

1. Connect your GitHub repo
2. Add all environment variables from `.env`
3. Set build command: `npm ci --production`
4. Set start command: `npm start`
4. Deploy!

## How It Works

### Data Structure in Google Sheets

| | A (Header) | B (User1) | C (User2) | D (User3) |
|---|---|---|---|---|
| 1 | Timestamp | user1 | user2 | user3 |
| 2 | | CLOCK IN - 12/11/2024 09:00:00 | CLOCK IN - 12/11/2024 09:05:00 | |
| 3 | | CLOCK OUT - 12/11/2024 17:00:00 | | |
| 4 | | CLOCK IN - 12/12/2024 09:00:00 | CLOCK OUT - 12/11/2024 17:30:00 | CLOCK IN - 12/12/2024 08:55:00 |

- Each user gets their own column automatically
- New users create new columns on first clock in
- Header row (row 1) contains usernames
- Data starts from row 2

### Security Features

- **Password Hashing**: bcrypt with 12 rounds
- **JWT Tokens**: 7-day expiry, stored in HttpOnly cookies
- **Rate Limiting**: 10 auth requests per 15 min, 100 API requests per 15 min
- **Helmet.js**: Security headers (CSP, HSTS, etc.)
- **CORS**: Restricted to configured frontend URL
- **Input Validation**: Server-side validation on all endpoints

## API Endpoints

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| POST | `/api/auth/register` | Create account | No |
| POST | `/api/auth/login` | Login | No |
| POST | `/api/auth/logout` | Logout | Yes |
| GET | `/api/auth/me` | Get current user | Yes |
| POST | `/api/clock/in` | Clock in | Yes |
| POST | `/api/clock/out` | Clock out | Yes |
| GET | `/api/clock/history` | Get clock history | Yes |

## Project Structure

```
clock-in-out-system/
├── public/
│   └── index.html          # Frontend (single-page app)
├── server.js               # Backend (Express + Google Sheets)
├── package.json
├── .env.example            # Environment template
├── .github/
│   └── workflows/
│       └── deploy.yml      # GitHub Actions deployment
└── README.md
```

## Troubleshooting

### Google Sheets Not Connecting
- Verify service account has Editor access to the sheet
- Check `GOOGLE_SERVICE_ACCOUNT_KEY` is valid JSON (single line)
- Verify `GOOGLE_SHEETS_ID` is correct
- Check server logs for detailed errors

### Cookies Not Working in Production
- Ensure `NODE_ENV=production` is set
- Verify `FRONTEND_URL` matches your domain exactly
- Check HTTPS is enabled (required for secure cookies)

### CORS Errors
- Verify `FRONTEND_URL` in `.env` matches your frontend URL
- No trailing slashes in the URL

## License

MIT
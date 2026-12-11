import 'dotenv/config';
import http from 'node:http';
import cron from 'node-cron';

const port = Number(process.env.PORT ?? 3000);
let running = false;

async function runOnce(): Promise<void> {
  if (running) {
    console.warn('Automation already running; skipping overlapping run.');
    return;
  }
  running = true;
  try {
    // Load the automation only when it is invoked. This keeps /health available
    // while deployment secrets are being configured in the hosting environment.
    const [{ runWeeklyAutomation }] = await Promise.all([import('./cron.js')]);
    await runWeeklyAutomation();
  } finally {
    running = false;
  }
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'social-proof-saas' }));
    return;
  }

  if (req.url === '/ready' && req.method === 'GET') {
    const required = [
      'SUPABASE_URL',
      'SUPABASE_SERVICE_ROLE_KEY',
      'OPENAI_API_KEY',
      'BANNERBEAR_API_KEY',
      'BANNERBEAR_TEMPLATE_ID',
      'CRON_SECRET'
    ];
    const missing = required.filter((name) => !process.env[name]);
    res.writeHead(missing.length ? 503 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      ready: missing.length === 0,
      missing
    }));
    return;
  }

  if (req.url === '/api/cron' && (req.method === 'GET' || req.method === 'POST')) {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    try {
      await runOnce();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
    } catch (error) {
      console.error(error);
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Automation failed' }));
    }
    return;
  }

  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

// Every Monday at 08:00 UTC. Railway keeps this service running.
cron.schedule('0 8 * * 1', () => {
  void runOnce().catch((error) => console.error('Scheduled automation failed:', error));
}, { timezone: 'UTC' });

server.listen(port, '0.0.0.0', () => {
  console.log(`Social Proof SaaS listening on port ${port}`);
});

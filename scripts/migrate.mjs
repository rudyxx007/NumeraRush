#!/usr/bin/env node
/**
 * Apply infra/supabase/*.sql to a live project through the Supabase Management
 * API. Every file is written to be re-runnable (CREATE ... IF NOT EXISTS), so
 * this is safe to run on every deploy.
 *
 * Needs:
 *   SUPABASE_ACCESS_TOKEN  personal access token (Account -> Access Tokens)
 *   SUPABASE_PROJECT_REF   project ref, or SUPABASE_URL to read it from
 *
 * Usage: pnpm migrate
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const token = process.env.SUPABASE_ACCESS_TOKEN;
const projectRef =
  process.env.SUPABASE_PROJECT_REF ||
  (process.env.SUPABASE_URL ?? '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];

if (!token || !projectRef) {
  console.error(
    '[migrate] Set SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF (or SUPABASE_URL), then run again.',
  );
  process.exit(1);
}

const dir = 'infra/supabase';
const files = readdirSync(dir)
  .filter((file) => file.endsWith('.sql'))
  .sort();

if (files.length === 0) {
  console.error(`[migrate] no .sql files in ${dir}`);
  process.exit(1);
}

for (const file of files) {
  const query = readFileSync(join(dir, file), 'utf8');
  process.stdout.write(`[migrate] ${file} ... `);
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${projectRef}/database/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
    },
  );

  if (!response.ok) {
    const detail = await response.text();
    console.error(`failed (HTTP ${response.status})`);
    console.error(detail);
    process.exit(1);
  }
  console.log('ok');
}

console.log('[migrate] all migrations applied');

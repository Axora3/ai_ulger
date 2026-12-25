/**
 * Secret scan: npm run audit:secrets
 * Git-ийн tracked + untracked (ignore-логдоогүй) файлуудыг уншиж, танигдсан secret/TOTP/private key загваруудыг хайна.
 * Seed/жишээ нүүц үгс (.env.example, docs, тест) нь тодорхой "жишээ" тэмдэглэгээтэй тул зөвшөөрөгдөнө.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

type Rule = { name: string; re: RegExp; allow?: RegExp };

const RULES: Rule[] = [
  { name: "private-key-block", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: "slack-token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "openai-like-key", re: /\bsk-[A-Za-z0-9_-]{32,}\b/ },
  { name: "resend-key", re: /\bre_[A-Za-z0-9]{20,}\b/ },
  { name: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "db-url-with-password", re: /postgres(?:ql)?:\/\/[^\s:'"`]+:[^\s@'"`]+@[^\s'"`]+/ },
  { name: "assigned-secret", re: /\b(?:PLAYBACK_SIGNING_SECRET|APP_ENCRYPTION_KEY|R2_SECRET_ACCESS_KEY|EMAIL_API_KEY|SMS_API_KEY|DATABASE_URL)\s*=\s*(?!your-|replace|example|<|changeme|\.\.\.|$)[^\s#]{8,}/, allow: /^\.env\.example$/ },
  { name: "hardcoded-totp-secret", re: /\b(?:totpSecret|totp_secret|TOTP_SECRET|APP_ENCRYPTION_KEY)\s*[:=]\s*["'][A-Za-z0-9+/=]{16,}["']/, allow: /(?:tests\/|\.test\.ts$)/ },
];

const SKIP_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".ico", ".mp4", ".ts", ".m3u8", ".woff2", ".woff", ".gz", ".xlsx", ".zip", ".lock"]);
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "data", "backups", "coverage", "test-results", "playwright-report", "screenshots", ".e2e-data"]);
const SKIP_FILES = new Set(["package-lock.json", "scripts/secret-scan.ts"]);

function listFiles(): string[] {
  try {
    const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return out.split("\0").filter(Boolean);
  } catch {
    // Git repo биш бол директориор гүйлгэнэ.
    const acc: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name)); }
        else acc.push(path.relative(process.cwd(), path.join(dir, e.name)).split(path.sep).join("/"));
      }
    };
    walk(process.cwd());
    return acc;
  }
}

function main() {
  const files = listFiles();
  const findings: { file: string; line: number; rule: string; preview: string }[] = [];
  let scanned = 0;
  for (const rel of files) {
    const ext = path.extname(rel).toLowerCase();
    if (SKIP_EXT.has(ext) || SKIP_FILES.has(rel)) continue;
    const base = path.basename(rel);
    if (base.startsWith(".env") && base !== ".env.example") {
      findings.push({ file: rel, line: 0, rule: "env-file-present", preview: "Environment file should never be committed" });
      continue;
    }
    const full = path.join(process.cwd(), rel);
    let buf: Buffer;
    try { buf = fs.readFileSync(full); } catch { continue; }
    if (buf.length > 2 * 1024 * 1024 || buf.includes(0)) continue;
    const text = buf.toString("utf8");
    scanned++;
    const lines = text.split(/\r?\n/);
    for (const rule of RULES) {
      if (rule.allow && rule.allow.test(rel)) continue;
      lines.forEach((line, idx) => {
        if (line.length > 4000) return;
        if (rule.re.test(line)) {
          const preview = line.trim().replace(/([A-Za-z0-9_\-+/=]{12,})/g, (m) => m.slice(0, 4) + "…" + m.slice(-2));
          findings.push({ file: rel, line: idx + 1, rule: rule.name, preview: preview.slice(0, 160) });
        }
      });
    }
  }
  console.log(`[secret-scan] scanned ${scanned} text files from ${files.length} candidate paths`);
  if (findings.length === 0) {
    console.log("[secret-scan] no secrets detected");
    return;
  }
  for (const f of findings) console.error(`[secret-scan] ${f.rule}: ${f.file}:${f.line} — ${f.preview}`);
  console.error(`[secret-scan] FAILED: ${findings.length} finding(s)`);
  process.exit(1);
}

main();

#!/usr/bin/env node
// 자동 발행 글이 MDX 컴파일에 실패하면 main에 들어가기 전에 걸러 낸다.
// 깨진 글 1편이 Vercel 빌드 전체를 막는 일(2026-11-26~)을 막기 위한 검사.
//
// 사용:
//   node scripts/check_mdx.mjs                       # content/posts 전체 검사
//   node scripts/check_mdx.mjs a.mdx b.mdx           # 지정한 파일만
//   node scripts/check_mdx.mjs --changed             # git 기준 새로 생기거나 바뀐 글만
//   node scripts/check_mdx.mjs --changed --quarantine  # 실패한 글을 content/quarantine/ 으로 옮김
//
// 사이트(app/[locale]/posts/[slug]/page.tsx)와 같은 remark-gfm 설정으로 컴파일한다.
// 종료 코드: 실패 글이 있으면 1 (--quarantine이면 옮긴 뒤에도 1 — 알림용), 없으면 0.
import { compile } from "@mdx-js/mdx";
import matter from "gray-matter";
import remarkGfm from "remark-gfm";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const POSTS = path.join(ROOT, "content", "posts");
const QUARANTINE = path.join(ROOT, "content", "quarantine");

function changedFiles() {
  // 추적 안 된 새 글 + 커밋 안 된 수정 글 (자동 발행 직후 상태)
  const out = execFileSync("git", ["status", "--porcelain", "--untracked-files=all", "--", "content/posts"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return out
    .split("\n")
    .filter((l) => l.trim() && !l.startsWith(" D") && !l.startsWith("D "))
    .map((l) => l.slice(3).trim().replace(/^"|"$/g, ""))
    .filter((f) => f.endsWith(".mdx"))
    .map((f) => path.join(ROOT, f));
}

async function check(file) {
  const { content } = matter(readFileSync(file, "utf8"));
  try {
    await compile(content, { remarkPlugins: [[remarkGfm, { singleTilde: false }]] });
    return null;
  } catch (e) {
    const where = e.place?.line ? `본문 ${e.place.line}행` : e.line ? `본문 ${e.line}행` : "위치 모름";
    return `${where}: ${String(e.reason || e.message).split("\n")[0]}`;
  }
}

const args = process.argv.slice(2);
const quarantine = args.includes("--quarantine");
let files = args.filter((a) => !a.startsWith("--")).map((f) => path.resolve(f));
if (args.includes("--changed")) files = changedFiles();
else if (files.length === 0)
  files = readdirSync(POSTS)
    .filter((f) => f.endsWith(".mdx"))
    .sort()
    .map((f) => path.join(POSTS, f));

let failed = 0;
for (const file of files) {
  if (!existsSync(file)) continue;
  const err = await check(file);
  if (!err) continue;
  failed++;
  const rel = path.relative(ROOT, file);
  console.error(`MDX 오류 ${rel} — ${err}`);
  if (quarantine) {
    mkdirSync(QUARANTINE, { recursive: true });
    renameSync(file, path.join(QUARANTINE, path.basename(file)));
    console.error(`  → content/quarantine/ 로 옮김 (사이트 빌드에서 빠짐, 고친 뒤 content/posts 로 되돌리기)`);
  }
}
console.log(`MDX 검사: ${files.length}편 중 실패 ${failed}편`);
process.exit(failed ? 1 : 0);

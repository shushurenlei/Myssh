#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:-}"
NOTES="${2:-}"

if [[ -z "$VERSION" ]]; then
  echo "用法: npm run release -- <版本号> [更新说明]"
  echo "示例: npm run release -- 0.1.1"
  echo "示例: npm run release -- 0.1.1 $'- 新增 xxx\\n- 修复 xxx'"
  exit 1
fi

VERSION="${VERSION#v}"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "错误: 版本号格式无效 ($VERSION)，请使用类似 0.1.1 的语义化版本号"
  exit 1
fi

TAG="v${VERSION}"

if git rev-parse "$TAG" >/dev/null 2>&1; then
  echo "错误: 本地标签 $TAG 已存在"
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "错误: 工作区有未提交的改动，请先 git commit 后再执行发版"
  exit 1
fi

# Update package.json, src-tauri/tauri.conf.json, and src-tauri/Cargo.toml
node -e '
const fs = require("fs");
const v = process.argv[1];
for (const file of ["package.json", "src-tauri/tauri.conf.json"]) {
  const obj = JSON.parse(fs.readFileSync(file, "utf8"));
  obj.version = v;
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + "\n");
}
let cargo = fs.readFileSync("src-tauri/Cargo.toml", "utf8");
cargo = cargo.replace(/^version = ".*"$/m, `version = "${v}"`);
fs.writeFileSync("src-tauri/Cargo.toml", cargo);
' "$VERSION"

git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml
git commit -m "chore(release): ${TAG}"

if [[ -n "$NOTES" ]]; then
  git tag -a "$TAG" -m "$NOTES"
else
  git tag "$TAG"
fi

git push origin main
git push origin "$TAG"

echo ""
echo "已推送 ${TAG}，GitHub Actions 正在自动编译发布："
echo "https://github.com/shushurenlei/Myssh/actions"

#!/usr/bin/env bash
# DSH 随行 — install the dsh-suixing plugin into the DSH desktop profile.
#
#   curl -fsSL https://www.niuwancheng.cn/dsh/install.sh | bash
#
# What it does:
#   1. downloads the plugin package to ~/.dsh/plugins/dsh-suixing
#   2. adds it to ~/.dsh/profiles/desktop/package.json (dependencies + dsh.profile.bundles),
#      keeping a backup next to it
#   3. links it with the pnpm that ships inside DSH desktop (or pnpm on PATH)
# Then restart DSH and run `/mobile pair <配对码>` in any session.
set -euo pipefail

BASE_URL="${DSH_MOBILE_BASE:-https://www.niuwancheng.cn/dsh}"
DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
PROFILE="${DSH_PROFILE:-desktop}"
PROFILE_DIR="$DSH_HOME/profiles/$PROFILE"
TARGET="$DSH_HOME/plugins/dsh-suixing"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf '安装失败：%s\n' "$*" >&2; exit 1; }

[ -d "$PROFILE_DIR" ] || die "没有找到 DSH 配置目录 ${PROFILE_DIR}。请先安装并打开一次 DSH 桌面版。"
[ -f "$PROFILE_DIR/package.json" ] || die "${PROFILE_DIR}/package.json 不存在。"

# A JavaScript runtime for editing JSON: DSH's bundled node, then node, then python3.
DSH_APP=""
for app in "$HOME/Applications/DeepSeek Harness.app" "/Applications/DeepSeek Harness.app"; do
  [ -d "$app" ] && DSH_APP="$app" && break
done
DEPS="$DSH_APP/Contents/Resources/runtime/primary-runtime/dependencies"
NODE=""
if [ -n "$DSH_APP" ] && [ -x "$DEPS/node/bin/node" ]; then NODE="$DEPS/node/bin/node"; elif command -v node >/dev/null; then NODE="$(command -v node)"; fi

say "下载插件…"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$BASE_URL/download/dsh-suixing.tgz" -o "$tmp/bridge.tgz" || die "下载失败，请检查网络。"
mkdir -p "$tmp/x"
tar -xzf "$tmp/bridge.tgz" -C "$tmp/x"
[ -f "$tmp/x/package/dist/index.js" ] || die "插件包内容不完整。"
rm -rf "$TARGET"
mkdir -p "$(dirname "$TARGET")"
mv "$tmp/x/package" "$TARGET"

say "加入 DSH 配置（${PROFILE}）…"
stamp="$(date +%Y%m%d%H%M%S)"
cp "$PROFILE_DIR/package.json" "$PROFILE_DIR/package.json.bak-dsh-mobile-$stamp"
edit_js='
const fs = require("fs");
const [file, target] = process.argv.slice(1);
const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
pkg.dependencies = pkg.dependencies || {};
// Its name before 0.4; an npm package of that name belongs to someone else and is left alone.
const old = pkg.dependencies["dsh-mobile-bridge"];
const ours = typeof old === "string" && /^link:.*[\\/](plugins[\\/]dsh-mobile-bridge|packages[\\/]bridge)$/.test(old);
if (ours) delete pkg.dependencies["dsh-mobile-bridge"];
pkg.dependencies["dsh-suixing"] = "link:" + target;
pkg.dsh = pkg.dsh || {};
pkg.dsh.profile = pkg.dsh.profile || {};
const bundles = pkg.dsh.profile.bundles = (pkg.dsh.profile.bundles || []).filter(b => !(ours && b === "dsh-mobile-bridge"));
if (!bundles.includes("dsh-suixing")) bundles.push("dsh-suixing");
fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
'
if [ -n "$NODE" ]; then
  "$NODE" -e "$edit_js" "$PROFILE_DIR/package.json" "$TARGET"
elif command -v python3 >/dev/null; then
  python3 - "$PROFILE_DIR/package.json" "$TARGET" <<'PY'
import json, re, sys
OURS = re.compile(r"^link:.*[\\/](plugins[\\/]dsh-mobile-bridge|packages[\\/]bridge)$")
f, t = sys.argv[1], sys.argv[2]
p = json.load(open(f))
d = p.setdefault("dependencies", {})
old = d.get("dsh-mobile-bridge")
ours = isinstance(old, str) and OURS.search(old)
if ours: del d["dsh-mobile-bridge"]
d["dsh-suixing"] = "link:" + t
pr = p.setdefault("dsh", {}).setdefault("profile", {})
b = pr["bundles"] = [x for x in pr.get("bundles", []) if not (ours and x == "dsh-mobile-bridge")]
if "dsh-suixing" not in b: b.append("dsh-suixing")
open(f, "w").write(json.dumps(p, indent=2, ensure_ascii=False) + "\n")
PY
else
  die "需要 node 或 python3 来修改配置文件。"
fi

say "安装依赖链接…"
if [ -n "$DSH_APP" ] && [ -f "$DEPS/pnpm/bin/pnpm.mjs" ] && [ -n "$NODE" ]; then
  (cd "$PROFILE_DIR" && "$NODE" "$DEPS/pnpm/bin/pnpm.mjs" install --silent) || die "pnpm install 失败，配置已备份为 package.json.bak-dsh-mobile-$stamp"
elif command -v pnpm >/dev/null; then
  (cd "$PROFILE_DIR" && pnpm install --silent) || die "pnpm install 失败，配置已备份为 package.json.bak-dsh-mobile-$stamp"
else
  echo "没有找到 pnpm；DSH 重启时会自行安装。"
fi

# the copy under the old name is no longer used
if grep -q "DSH 随行" "$DSH_HOME/plugins/dsh-mobile-bridge/package.json" 2>/dev/null && ! grep -q "plugins/dsh-mobile-bridge" "$PROFILE_DIR/package.json"; then rm -rf "$DSH_HOME/plugins/dsh-mobile-bridge"; fi

echo
say "已安装 DSH 随行插件。"
echo "1. 重启 DSH 桌面版。"
echo "2. 在手机上打开 ${BASE_URL}/ ，登录后点「添加电脑」获取配对码。"
# the plugin defaults to the official server; any other one is named when pairing
case "$BASE_URL" in *.niuwancheng.cn/dsh) RELAY_ARG="" ;; *) RELAY_ARG=" $BASE_URL/" ;; esac
echo "3. 在任意 DSH 会话里发送：/mobile pair <配对码>$RELAY_ARG"

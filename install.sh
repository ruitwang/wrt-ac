#!/bin/sh
set -eu

BASE_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
ROOTFS_DIR="$BASE_DIR/rootfs"

if [ ! -d "$ROOTFS_DIR" ]; then
	echo "Error: rootfs directory not found in $BASE_DIR" >&2
	exit 1
fi

echo "[1/4] Copying wrt-ac files to / ..."
cp -af "$ROOTFS_DIR"/. /

echo "[2/4] Setting executable permissions ..."
chmod 755 \
	/etc/init.d/wrt-ac \
	/etc/uci-defaults/99-wrt-ac \
	/usr/libexec/wrt-ac-engine \
	/usr/libexec/wrt-ac-ssh \
	/usr/libexec/rpcd/luci.wrt-ac \
	/usr/libexec/rpcd/vantage.collector \
	/www/cgi-bin/wrt-ac

echo "[3/4] Running post-install setup (99-wrt-ac) ..."
sh /etc/uci-defaults/99-wrt-ac

echo "[4/4] Refreshing rpcd and LuCI cache ..."
rm -f /tmp/luci-indexcache* /tmp/luci-modulecache/* 2>/dev/null || true
/etc/init.d/rpcd restart 2>/dev/null || true

echo "Done! wrt-ac installed successfully. Open LuCI -> Services -> AC Controller."
